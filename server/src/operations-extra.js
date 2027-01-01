const express = require('express');
const crypto = require('node:crypto');

module.exports = function createOperationsRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const canManage = allowRoles('owner','manager');
  const canReceivePurchases = allowRoles('owner','manager','warehouse');

  async function audit(req, action, entityType, entityId, afterData) {
    try {
      await pool.query(
        'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)',
        [req.admin.sub,action,entityType,String(entityId),afterData?JSON.stringify(afterData):null,req.ip||null,
          typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
      );
    } catch(error) { console.error('Admin audit write failed:',error.message); }
  }

  router.get('/api/admin/suppliers',requireAdmin,canManage,async(req,res)=>{
    const q=typeof req.query.q==='string'?req.query.q.trim().slice(0,100):'';
    try {
      const result=await pool.query('SELECT id,name,phone,email,contact_name,address,notes,is_active,created_at FROM suppliers WHERE ($1::text IS NULL OR name ILIKE $1 OR COALESCE(phone,\'\') ILIKE $1) ORDER BY name',[q?'%'+q+'%':null]);
      res.json({items:result.rows});
    } catch(_error){res.status(500).json({error:'دریافت تأمین‌کنندگان ناموفق بود.'});}
  });

  router.post('/api/admin/suppliers',requireAdmin,canManage,async(req,res)=>{
    const b=req.body||{};
    const name=typeof b.name==='string'?b.name.trim():'';
    if(!name||name.length>180)return res.status(400).json({error:'نام تأمین‌کننده الزامی و حداکثر ۱۸۰ نویسه است.'});
    for(const key of ['phone','email','contact_name','address','notes']){
      if(b[key]!==undefined&&b[key]!==null&&typeof b[key]!=='string')return res.status(400).json({error:'اطلاعات تأمین‌کننده معتبر نیست.'});
    }
    if(b.phone&&b.phone.length>20)return res.status(400).json({error:'شماره تماس معتبر نیست.'});
    if(b.email&&(b.email.length>254||!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(b.email)))return res.status(400).json({error:'ایمیل معتبر نیست.'});
    try{
      const result=await pool.query('INSERT INTO suppliers (name,phone,email,contact_name,address,notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,name,phone,email,contact_name,address,notes,is_active',[name,b.phone||null,b.email||null,b.contact_name||null,b.address||null,b.notes||null]);
      await audit(req,'supplier.create','supplier',result.rows[0].id,result.rows[0]);
      res.status(201).json({item:result.rows[0]});
    }catch(_error){res.status(500).json({error:'ثبت تأمین‌کننده ناموفق بود.'});}
  });

  router.patch('/api/admin/suppliers/:id',requireAdmin,canManage,async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه تأمین‌کننده معتبر نیست.'});
    const b=req.body||{}, allowed=['name','phone','email','contact_name','address','notes','is_active'];
    const keys=allowed.filter(k=>Object.prototype.hasOwnProperty.call(b,k));
    if(!keys.length)return res.status(400).json({error:'موردی برای ویرایش ارسال نشده است.'});
    if(b.name!==undefined&&(typeof b.name!=='string'||!b.name.trim()||b.name.trim().length>180))return res.status(400).json({error:'نام تأمین‌کننده معتبر نیست.'});
    if(b.is_active!==undefined&&typeof b.is_active!=='boolean')return res.status(400).json({error:'وضعیت فعال بودن معتبر نیست.'});
    for(const key of ['phone','email','contact_name','address','notes'])if(b[key]!==undefined&&b[key]!==null&&typeof b[key]!=='string')return res.status(400).json({error:'اطلاعات تأمین‌کننده معتبر نیست.'});
    if(b.phone&&b.phone.length>20)return res.status(400).json({error:'شماره تماس معتبر نیست.'});
    if(b.email&&(b.email.length>254||!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(b.email)))return res.status(400).json({error:'ایمیل معتبر نیست.'});
    try{
      const values=keys.map(k=>k==='name'?b[k].trim():b[k]);const sets=keys.map((k,i)=>k+'=$'+(i+1));sets.push('updated_at=NOW()');values.push(req.params.id);
      const result=await pool.query('UPDATE suppliers SET '+sets.join(',')+' WHERE id=$'+values.length+' RETURNING id,name,phone,email,contact_name,address,notes,is_active',values);
      if(!result.rowCount)return res.status(404).json({error:'تأمین‌کننده پیدا نشد.'});
      await audit(req,'supplier.update','supplier',req.params.id,result.rows[0]);res.json({item:result.rows[0]});
    }catch(_error){res.status(500).json({error:'ویرایش تأمین‌کننده ناموفق بود.'});}
  });

  router.get('/api/admin/purchase-orders',requireAdmin,canReceivePurchases,async(req,res)=>{
    const showCosts=['owner','manager'].includes(req.admin.role);
    try{
      const result=await pool.query(
        'SELECT po.id,po.purchase_number,po.status,CASE WHEN $1 THEN po.subtotal_toman ELSE NULL END AS subtotal_toman,CASE WHEN $1 THEN po.notes ELSE NULL END AS notes,CASE WHEN $1 THEN COALESCE((SELECT SUM(pp.amount_toman) FROM purchase_order_payments pp WHERE pp.purchase_order_id=po.id),0) ELSE NULL END AS paid_toman,CASE WHEN $1 THEN GREATEST(po.subtotal_toman-COALESCE((SELECT SUM(pp.amount_toman) FROM purchase_order_payments pp WHERE pp.purchase_order_id=po.id),0),0) ELSE NULL END AS remaining_toman,po.created_at,po.received_at,s.name AS supplier_name,COALESCE(json_agg(json_build_object(\'id\',poi.id,\'product_id\',poi.product_id,\'variant_id\',poi.variant_id,\'product_name\',COALESCE(p.name,vp.name),\'variant_sku\',pv.sku,\'option_values\',pv.option_values,\'quantity_ordered\',poi.quantity_ordered,\'quantity_received\',poi.quantity_received,\'unit_cost_toman\',CASE WHEN $1 THEN poi.unit_cost_toman ELSE NULL END)) FILTER (WHERE poi.id IS NOT NULL),\'[]\'::json) AS items FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id LEFT JOIN purchase_order_items poi ON poi.purchase_order_id=po.id LEFT JOIN products p ON p.id=poi.product_id LEFT JOIN product_variants pv ON pv.id=poi.variant_id LEFT JOIN products vp ON vp.id=pv.product_id GROUP BY po.id,s.name ORDER BY po.created_at DESC LIMIT 100',
        [showCosts]
      );
      res.json({items:result.rows});
    }catch(_error){res.status(500).json({error:'دریافت سفارش‌های خرید ناموفق بود.'});}
  });

  router.post('/api/admin/purchase-orders',requireAdmin,canManage,async(req,res)=>{
    const b=req.body||{};
    if(!validPositiveId(b.supplier_id)||!Array.isArray(b.items)||b.items.length<1||b.items.length>100)return res.status(400).json({error:'تأمین‌کننده و حداقل یک قلم کالای معتبر لازم است.'});
    const seen=new Set();let subtotal=0n;
    for(const item of b.items){
      const isProduct=item&&validPositiveId(item.product_id)&&!item.variant_id;
      const isVariant=item&&validPositiveId(item.variant_id)&&!item.product_id;
      const identity=isProduct?'p:'+item.product_id:isVariant?'v:'+item.variant_id:null;
      if(!identity||!Number.isSafeInteger(item.quantity_ordered)||item.quantity_ordered<1||item.quantity_ordered>1000000||!Number.isSafeInteger(item.unit_cost_toman)||item.unit_cost_toman<0||seen.has(identity))return res.status(400).json({error:'هر ردیف باید دقیقاً یک محصول یا تنوع معتبر، تعداد و بهای خرید داشته باشد؛ ردیف تکراری مجاز نیست.'});
      seen.add(identity);subtotal+=BigInt(item.quantity_ordered)*BigInt(item.unit_cost_toman);
      if(subtotal>BigInt(Number.MAX_SAFE_INTEGER))return res.status(400).json({error:'مبلغ کل سفارش خرید بیش از حد مجاز است.'});
    }
    if(b.notes!==undefined&&b.notes!==null&&(typeof b.notes!=='string'||b.notes.length>2000))return res.status(400).json({error:'توضیحات سفارش خرید معتبر نیست.'});
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'اتصال به پایگاه داده موقتاً در دسترس نیست.'});}
    try{
      await client.query('BEGIN');
      const supplier=await client.query('SELECT id FROM suppliers WHERE id=$1 AND is_active=TRUE FOR UPDATE',[b.supplier_id]);
      if(!supplier.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'تأمین‌کننده فعال پیدا نشد.'});}
      for(const item of b.items){
        if(item.product_id){
          const p=await client.query('SELECT id FROM products WHERE id=$1 AND is_active=TRUE FOR SHARE',[item.product_id]);
          if(!p.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'یکی از محصولات فعال سفارش خرید پیدا نشد.'});}
        }else{
          const v=await client.query('SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.id=$1 AND v.is_active=TRUE AND p.is_active=TRUE FOR SHARE OF v,p',[item.variant_id]);
          if(!v.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'یکی از تنوع‌های فعال سفارش خرید پیدا نشد.'});}
        }
      }
      const purchaseNumber='PUR-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex').toUpperCase();
      const po=await client.query('INSERT INTO purchase_orders (purchase_number,supplier_id,status,subtotal_toman,notes,created_by) VALUES ($1,$2,\'ordered\',$3,$4,$5) RETURNING id,purchase_number,status,subtotal_toman',[purchaseNumber,b.supplier_id,subtotal.toString(),b.notes||null,req.admin.sub]);
      for(const item of b.items)await client.query('INSERT INTO purchase_order_items (purchase_order_id,product_id,variant_id,quantity_ordered,unit_cost_toman) VALUES ($1,$2,$3,$4,$5)',[po.rows[0].id,item.product_id||null,item.variant_id||null,item.quantity_ordered,item.unit_cost_toman]);
      await client.query('COMMIT');await audit(req,'purchase_order.create','purchase_order',po.rows[0].id,po.rows[0]);
      res.status(201).json({item:po.rows[0]});
    }catch(error){await client.query('ROLLBACK');res.status(500).json({error:'ثبت سفارش خرید ناموفق بود.'});}finally{client.release();}
  });

  router.post('/api/admin/purchase-orders/:id/receive',requireAdmin,canReceivePurchases,async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه سفارش خرید معتبر نیست.'});
    const body=req.body||{},items=body.items,locationId=body.location_id;
    const deliveryNote=typeof body.supplier_delivery_note==='string'?body.supplier_delivery_note.trim():'';
    const note=typeof body.note==='string'?body.note.trim():'';
    if(!validPositiveId(locationId))return res.status(400).json({error:'محل دریافت کالا را انتخاب کن.'});
    if(deliveryNote.length>120||note.length>1000)return res.status(400).json({error:'شماره حواله یا توضیح دریافت بیش از حد مجاز است.'});
    if(!Array.isArray(items)||items.length<1||items.length>100)return res.status(400).json({error:'اقلام دریافتی معتبر نیستند.'});
    const seen=new Set();
    for(const item of items){if(!item||!validPositiveId(item.id)||!Number.isSafeInteger(item.quantity_received)||item.quantity_received<1||item.quantity_received>1000000||seen.has(String(item.id)))return res.status(400).json({error:'مقدار دریافتی نامعتبر یا تکراری است.'});seen.add(String(item.id));}
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'اتصال به پایگاه داده موقتاً در دسترس نیست.'});}
    try{
      await client.query('BEGIN');
      const po=await client.query('SELECT id,status FROM purchase_orders WHERE id=$1 FOR UPDATE',[req.params.id]);
      if(!po.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'سفارش خرید پیدا نشد.'});}
      if(!['ordered','partially_received'].includes(po.rows[0].status)){await client.query('ROLLBACK');return res.status(409).json({error:'این سفارش خرید در وضعیت قابل دریافت نیست.'});}
      const location=await client.query('SELECT id FROM warehouse_locations WHERE id=$1 AND is_active=TRUE FOR SHARE',[locationId]);
      if(!location.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'محل دریافت فعال پیدا نشد.'});}
      const receipt=await client.query(
        'INSERT INTO purchase_order_receipts(purchase_order_id,location_id,received_by,supplier_delivery_note,note) VALUES($1,$2,$3,$4,$5) RETURNING id,received_at',
        [req.params.id,locationId,req.admin.sub,deliveryNote||null,note||null]
      );
      const entriesById=new Map(items.map(item=>[String(item.id),item]));
      const lockedLines=await client.query(
        'SELECT id,product_id,variant_id,quantity_ordered,quantity_received FROM purchase_order_items WHERE purchase_order_id=$1 AND id=ANY($2::bigint[]) ORDER BY COALESCE(product_id,variant_id),id FOR UPDATE',
        [req.params.id,items.map(item=>item.id)]
      );
      if(lockedLines.rowCount!==items.length){await client.query('ROLLBACK');return res.status(400).json({error:'یکی از ردیف‌های سفارش خرید معتبر نیست.'});}
      for(const row of lockedLines.rows){
        const entry=entriesById.get(String(row.id));
        const remaining=row.quantity_ordered-row.quantity_received;
        if(entry.quantity_received>remaining){await client.query('ROLLBACK');return res.status(409).json({error:'مقدار دریافتی از مقدار باقی‌مانده بیشتر است.'});}
        const isProduct=Boolean(row.product_id),itemId=isProduct?row.product_id:row.variant_id;
        const itemTable=isProduct?'products':'product_variants',itemColumn=isProduct?'product_id':'variant_id';
        const selected=isProduct
          ? await client.query('SELECT stock_quantity,default_location_id FROM products WHERE id=$1 FOR UPDATE',[itemId])
          : await client.query('SELECT v.stock_quantity,COALESCE(v.default_location_id,p.default_location_id) AS default_location_id FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.id=$1 AND v.is_active=TRUE FOR UPDATE OF v,p',[itemId]);
        if(!selected.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'محصول یا تنوع این ردیف دیگر فعال و در دسترس نیست.'});}
        const current=Number(selected.rows[0].stock_quantity),next=current+entry.quantity_received;
        if(!Number.isSafeInteger(next)||next>2147483647){await client.query('ROLLBACK');return res.status(409).json({error:'موجودی کالا از سقف مجاز بیشتر می‌شود.'});}
        let balances=await client.query('SELECT location_id,quantity FROM warehouse_location_stock WHERE '+itemColumn+'=$1 ORDER BY location_id FOR UPDATE',[itemId]);
        let total=balances.rows.reduce((sum,x)=>sum+Number(x.quantity),0);
        if(!balances.rowCount&&current>0){
          const defaultLocation=selected.rows[0].default_location_id;
          if(!defaultLocation){await client.query('ROLLBACK');return res.status(409).json({error:'برای موجودی قدیمی این کالا محل پیش‌فرض ثبت نشده است؛ ابتدا محل کالا را مشخص کن.'});}
          const legacyLocation=await client.query('SELECT id FROM warehouse_locations WHERE id=$1 AND is_active=TRUE FOR SHARE',[defaultLocation]);
          if(!legacyLocation.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'محل پیش‌فرض کالای قدیمی غیرفعال است؛ ابتدا محل معتبر تعیین کن.'});}
          await client.query('INSERT INTO warehouse_location_stock(location_id,'+itemColumn+',quantity) VALUES($1,$2,$3)',[defaultLocation,itemId,current]);
          total=current;
        }
        if(total!==current){await client.query('ROLLBACK');return res.status(409).json({error:'جمع موجودی محل‌های انبار با موجودی کل کالا برابر نیست؛ دریافت متوقف شد تا مغایرت بررسی شود.'});}
        await client.query("SET LOCAL app.skip_location_stock_sync='on'");
        await client.query('UPDATE '+itemTable+' SET stock_quantity=$1,updated_at=NOW() WHERE id=$2',[next,itemId]);
        await client.query(
          'INSERT INTO warehouse_location_stock(location_id,'+itemColumn+',quantity) VALUES($1,$2,$3) ON CONFLICT (location_id,'+itemColumn+') WHERE '+itemColumn+' IS NOT NULL DO UPDATE SET quantity=warehouse_location_stock.quantity+EXCLUDED.quantity,updated_at=NOW()',
          [locationId,itemId,entry.quantity_received]
        );
        await client.query('UPDATE purchase_order_items SET quantity_received=quantity_received+$1 WHERE id=$2',[entry.quantity_received,entry.id]);
        await client.query('INSERT INTO purchase_order_receipt_items(receipt_id,purchase_order_item_id,quantity_received) VALUES($1,$2,$3)',[receipt.rows[0].id,entry.id,entry.quantity_received]);
        const movementTable=isProduct?'stock_movements':'variant_stock_movements';
        await client.query('INSERT INTO '+movementTable+'('+itemColumn+',admin_id,movement_type,quantity_change,note) VALUES($1,$2,\'purchase\',$3,$4)',[itemId,req.admin.sub,entry.quantity_received,'دریافت رسید خرید شماره '+receipt.rows[0].id]);
      }
      const totals=await client.query('SELECT COUNT(*)::integer AS total,COUNT(*) FILTER (WHERE quantity_received=quantity_ordered)::integer AS completed FROM purchase_order_items WHERE purchase_order_id=$1',[req.params.id]);
      const nextStatus=Number(totals.rows[0].completed)===Number(totals.rows[0].total)?'received':'partially_received';
      await client.query('UPDATE purchase_orders SET status=$1,received_at=CASE WHEN $1=\'received\' THEN NOW() ELSE received_at END,updated_at=NOW() WHERE id=$2',[nextStatus,req.params.id]);
      await client.query(
        'INSERT INTO admin_audit_logs(admin_id,action,entity_type,entity_id,after_data,ip_address,user_agent) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)',
        [req.admin.sub,'purchase_order.receive','purchase_order',String(req.params.id),JSON.stringify({receipt_id:receipt.rows[0].id,location_id:Number(locationId),status:nextStatus,received_lines:items.length}),req.ip||null,typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
      );
      await client.query('COMMIT');
      res.json({ok:true,status:nextStatus,receipt_id:receipt.rows[0].id,message:nextStatus==='received'?'همه اقلام سفارش خرید دریافت شد.':'دریافت بخشی از اقلام ثبت شد.'});
    }catch(error){await client.query('ROLLBACK');res.status(500).json({error:'ثبت دریافت کالا ناموفق بود.'});}finally{client.release();}
  });

  router.post('/api/admin/purchase-orders/:id/payments',requireAdmin,canManage,async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه سفارش خرید معتبر نیست.'});
    const b=req.body||{};
    if(!Number.isSafeInteger(b.amount_toman)||b.amount_toman<1||b.amount_toman>Number.MAX_SAFE_INTEGER)return res.status(400).json({error:'مبلغ پرداخت باید عدد صحیح و مثبت باشد.'});
    const method=b.payment_method||'bank_transfer';
    if(!['cash','bank_transfer','card','other'].includes(method))return res.status(400).json({error:'روش پرداخت معتبر نیست.'});
    if((b.reference!==undefined&&b.reference!==null&&(typeof b.reference!=='string'||b.reference.length>120))||(b.note!==undefined&&b.note!==null&&(typeof b.note!=='string'||b.note.length>500)))return res.status(400).json({error:'شماره پیگیری یا توضیح پرداخت معتبر نیست.'});
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'اتصال به پایگاه داده موقتاً در دسترس نیست.'});}
    try{
      await client.query('BEGIN');
      const order=await client.query("SELECT id,status,subtotal_toman FROM purchase_orders WHERE id=$1 FOR UPDATE",[req.params.id]);
      if(!order.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'سفارش خرید پیدا نشد.'});}
      if(['draft','cancelled'].includes(order.rows[0].status)){await client.query('ROLLBACK');return res.status(409).json({error:'برای سفارش پیش‌نویس یا لغوشده پرداخت ثبت نمی‌شود.'});}
      const paid=await client.query('SELECT COALESCE(SUM(amount_toman),0)::numeric AS amount FROM purchase_order_payments WHERE purchase_order_id=$1',[req.params.id]);
      const remaining=BigInt(order.rows[0].subtotal_toman)-BigInt(paid.rows[0].amount);
      if(BigInt(b.amount_toman)>remaining){await client.query('ROLLBACK');return res.status(409).json({error:'مبلغ پرداخت از مانده بدهی تأمین‌کننده بیشتر است.'});}
      const payment=await client.query(
        'INSERT INTO purchase_order_payments(purchase_order_id,amount_toman,payment_method,reference,note,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,amount_toman,payment_method,reference,note,paid_at',
        [req.params.id,b.amount_toman,method,b.reference||null,b.note||null,req.admin.sub]
      );
      await client.query('INSERT INTO admin_audit_logs(admin_id,action,entity_type,entity_id,after_data,ip_address,user_agent) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)',
        [req.admin.sub,'purchase_order.payment','purchase_order',String(req.params.id),JSON.stringify({payment_id:payment.rows[0].id,amount_toman:b.amount_toman,payment_method:method}),req.ip||null,typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]);
      await client.query('COMMIT');
      res.status(201).json({item:payment.rows[0],paid_toman:(BigInt(paid.rows[0].amount)+BigInt(b.amount_toman)).toString(),remaining_toman:(remaining-BigInt(b.amount_toman)).toString()});
    }catch(error){await client.query('ROLLBACK');res.status(500).json({error:'ثبت پرداخت تأمین‌کننده ناموفق بود.'});}finally{client.release();}
  });

  router.get('/api/admin/purchase-orders/:id/payments',requireAdmin,canManage,async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه سفارش خرید معتبر نیست.'});
    try{
      const result=await pool.query('SELECT id,amount_toman,payment_method,reference,note,paid_at FROM purchase_order_payments WHERE purchase_order_id=$1 ORDER BY paid_at DESC,id DESC',[req.params.id]);
      const total=await pool.query('SELECT subtotal_toman FROM purchase_orders WHERE id=$1',[req.params.id]);
      if(!total.rowCount)return res.status(404).json({error:'سفارش خرید پیدا نشد.'});
      const paid=result.rows.reduce((sum,row)=>sum+BigInt(row.amount_toman),0n);
      res.json({items:result.rows,subtotal_toman:String(total.rows[0].subtotal_toman),paid_toman:paid.toString(),remaining_toman:(BigInt(total.rows[0].subtotal_toman)-paid).toString()});
    }catch(_error){res.status(500).json({error:'دریافت سوابق پرداخت ناموفق بود.'});}
  });

  router.get('/api/admin/supplier-payables',requireAdmin,canManage,async(_req,res)=>{
    try{
      const result=await pool.query(
        "SELECT s.id AS supplier_id,s.name AS supplier_name,COUNT(po.id)::integer AS orders_count,COALESCE(SUM(po.subtotal_toman),0)::numeric AS ordered_toman,COALESCE(SUM(COALESCE(pay.paid_toman,0)),0)::numeric AS paid_toman,COALESCE(SUM(po.subtotal_toman-COALESCE(pay.paid_toman,0)),0)::numeric AS payable_toman FROM suppliers s JOIN purchase_orders po ON po.supplier_id=s.id AND po.status NOT IN ('draft','cancelled') LEFT JOIN LATERAL (SELECT SUM(amount_toman)::numeric AS paid_toman FROM purchase_order_payments WHERE purchase_order_id=po.id) pay ON TRUE GROUP BY s.id,s.name HAVING SUM(po.subtotal_toman-COALESCE(pay.paid_toman,0))>0 ORDER BY payable_toman DESC,s.name"
      );
      res.json({items:result.rows});
    }catch(_error){res.status(500).json({error:'گزارش بدهی تأمین‌کنندگان ناموفق بود.'});}
  });

  router.get('/api/admin/purchase-orders/:id/receipts',requireAdmin,canManage,async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه سفارش خرید معتبر نیست.'});
    try{
      const result=await pool.query(
        'SELECT r.id,r.location_id,l.name AS location_name,r.supplier_delivery_note,r.note,r.received_at,a.full_name AS received_by,COALESCE(json_agg(json_build_object(\'item_id\',ri.purchase_order_item_id,\'quantity_received\',ri.quantity_received)) FILTER(WHERE ri.id IS NOT NULL),\'[]\'::json) AS items FROM purchase_order_receipts r JOIN warehouse_locations l ON l.id=r.location_id LEFT JOIN admins a ON a.id=r.received_by LEFT JOIN purchase_order_receipt_items ri ON ri.receipt_id=r.id WHERE r.purchase_order_id=$1 GROUP BY r.id,l.name,a.full_name ORDER BY r.received_at DESC,r.id DESC',
        [req.params.id]
      );
      res.json({items:result.rows});
    }catch(_error){res.status(500).json({error:'دریافت سوابق رسید خرید ناموفق بود.'});}
  });

  function validateCoupon(b, partial = false) {
    if (!partial && (typeof b.code !== 'string' || !b.code.trim() || !['percent','fixed'].includes(b.discount_type) || !Number.isSafeInteger(b.discount_value))) return 'کد و نوع و مقدار تخفیف الزامی است.';
    if (b.code !== undefined && (typeof b.code !== 'string' || !/^[A-Za-z0-9_-]{3,64}$/.test(b.code.trim()))) return 'کد تخفیف باید ۳ تا ۶۴ حرف یا عدد انگلیسی باشد.';
    if (b.discount_type !== undefined && !['percent','fixed'].includes(b.discount_type)) return 'نوع تخفیف معتبر نیست.';
    if (b.discount_value !== undefined && (!Number.isSafeInteger(b.discount_value) || b.discount_value < 1 || b.discount_value > 9007199254740991)) return 'مقدار تخفیف معتبر نیست.';
    if ((b.discount_type === 'percent' || (!partial && b.discount_type === 'percent')) && b.discount_value > 100) return 'تخفیف درصدی نمی‌تواند بیشتر از ۱۰۰ درصد باشد.';
    for (const key of ['minimum_order_toman','maximum_discount_toman']) if (b[key] !== undefined && b[key] !== null && (!Number.isSafeInteger(b[key]) || b[key] < 0)) return 'مبلغ حداقل خرید یا سقف تخفیف معتبر نیست.';
    for (const key of ['usage_limit','per_customer_limit']) if (b[key] !== undefined && b[key] !== null && (!Number.isSafeInteger(b[key]) || b[key] < 1 || b[key] > 2147483647)) return 'محدودیت استفاده باید عدد صحیح مثبت باشد.';
    for (const key of ['starts_at','expires_at']) if (b[key] !== undefined && b[key] !== null && (typeof b[key] !== 'string' || Number.isNaN(Date.parse(b[key])))) return 'تاریخ شروع یا پایان معتبر نیست.';
    if (b.starts_at && b.expires_at && Date.parse(b.expires_at) <= Date.parse(b.starts_at)) return 'تاریخ پایان باید بعد از تاریخ شروع باشد.';
    if (b.is_active !== undefined && typeof b.is_active !== 'boolean') return 'وضعیت فعال بودن معتبر نیست.';
    return null;
  }

  router.get('/api/admin/coupons', requireAdmin, allowRoles('owner','manager','catalog'), async (_req,res) => {
    try {
      const result=await pool.query('SELECT c.id,c.code,c.discount_type,c.discount_value,c.minimum_order_toman,c.maximum_discount_toman,c.usage_limit,c.per_customer_limit,c.starts_at,c.expires_at,c.is_active,c.created_at,COUNT(cr.id)::integer AS redemption_count FROM coupons c LEFT JOIN coupon_redemptions cr ON cr.coupon_id=c.id GROUP BY c.id ORDER BY c.created_at DESC LIMIT 200');
      res.json({items:result.rows});
    } catch(_error) { res.status(500).json({error:'دریافت کدهای تخفیف ناموفق بود.'}); }
  });

  router.post('/api/admin/coupons', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    const b=req.body||{},error=validateCoupon(b);
    if(error)return res.status(400).json({error});
    try {
      const result=await pool.query('INSERT INTO coupons (code,discount_type,discount_value,minimum_order_toman,maximum_discount_toman,usage_limit,per_customer_limit,starts_at,expires_at,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,code,discount_type,discount_value,minimum_order_toman,maximum_discount_toman,usage_limit,per_customer_limit,starts_at,expires_at,is_active',[b.code.trim().toUpperCase(),b.discount_type,b.discount_value,b.minimum_order_toman||0,b.maximum_discount_toman??null,b.usage_limit??null,b.per_customer_limit??null,b.starts_at||null,b.expires_at||null,req.admin.sub]);
      await audit(req,'coupon.create','coupon',result.rows[0].id,result.rows[0]);
      res.status(201).json({item:result.rows[0]});
    } catch(error) {
      if(error.code==='23505')return res.status(409).json({error:'این کد تخفیف قبلاً ثبت شده است.'});
      res.status(500).json({error:'ثبت کد تخفیف ناموفق بود.'});
    }
  });

  router.patch('/api/admin/coupons/:id', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه کد تخفیف معتبر نیست.'});
    const b=req.body||{},error=validateCoupon(b,true);
    if(error)return res.status(400).json({error});
    const keys=['code','discount_type','discount_value','minimum_order_toman','maximum_discount_toman','usage_limit','per_customer_limit','starts_at','expires_at','is_active'].filter(k=>Object.prototype.hasOwnProperty.call(b,k));
    if(!keys.length)return res.status(400).json({error:'موردی برای ویرایش ارسال نشده است.'});
    try {
      const values=keys.map(k=>k==='code'?b[k].trim().toUpperCase():b[k]);
      const dollar=String.fromCharCode(36);const sets=keys.map((k,i)=>k+'='+dollar+(i+1));values.push(req.params.id);
      const result=await pool.query('UPDATE coupons SET '+sets.join(',')+' WHERE id='+dollar+values.length+' RETURNING id,code,discount_type,discount_value,minimum_order_toman,maximum_discount_toman,usage_limit,per_customer_limit,starts_at,expires_at,is_active',values);
      if(!result.rowCount)return res.status(404).json({error:'کد تخفیف پیدا نشد.'});
      await audit(req,'coupon.update','coupon',req.params.id,result.rows[0]);
      res.json({item:result.rows[0]});
    } catch(error) {
      if(error.code==='23505')return res.status(409).json({error:'این کد تخفیف قبلاً ثبت شده است.'});
      res.status(500).json({error:'ویرایش کد تخفیف ناموفق بود.'});
    }
  });

  router.delete('/api/admin/coupons/:id', requireAdmin, allowRoles('owner','manager','catalog'), async (req,res) => {
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه کد تخفیف معتبر نیست.'});
    try {
      const result=await pool.query('UPDATE coupons SET is_active=FALSE WHERE id=$1 AND is_active=TRUE RETURNING id',[req.params.id]);
      if(!result.rowCount)return res.status(404).json({error:'کد تخفیف فعال پیدا نشد.'});
      await audit(req,'coupon.deactivate','coupon',req.params.id,{is_active:false});
      res.json({ok:true,message:'کد تخفیف غیرفعال شد؛ سوابق استفاده حفظ شدند.'});
    } catch(_error) { res.status(500).json({error:'غیرفعال‌سازی کد تخفیف ناموفق بود.'}); }
  });


  router.get('/api/admin/returns',requireAdmin,allowRoles('owner','manager','orders','support','warehouse'),async(req,res)=>{
    const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||50,1),100);
    const offset=Math.max(Number.parseInt(req.query.offset,10)||0,0);
    try{
      const result=await pool.query(`
        SELECT rr.id,rr.return_number,rr.order_id,o.order_number,o.payment_status,
          rr.customer_id,c.full_name AS customer_name,c.phone AS customer_phone,
          rr.status,rr.reason,rr.customer_note,rr.admin_note,rr.refund_amount_toman,
          rr.refund_reference,rr.resolution_reference,rr.created_at,rr.reviewed_at,
          COALESCE(json_agg(json_build_object(
            'id',rri.id,'order_item_id',rri.order_item_id,
            'product_name',oi.product_name_snapshot,'quantity',rri.quantity,
            'received_quantity',rri.received_quantity,'unit_price_toman',oi.unit_price_toman,
            'resolution',rri.resolution
          )) FILTER (WHERE rri.id IS NOT NULL),'[]'::json) AS items
        FROM return_requests rr
        JOIN orders o ON o.id=rr.order_id
        JOIN customers c ON c.id=rr.customer_id
        LEFT JOIN return_request_items rri ON rri.return_request_id=rr.id
        LEFT JOIN order_items oi ON oi.id=rri.order_item_id
        WHERE ($3::boolean = FALSE OR rr.status='approved')
        GROUP BY rr.id,o.order_number,o.payment_status,c.full_name,c.phone
        ORDER BY rr.created_at DESC LIMIT $1 OFFSET $2
      `,[limit,offset,req.admin.role==='warehouse']);
      const items=req.admin.role==='warehouse'
         ?result.rows.map(row=>({...row,customer_id:null,customer_name:null,customer_phone:null,customer_note:null,admin_note:null,refund_amount_toman:null,refund_reference:null,resolution_reference:null,payment_status:null,items:(row.items||[]).map(({unit_price_toman,...item})=>item)}))
         :result.rows;
       res.json({items,limit,offset});
    }catch(_error){res.status(500).json({error:'دریافت درخواست‌های مرجوعی ناموفق بود.'});}
  });

  router.patch('/api/admin/returns/:id/review',requireAdmin,allowRoles('owner','manager','orders'),async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه مرجوعی معتبر نیست.'});
    const decision=req.body&&req.body.decision, note=req.body&&req.body.admin_note;
    if(!['approved','rejected'].includes(decision))return res.status(400).json({error:'تصمیم مرجوعی باید تأیید یا رد باشد.'});
    if(note!==undefined&&note!==null&&(typeof note!=='string'||note.length>2000))return res.status(400).json({error:'یادداشت مدیر معتبر نیست.'});
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'اتصال به پایگاه داده موقتاً در دسترس نیست.'});}
    try{
      await client.query('BEGIN');
      const rr=await client.query('SELECT id,order_id,status FROM return_requests WHERE id=$1 FOR UPDATE',[req.params.id]);
      if(!rr.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'درخواست مرجوعی پیدا نشد.'});}
      if(rr.rows[0].status!=='requested'){await client.query('ROLLBACK');return res.status(409).json({error:'این درخواست قبلاً بررسی شده است.'});}
      const order=await client.query('SELECT status FROM orders WHERE id=$1',[rr.rows[0].order_id]);
      if(!order.rowCount||order.rows[0].status!=='delivered'){await client.query('ROLLBACK');return res.status(409).json({error:'درخواست مرجوعی فقط برای سفارش تحویل‌شده قابل بررسی است.'});}
      if(decision==='approved'){
        const items=await client.query('SELECT order_item_id,quantity FROM return_request_items WHERE return_request_id=$1 ORDER BY order_item_id',[req.params.id]);
        if(!items.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'درخواست مرجوعی قلم کالایی ندارد.'});}
        for(const item of items.rows){
          const orderItem=await client.query('SELECT quantity FROM order_items WHERE id=$1 AND order_id=$2 FOR UPDATE',[item.order_item_id,rr.rows[0].order_id]);
          if(!orderItem.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'یکی از اقلام مرجوعی متعلق به این سفارش نیست.'});}
          const used=await client.query('SELECT COALESCE(SUM(rri.quantity),0)::integer AS qty FROM return_request_items rri JOIN return_requests other ON other.id=rri.return_request_id WHERE rri.order_item_id=$1 AND other.id<>$2 AND other.status IN (\'approved\',\'received\',\'refunded\',\'closed\')',[item.order_item_id,req.params.id]);
          if(Number(used.rows[0].qty)+Number(item.quantity)>Number(orderItem.rows[0].quantity)){await client.query('ROLLBACK');return res.status(409).json({error:'مقدار مرجوعی از تعداد خریداری‌شده بیشتر می‌شود.'});}
        }
      }
      const updated=await client.query('UPDATE return_requests SET status=$1,admin_note=$2,reviewed_by=$3,reviewed_at=NOW(),updated_at=NOW() WHERE id=$4 RETURNING id,status,admin_note,reviewed_at',[decision,note||null,req.admin.sub,req.params.id]);
      await client.query('COMMIT');await audit(req,'return.review','return_request',req.params.id,updated.rows[0]);
      res.json({item:updated.rows[0],message:decision==='approved'?'درخواست مرجوعی تأیید شد؛ پس از دریافت فیزیکی کالا، مرحله انبار و بازپرداخت باید جداگانه ثبت شود.':'درخواست مرجوعی رد شد.'});
    }catch(_error){await client.query('ROLLBACK');res.status(500).json({error:'بررسی درخواست مرجوعی ناموفق بود.'});}finally{client.release();}
  });

  router.patch('/api/admin/returns/:id/receive',requireAdmin,allowRoles('owner','manager','orders','warehouse'),async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه مرجوعی معتبر نیست.'});
    const b=req.body||{},resolution=b.resolution,restock=b.restock;
    if(!['refund','replacement','store_credit'].includes(resolution)||typeof restock!=='boolean')return res.status(400).json({error:'نوع تعیین تکلیف و تصمیم موجودی باید مشخص باشد.'});
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'پایگاه داده در دسترس نیست.'});}
    try{
      await client.query('BEGIN');
      const rr=await client.query('SELECT id,order_id,status FROM return_requests WHERE id=$1 FOR UPDATE',[req.params.id]);
      if(!rr.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'درخواست مرجوعی پیدا نشد.'});}
      if(rr.rows[0].status!=='approved'){await client.query('ROLLBACK');return res.status(409).json({error:'فقط درخواست تأییدشده و دریافت‌نشده قابل ثبت دریافت فیزیکی است.'});}
      const lines=await client.query('SELECT rri.id,rri.quantity,oi.product_id,oi.variant_id,oi.product_name_snapshot,oi.cost_unit_price_snapshot_toman FROM return_request_items rri JOIN order_items oi ON oi.id=rri.order_item_id WHERE rri.return_request_id=$1 FOR UPDATE',[req.params.id]);
      if(!lines.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'اقلام مرجوعی پیدا نشدند.'});}
      for(const line of lines.rows){
        if(restock){
          if(line.variant_id){
            await client.query('UPDATE product_variants SET stock_quantity=stock_quantity+$1,updated_at=NOW() WHERE id=$2',[line.quantity,line.variant_id]);
            await client.query('INSERT INTO variant_stock_movements(variant_id,admin_id,movement_type,quantity_change,note) VALUES($1,$2,\'return\',$3,$4)',[line.variant_id,req.admin.sub,line.quantity,'بازگشت کالای مرجوعی '+req.params.id]);
          }else if(line.product_id){
            await client.query('UPDATE products SET stock_quantity=stock_quantity+$1,updated_at=NOW() WHERE id=$2',[line.quantity,line.product_id]);
            await client.query('INSERT INTO stock_movements(product_id,admin_id,order_id,movement_type,quantity_change,note) VALUES($1,$2,$3,\'return\',$4,$5)',[line.product_id,req.admin.sub,rr.rows[0].order_id,line.quantity,'بازگشت کالای مرجوعی '+req.params.id]);
          }else{throw Object.assign(new Error('محصول اصلی برای ثبت ورود به انبار پیدا نشد: '+line.product_name_snapshot),{status:409});}
        }
        await client.query('UPDATE return_request_items SET received_quantity=quantity,resolution=$1,restocked_cost_credit_toman=$2 WHERE id=$3',[resolution,restock&&line.cost_unit_price_snapshot_toman!==null?Number(line.cost_unit_price_snapshot_toman)*Number(line.quantity):0,line.id]);
      }
      const updated=await client.query('UPDATE return_requests SET status=\'received\',received_by=$1,received_at=NOW(),restocked_at=CASE WHEN $2 THEN NOW() ELSE NULL END,updated_at=NOW() WHERE id=$3 RETURNING id,status,received_at,restocked_at',[req.admin.sub,restock,req.params.id]);
      await client.query('COMMIT');await audit(req,'return.receive','return_request',req.params.id,{...updated.rows[0],restocked:restock,resolution});
      res.json({item:updated.rows[0],message:restock?'دریافت مرجوعی ثبت شد و تعداد قابل فروش به موجودی انبار برگشت.':'دریافت مرجوعی ثبت شد؛ کالا به موجودی قابل فروش اضافه نشد.'});
    }catch(error){await client.query('ROLLBACK');res.status(error.status||500).json({error:error.status?error.message:'ثبت دریافت فیزیکی مرجوعی ناموفق بود.'});}finally{client.release();}
  });

  router.post('/api/admin/returns/:id/refund',requireAdmin,allowRoles('owner','manager','orders'),async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه مرجوعی معتبر نیست.'});
    const b=req.body||{},reference=typeof b.refund_reference==='string'?b.refund_reference.trim():'';
    if(!reference||reference.length>160||!Number.isSafeInteger(b.refund_amount_toman)||b.refund_amount_toman<1)return res.status(400).json({error:'مبلغ و شماره پیگیری واقعی بازپرداخت الزامی است.'});
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'پایگاه داده در دسترس نیست.'});}
    try{
      await client.query('BEGIN');
      const rr=await client.query('SELECT rr.id,rr.order_id,rr.status,o.payment_status,o.payment_method,o.total_toman FROM return_requests rr JOIN orders o ON o.id=rr.order_id WHERE rr.id=$1 FOR UPDATE OF rr,o',[req.params.id]);
      if(!rr.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'درخواست مرجوعی پیدا نشد.'});}
      if(rr.rows[0].status!=='received'||rr.rows[0].payment_status!=='paid'){await client.query('ROLLBACK');return res.status(409).json({error:'بازپرداخت فقط برای کالای دریافت‌شده از سفارشی که وجه آن پرداخت شده قابل ثبت است.'});}
      const maximum=await client.query('SELECT COALESCE(SUM(oi.unit_price_toman*rri.received_quantity),0)::bigint AS amount FROM return_request_items rri JOIN order_items oi ON oi.id=rri.order_item_id WHERE rri.return_request_id=$1 AND rri.resolution=\'refund\'',[req.params.id]);
      const amount=Number(b.refund_amount_toman),maxAmount=Number(maximum.rows[0].amount);
      if(!Number.isSafeInteger(maxAmount)||amount>maxAmount){await client.query('ROLLBACK');return res.status(400).json({error:'مبلغ بازپرداخت از ارزش کالاهای دریافت‌شده با روش بازپرداخت بیشتر است.'});}
      const duplicate=await client.query('SELECT 1 FROM return_requests WHERE refund_reference=$1 AND id<>$2',[reference,req.params.id]);
      if(duplicate.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'این شماره پیگیری قبلاً برای مرجوعی دیگری ثبت شده است.'});}
      await client.query('UPDATE return_requests SET status=\'refunded\',refund_amount_toman=$1,refund_reference=$2,refunded_by=$3,refunded_at=NOW(),updated_at=NOW() WHERE id=$4',[amount,reference,req.admin.sub,req.params.id]);
      await client.query('INSERT INTO payment_records(order_id,method,amount_toman,status,gateway_reference) VALUES($1,$2,$3,\'refunded\',$4)',[rr.rows[0].order_id,rr.rows[0].payment_method,amount,reference]);
      const totalRefunded=await client.query('SELECT COALESCE(SUM(refund_amount_toman),0)::bigint AS amount FROM return_requests WHERE order_id=$1 AND status=\'refunded\'',[rr.rows[0].order_id]);
      if(Number(totalRefunded.rows[0].amount)>=Number(rr.rows[0].total_toman))await client.query('UPDATE orders SET payment_status=\'refunded\',updated_at=NOW() WHERE id=$1',[rr.rows[0].order_id]);
      await client.query('COMMIT');await audit(req,'return.refund.record','return_request',req.params.id,{refund_amount_toman:amount,refund_reference:reference});
      res.json({ok:true,message:'بازپرداخت دستی ثبت شد. این سامانه پولی به حساب بانکی منتقل نکرده است.',refund_amount_toman:amount});
    }catch(_error){await client.query('ROLLBACK');res.status(500).json({error:'ثبت سابقه بازپرداخت ناموفق بود.'});}finally{client.release();}
  });

  router.post('/api/admin/returns/:id/close',requireAdmin,allowRoles('owner','manager','orders'),async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه مرجوعی معتبر نیست.'});
    const reference=typeof (req.body&&req.body.resolution_reference)==='string'?req.body.resolution_reference.trim():'';
    if(!reference||reference.length>160)return res.status(400).json({error:'شماره پیگیری واقعی تعویض یا اعتبار فروشگاه الزامی است.'});
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'پایگاه داده در دسترس نیست.'});}
    try{
      await client.query('BEGIN');
      const rr=await client.query('SELECT id,status FROM return_requests WHERE id=$1 FOR UPDATE',[req.params.id]);
      if(!rr.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'درخواست مرجوعی پیدا نشد.'});}
      if(rr.rows[0].status!=='received'){await client.query('ROLLBACK');return res.status(409).json({error:'فقط مرجوعی دریافت‌شده قابل بستن است.'});}
      const resolutions=await client.query('SELECT DISTINCT resolution FROM return_request_items WHERE return_request_id=$1',[req.params.id]);
      if(!resolutions.rowCount||resolutions.rows.some(row=>!['replacement','store_credit'].includes(row.resolution))){await client.query('ROLLBACK');return res.status(409).json({error:'این درخواست برای بازپرداخت وجه است یا روش تعیین تکلیف آن مشخص نشده است.'});}
      const updated=await client.query('UPDATE return_requests SET status=\'closed\',resolution_reference=$1,closed_by=$2,closed_at=NOW(),updated_at=NOW() WHERE id=$3 RETURNING id,status,resolution_reference,closed_at',[reference,req.admin.sub,req.params.id]);
      await client.query('COMMIT');await audit(req,'return.close','return_request',req.params.id,updated.rows[0]);
      res.json({item:updated.rows[0],message:'تکمیل دستی تعویض یا اعتبار فروشگاه ثبت شد؛ این سامانه کالا یا اعتبار مالی را خودکار ایجاد نکرده است.'});
    }catch(_error){await client.query('ROLLBACK');res.status(500).json({error:'بستن درخواست مرجوعی ناموفق بود.'});}finally{client.release();}
  });

  router.get('/api/admin/reviews',requireAdmin,allowRoles('owner','manager','catalog','support'),async(req,res)=>{
    const status=['pending','approved','rejected'].includes(req.query.status)?req.query.status:null;
    const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||50,1),100);
    try{
      const result=await pool.query('SELECT r.id,r.product_id,p.name AS product_name,r.customer_id,c.full_name AS customer_name,r.rating,r.title,r.body,r.status,r.created_at FROM product_reviews r JOIN products p ON p.id=r.product_id JOIN customers c ON c.id=r.customer_id WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.created_at DESC LIMIT $2',[status,limit]);
      res.json({items:result.rows});
    }catch(_error){res.status(500).json({error:'دریافت دیدگاه‌ها ناموفق بود.'});}
  });

  router.patch('/api/admin/reviews/:id/moderate',requireAdmin,allowRoles('owner','manager','catalog','support'),async(req,res)=>{
    if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه دیدگاه معتبر نیست.'});
    const status=req.body&&req.body.status;
    if(!['approved','rejected'].includes(status))return res.status(400).json({error:'وضعیت بررسی دیدگاه معتبر نیست.'});
    try{
      const result=await pool.query('UPDATE product_reviews SET status=$1,moderated_by=$2,moderated_at=NOW() WHERE id=$3 RETURNING id,product_id,rating,status,moderated_at',[status,req.admin.sub,req.params.id]);
      if(!result.rowCount)return res.status(404).json({error:'دیدگاه پیدا نشد.'});
      await audit(req,'review.moderate','product_review',req.params.id,result.rows[0]);
      res.json({item:result.rows[0]});
    }catch(_error){res.status(500).json({error:'بررسی دیدگاه ناموفق بود.'});}
  });

  return router;
};
