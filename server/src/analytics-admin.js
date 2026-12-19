const express = require('express');

module.exports = function createAnalyticsAdminRouter({ pool, requireAdmin, allowRoles }) {
  const router = express.Router();
  const managers = allowRoles('owner', 'manager');

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00.000Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function range(req, res) {
    const from = req.query.from;
    const to = req.query.to;
    if (!validDate(from) || !validDate(to) || to < from) {
      res.status(400).json({ error: 'بازه تاریخ معتبر نیست؛ تاریخ‌ها را به شکل YYYY-MM-DD وارد کنید.' });
      return null;
    }
    const days = (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000 + 1;
    if (days > 366) {
      res.status(400).json({ error: 'بازه گزارش حداکثر می‌تواند ۳۶۶ روز باشد.' });
      return null;
    }
    return { from, to, endExclusive: new Date(Date.parse(to + 'T00:00:00Z') + 86400000).toISOString() };
  }

  router.get('/api/admin/reports/sales', requireAdmin, managers, async (req, res) => {
    const dates = range(req, res);
    if (!dates) return;
    try {
      const [summary, daily, topProducts, paymentMethods] = await Promise.all([
        pool.query(
          `SELECT COUNT(*)::integer AS paid_orders,
                  COALESCE(SUM(total_toman),0)::text AS paid_revenue_toman,
                  COALESCE(SUM(subtotal_toman),0)::text AS items_revenue_toman,
                  COALESCE(SUM(shipping_fee_toman),0)::text AS shipping_revenue_toman,
                  COALESCE(SUM(discount_toman),0)::text AS discounts_toman
           FROM orders
           WHERE payment_status='paid' AND created_at >= $1::date AND created_at < $2::timestamptz`,
          [dates.from, dates.endExclusive]
        ),
        pool.query(
          `SELECT TO_CHAR(day::date,'YYYY-MM-DD') AS day,
                  COALESCE(SUM(o.total_toman),0)::text AS revenue_toman,
                  COUNT(o.id)::integer AS orders
           FROM generate_series($1::date, ($2::date - INTERVAL '1 day'), INTERVAL '1 day') day
           LEFT JOIN orders o ON o.created_at >= day AND o.created_at < day + INTERVAL '1 day'
             AND o.payment_status='paid'
           GROUP BY day ORDER BY day`,
          [dates.from, dates.endExclusive]
        ),
        pool.query(
          `SELECT oi.product_id, oi.product_name_snapshot AS product_name,
                  COALESCE(SUM(oi.quantity),0)::integer AS units_sold,
                  COALESCE(SUM(oi.line_total_toman),0)::text AS revenue_toman
           FROM order_items oi JOIN orders o ON o.id=oi.order_id
           WHERE o.payment_status='paid' AND o.created_at >= $1::date AND o.created_at < $2::timestamptz
           GROUP BY oi.product_id, oi.product_name_snapshot
           ORDER BY SUM(oi.quantity) DESC, SUM(oi.line_total_toman) DESC
           LIMIT 10`,
          [dates.from, dates.endExclusive]
        ),
        pool.query(
          `SELECT payment_method, COUNT(*)::integer AS orders,
                  COALESCE(SUM(total_toman),0)::text AS revenue_toman
           FROM orders
           WHERE payment_status='paid' AND created_at >= $1::date AND created_at < $2::timestamptz
           GROUP BY payment_method ORDER BY SUM(total_toman) DESC`,
          [dates.from, dates.endExclusive]
        )
      ]);
      res.json({
        from: dates.from, to: dates.to,
        summary: summary.rows[0],
        daily: daily.rows,
        top_products: topProducts.rows,
        payment_methods: paymentMethods.rows,
        currency: 'toman',
        revenue_basis: 'فقط سفارش‌های پرداخت‌شده؛ مبلغ سود محاسبه نمی‌شود.'
      });
    } catch (_error) {
      res.status(503).json({ error: 'گزارش فروش فعلاً در دسترس نیست.' });
    }
  });

  router.get('/api/admin/reports/inventory', requireAdmin, managers, async (_req, res) => {
    try {
      const [summary, lowStock, topStock] = await Promise.all([
        pool.query(
          `SELECT COUNT(*) FILTER (WHERE is_active=TRUE)::integer AS active_products,
                  COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity=0)::integer AS out_of_stock,
                  COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity BETWEEN 1 AND 5)::integer AS low_stock_at_five,
                  COALESCE(SUM(stock_quantity) FILTER (WHERE is_active=TRUE),0)::text AS total_units,
                  COALESCE(SUM(stock_quantity::numeric * price_toman) FILTER (WHERE is_active=TRUE),0)::text AS retail_value_toman
           FROM products`
        ),
        pool.query(
          `SELECT id,name,sku,stock_quantity,price_toman
           FROM products WHERE is_active=TRUE AND stock_quantity BETWEEN 0 AND 5
           ORDER BY stock_quantity ASC,name ASC LIMIT 100`
        ),
        pool.query(
          `SELECT id,name,sku,stock_quantity,price_toman
           FROM products WHERE is_active=TRUE AND stock_quantity>0
           ORDER BY stock_quantity DESC,name ASC LIMIT 10`
        )
      ]);
      res.json({
        summary: summary.rows[0], low_stock: lowStock.rows, highest_stock: topStock.rows,
        currency: 'toman',
        retail_value_note: 'ارزش موجودی بر اساس قیمت فروش فعلی است، نه بهای تمام‌شده و نه سود.'
      });
    } catch (_error) {
      res.status(503).json({ error: 'گزارش انبار فعلاً در دسترس نیست.' });
    }
  });


  function validCost(value) {
    return Number.isSafeInteger(value) && value >= 0 && value <= 9000000000000;
  }

  router.patch('/api/admin/products/:id/cost', requireAdmin, managers, async (req, res) => {
    if (!/^[1-9]\d*$/.test(String(req.params.id)) || !Object.prototype.hasOwnProperty.call(req.body || {}, 'cost_price_toman') ||
        (req.body.cost_price_toman !== null && !validCost(req.body.cost_price_toman))) {
      return res.status(400).json({ error: 'بهای خرید باید عدد صحیح نامنفی یا خالی باشد.' });
    }
    try {
      const result = await pool.query(
        'UPDATE products SET cost_price_toman=$1 WHERE id=$2 AND is_active=TRUE RETURNING id',
        [req.body.cost_price_toman, req.params.id]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'محصول فعال پیدا نشد.' });
      res.json({ ok: true, message: 'بهای خرید داخلی ذخیره شد؛ فقط مدیران مجاز به مشاهده و ویرایش آن هستند.' });
    } catch (_error) { res.status(503).json({ error: 'ذخیره بهای خرید ناموفق بود.' }); }
  });

  router.patch('/api/admin/products/:id/variants/:variantId/cost', requireAdmin, managers, async (req, res) => {
    if (!/^[1-9]\d*$/.test(String(req.params.id)) || !/^[1-9]\d*$/.test(String(req.params.variantId)) ||
        !Object.prototype.hasOwnProperty.call(req.body || {}, 'cost_price_toman') ||
        (req.body.cost_price_toman !== null && !validCost(req.body.cost_price_toman))) {
      return res.status(400).json({ error: 'بهای خرید تنوع باید عدد صحیح نامنفی یا خالی باشد.' });
    }
    try {
      const result = await pool.query(
        'UPDATE product_variants SET cost_price_toman=$1 WHERE id=$2 AND product_id=$3 AND is_active=TRUE RETURNING id',
        [req.body.cost_price_toman, req.params.variantId, req.params.id]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'تنوع فعال پیدا نشد.' });
      res.json({ ok: true, message: 'بهای خرید داخلی تنوع ذخیره شد.' });
    } catch (_error) { res.status(503).json({ error: 'ذخیره بهای خرید تنوع ناموفق بود.' }); }
  });


  router.post('/api/admin/costs/bulk', requireAdmin, managers, async (req, res) => {
    const items = req.body && req.body.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > 100) return res.status(400).json({ error: 'در هر بار بین ۱ تا ۱۰۰ ردیف بهای خرید وارد کنید.' });
    const seen = new Set();
    for (let i=0;i<items.length;i++) {
      const item=items[i];
      if (!item || !['product','variant'].includes(item.target_type) || typeof item.sku!=='string' || !item.sku.trim() || item.sku.trim().length>80 || !validCost(item.cost_price_toman)) return res.status(400).json({ error: 'ردیف '+(i+1)+': نوع کالا، SKU و بهای خرید معتبر نیست.' });
      const key=item.target_type+':'+item.sku.trim().toLocaleLowerCase('en');
      if(seen.has(key)) return res.status(409).json({ error: 'SKU تکراری در فایل: '+item.sku });
      seen.add(key);
    }
    let client;
    try { client=await pool.connect(); } catch(_error) { return res.status(503).json({error:'پایگاه داده موقتاً در دسترس نیست.'}); }
    try {
      await client.query('BEGIN');
      const updated=[];
      for(let i=0;i<items.length;i++){
        const item=items[i],sku=item.sku.trim();
        const table=item.target_type==='product'?'products':'product_variants';
        const result=await client.query('UPDATE '+table+' SET cost_price_toman=$1 WHERE sku=$2 AND is_active=TRUE RETURNING id',[item.cost_price_toman,sku]);
        if(result.rowCount!==1) throw Object.assign(new Error('ردیف '+(i+1)+': SKU پیدا نشد یا یکتا نیست ('+sku+').'),{code:'BULK_ROW'});
        updated.push({target_type:item.target_type,sku,id:result.rows[0].id});
      }
      await client.query('COMMIT');
      res.json({ok:true,updated_count:updated.length,items:updated});
    } catch(error) {
      await client.query('ROLLBACK');
      if(error.code==='BULK_ROW') return res.status(409).json({error:error.message});
      res.status(503).json({error:'ثبت گروهی بهای خرید انجام نشد؛ هیچ ردیفی از این بسته تغییر نکرد.'});
    } finally { client.release(); }
  });

  router.post('/api/admin/expenses', requireAdmin, managers, async (req,res)=>{
    const b=req.body||{};
    if(!validDate(b.expense_date)||typeof b.category!=='string'||!['rent','shipping','packaging','marketing','salary','tax','fees','other'].includes(b.category)||typeof b.description!=='string'||!b.description.trim()||b.description.trim().length>500||!Number.isSafeInteger(b.amount_toman)||b.amount_toman<1||b.amount_toman>9000000000000) return res.status(400).json({error:'تاریخ، دسته، شرح و مبلغ هزینه معتبر نیست.'});
    try{
      const result=await pool.query('INSERT INTO operating_expenses(expense_date,category,description,amount_toman,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id,expense_date,category,description,amount_toman,created_at',[b.expense_date,b.category,b.description.trim(),b.amount_toman,req.admin.sub]);
      res.status(201).json({item:result.rows[0]});
    }catch(_error){res.status(503).json({error:'ثبت هزینه انجام نشد.'});}
  });

  router.get('/api/admin/expenses', requireAdmin, managers, async (req,res)=>{
    const dates=range(req,res);if(!dates)return;
    try{
      const result=await pool.query('SELECT id,expense_date,category,description,amount_toman FROM operating_expenses WHERE expense_date >= $1::date AND expense_date < $2::date ORDER BY expense_date DESC,id DESC LIMIT 500',[dates.from,dates.endExclusive]);
      res.json({items:result.rows});
    }catch(_error){res.status(503).json({error:'دریافت هزینه‌ها انجام نشد.'});}
  });


  router.patch('/api/admin/orders/:id/financial-costs', requireAdmin, managers, async (req,res)=>{
    if(!/^[1-9]\d*$/.test(String(req.params.id)))return res.status(400).json({error:'شناسه سفارش معتبر نیست.'});
    const body=req.body||{},fields=['shipping_cost_toman','gateway_fee_toman','tax_cost_toman'];
    const updates={};
    for(const field of fields){
      if(Object.prototype.hasOwnProperty.call(body,field)){
        if(!validCost(body[field]))return res.status(400).json({error:'هزینه ارسال، کارمزد و مالیات باید عدد صحیح نامنفی باشند.'});
        updates[field]=body[field];
      }
    }
    if(!Object.keys(updates).length)return res.status(400).json({error:'حداقل یک هزینه برای ثبت ارسال کن.'});
    try{
      const result=await pool.query(
        'UPDATE orders SET shipping_cost_toman=COALESCE($1,shipping_cost_toman),gateway_fee_toman=COALESCE($2,gateway_fee_toman),tax_cost_toman=COALESCE($3,tax_cost_toman) WHERE id=$4 RETURNING id,order_number,shipping_cost_toman,gateway_fee_toman,tax_cost_toman',
        [updates.shipping_cost_toman??null,updates.gateway_fee_toman??null,updates.tax_cost_toman??null,req.params.id]
      );
      if(!result.rowCount)return res.status(404).json({error:'سفارش پیدا نشد.'});
      res.json({ok:true,item:result.rows[0]});
    }catch(_error){res.status(503).json({error:'ثبت هزینه‌های سفارش انجام نشد؛ migration مالی سفارش باید اجرا شده باشد.'});}
  });

  router.get('/api/admin/reports/profit', requireAdmin, managers, async (req, res) => {
    const dates = range(req, res);
    if (!dates) return;
    try {
      const [result, expenses, refunds, orderCosts, returnedCosts] = await Promise.all([
        pool.query(
          `SELECT COUNT(DISTINCT o.id)::integer AS paid_orders,
                  COALESCE(SUM(oi.line_total_toman),0)::text AS item_revenue_toman,
                  COALESCE(SUM(oi.cost_unit_price_snapshot_toman * oi.quantity)
                    FILTER (WHERE oi.cost_unit_price_snapshot_toman IS NOT NULL),0)::text AS known_cost_toman,
                  COALESCE(SUM(oi.line_total_toman)
                    FILTER (WHERE oi.cost_unit_price_snapshot_toman IS NOT NULL),0)::text AS revenue_with_known_cost_toman,
                  COUNT(*) FILTER (WHERE oi.cost_unit_price_snapshot_toman IS NULL)::integer AS lines_missing_cost,
                  COUNT(*)::integer AS total_lines
           FROM orders o JOIN order_items oi ON oi.order_id=o.id
           WHERE o.payment_status IN ('paid','refunded') AND o.created_at >= $1::date AND o.created_at < $2::timestamptz`,
          [dates.from, dates.endExclusive]
        ),
        pool.query(`SELECT COALESCE(SUM(amount_toman),0)::text AS expenses_toman FROM operating_expenses WHERE expense_date >= $1::date AND expense_date < $2::date`,[dates.from,dates.endExclusive]),
        pool.query(`SELECT COALESCE(SUM(refund_amount_toman),0)::text AS refunds_toman FROM return_requests WHERE refunded_at >= $1::date AND refunded_at < $2::timestamptz`,[dates.from,dates.endExclusive]),
        pool.query(`SELECT COALESCE(SUM(shipping_cost_toman),0)::text AS shipping_cost_toman, COALESCE(SUM(gateway_fee_toman),0)::text AS gateway_fee_toman, COALESCE(SUM(tax_cost_toman),0)::text AS tax_cost_toman FROM orders WHERE payment_status IN ('paid','refunded') AND created_at >= $1::date AND created_at < $2::timestamptz`,[dates.from,dates.endExclusive]),
        pool.query(`SELECT COALESCE(SUM(rri.restocked_cost_credit_toman),0)::text AS returned_cost_credit_toman FROM return_request_items rri JOIN return_requests rr ON rr.id=rri.return_request_id WHERE rr.restocked_at >= $1::date AND rr.restocked_at < $2::timestamptz`,[dates.from,dates.endExclusive])
      ]);
      const row=result.rows[0],coveredRevenue=Number(row.revenue_with_known_cost_toman||0),knownCost=Number(row.known_cost_toman||0);
      const returnedCostCredit=Number(returnedCosts.rows[0].returned_cost_credit_toman||0);
      const gross=coveredRevenue-knownCost+returnedCostCredit;
      const expenseTotal=Number(expenses.rows[0].expenses_toman||0),refundTotal=Number(refunds.rows[0].refunds_toman||0);
      const shippingCost=Number(orderCosts.rows[0].shipping_cost_toman||0),gatewayFee=Number(orderCosts.rows[0].gateway_fee_toman||0),taxCost=Number(orderCosts.rows[0].tax_cost_toman||0);
      res.json({
        from:dates.from,to:dates.to,paid_orders:row.paid_orders,item_revenue_toman:row.item_revenue_toman,
        known_cost_toman:row.known_cost_toman,gross_profit_on_costed_lines_toman:String(gross),
        revenue_with_known_cost_toman:row.revenue_with_known_cost_toman,
        returned_cost_credit_toman:String(returnedCostCredit),
        lines_missing_cost:row.lines_missing_cost,total_lines:row.total_lines,
        completeness:Number(row.total_lines)?Number(row.total_lines-row.lines_missing_cost)/Number(row.total_lines):1,
        operating_expenses_toman:String(expenseTotal),refunds_toman:String(refundTotal),
        shipping_cost_toman:String(shippingCost),gateway_fee_toman:String(gatewayFee),tax_cost_toman:String(taxCost),
        provisional_net_profit_toman:String(gross-expenseTotal-refundTotal-shippingCost-gatewayFee-taxCost),
        note:'سود خالص برآوردی است. بهای خرید اقلام فاقد snapshot در سود لحاظ نشده؛ بهای خرید کالای مرجوعی فقط وقتی به محاسبه برمی‌گردد که دریافت و ورود مجدد به انبار ثبت شده باشد. هزینه‌های سفارش باید جداگانه ثبت شوند و نباید دوباره در دفتر هزینه‌های عمومی وارد شوند. مالیات و کارمزد فقط به میزان ثبت‌شده محاسبه می‌شوند؛ هزینه تعویض/ارسال مجدد و سایر تعدیلات ممکن است کامل نباشند.'
      });
    } catch (_error) { res.status(503).json({error:'گزارش سود داخلی فعلاً در دسترس نیست؛ migration هزینه‌ها و هزینه‌های سفارش باید اجرا شده باشند.'}); }
  });

  return router;
};
