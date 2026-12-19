const express = require('express');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

module.exports = function createCustomerCommerceRouter({ pool }) {
  const router = express.Router();
  const otpPepper = process.env.CUSTOMER_OTP_PEPPER || '';

  function normalizePhone(value) {
    if (typeof value !== 'string') return '';
    let phone = value.replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s()-]/g, '');
    if (phone.startsWith('0098')) phone = '+98' + phone.slice(4);
    if (phone.startsWith('98') && !phone.startsWith('+')) phone = '+' + phone;
    if (phone.startsWith('09')) phone = '+98' + phone.slice(1);
    return /^\+989\d{9}$/.test(phone) ? phone : '';
  }

  function hashCode(phone, code) {
    return crypto.createHmac('sha256', otpPepper).update(phone + ':' + code).digest('hex');
  }

  async function requireCustomer(req, res, next) {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) return res.status(503).json({ error: 'تنظیمات امنیتی ورود مشتری کامل نشده است.' });
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ error: 'برای ادامه ابتدا شماره موبایل خود را تأیید کنید.' });
    let payload;
    try {
      payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'online-store-api', audience: 'online-store-customer' });
    } catch (_error) {
      return res.status(401).json({ error: 'نشست مشتری معتبر نیست؛ دوباره وارد شوید.' });
    }
    if (!payload || !/^[1-9]\d*$/.test(String(payload.sub))) return res.status(401).json({ error: 'نشست مشتری معتبر نیست.' });
    try {
      const result = await pool.query('SELECT id,phone,full_name FROM customers WHERE id=$1', [payload.sub]);
      if (!result.rowCount) return res.status(401).json({ error: 'حساب مشتری پیدا نشد.' });
      req.customer = result.rows[0];
      next();
    } catch (_error) {
      res.status(503).json({ error: 'بررسی حساب مشتری موقتاً در دسترس نیست.' });
    }
  }

  router.post('/api/customer/otp/request', async (req, res) => {
    const phone = normalizePhone(req.body && req.body.phone);
    if (!phone) return res.status(400).json({ error: 'شماره موبایل ایران معتبر نیست.' });
    if (otpPepper.length < 32) return res.status(503).json({ error: 'کلید خصوصی OTP تنظیم نشده است.' });
    if (!process.env.SMS_PROVIDER_URL || !process.env.SMS_PROVIDER_TOKEN) {
      return res.status(503).json({ error: 'ارسال پیامک هنوز فعال نشده است؛ اتصال سرویس پیامکی باید در تنظیمات خصوصی سرور انجام شود.' });
    }
    try {
      const recent = await pool.query(
        'SELECT COUNT(*)::integer AS count FROM customer_otp_challenges WHERE phone=$1 AND created_at>NOW()-INTERVAL \'15 minutes\'',
        [phone]
      );
      if (recent.rows[0].count >= 3) return res.status(429).json({ error: 'برای این شماره درخواست زیادی ثبت شده است؛ ۱۵ دقیقه دیگر تلاش کنید.' });
      const code = String(crypto.randomInt(100000, 1000000));
      const inserted = await pool.query(
        'INSERT INTO customer_otp_challenges(phone,code_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL \'5 minutes\') RETURNING id',
        [phone, hashCode(phone, code)]
      );
      let response;
      try {
        response = await fetch(process.env.SMS_PROVIDER_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.SMS_PROVIDER_TOKEN },
          body: JSON.stringify({ to: phone, message: 'کد ورود شما: ' + code })
        });
      } catch (_error) {
        await pool.query('UPDATE customer_otp_challenges SET consumed_at=NOW() WHERE id=$1', [inserted.rows[0].id]);
        return res.status(503).json({ error: 'ارتباط با سرویس پیامک برقرار نشد؛ بعداً دوباره تلاش کنید.' });
      }
      if (!response.ok) {
        await pool.query('UPDATE customer_otp_challenges SET consumed_at=NOW() WHERE id=$1', [inserted.rows[0].id]);
        return res.status(503).json({ error: 'سرویس پیامک درخواست را نپذیرفت؛ تنظیمات ارائه‌دهنده را بررسی کنید.' });
      }
      res.status(202).json({ ok: true, expires_in: 300, message: 'کد تأیید ارسال شد.' });
    } catch (_error) {
      res.status(503).json({ error: 'ثبت درخواست ورود موقتاً ناموفق بود.' });
    }
  });

  router.post('/api/customer/otp/verify', async (req, res) => {
    const phone = normalizePhone(req.body && req.body.phone);
    const code = typeof req.body.code === 'string' ? req.body.code.trim() : '';
    if (!phone || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'شماره موبایل یا کد شش‌رقمی معتبر نیست.' });
    if (otpPepper.length < 32 || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      return res.status(503).json({ error: 'تنظیمات امنیتی ورود کامل نشده است.' });
    }
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const challenge = await client.query(
        'SELECT id,code_hash,attempts FROM customer_otp_challenges WHERE phone=$1 AND consumed_at IS NULL AND expires_at>NOW() ORDER BY id DESC LIMIT 1 FOR UPDATE',
        [phone]
      );
      if (!challenge.rowCount || challenge.rows[0].attempts >= 5) {
        await client.query('ROLLBACK');
        return res.status(401).json({ error: 'کد تأیید معتبر نیست یا منقضی شده است.' });
      }
      const expected = Buffer.from(challenge.rows[0].code_hash, 'hex');
      const supplied = Buffer.from(hashCode(phone, code), 'hex');
      const matches = expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
      if (!matches) {
        await client.query('UPDATE customer_otp_challenges SET attempts=attempts+1 WHERE id=$1', [challenge.rows[0].id]);
        await client.query('COMMIT');
        return res.status(401).json({ error: 'کد تأیید اشتباه است.' });
      }
      await client.query('UPDATE customer_otp_challenges SET consumed_at=NOW() WHERE id=$1', [challenge.rows[0].id]);
      const customer = await client.query(
        'INSERT INTO customers(phone) VALUES($1) ON CONFLICT(phone) DO UPDATE SET phone=EXCLUDED.phone RETURNING id,phone,full_name',
        [phone]
      );
      await client.query('COMMIT');
      const token = jwt.sign(
        { sub: String(customer.rows[0].id) },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '30d', issuer: 'online-store-api', audience: 'online-store-customer' }
      );
      res.json({ token, token_type: 'Bearer', expires_in: 2592000, customer: customer.rows[0] });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(503).json({ error: 'تأیید شماره موبایل موقتاً ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/customer/me', requireCustomer, (req, res) => res.json({ customer: req.customer }));

  router.patch('/api/customer/me', requireCustomer, async (req,res)=>{
    const fullName=typeof (req.body&&req.body.full_name)==='string'?req.body.full_name.trim():'';
    if(fullName.length>120)return res.status(400).json({error:'نام نمی‌تواند بیشتر از ۱۲۰ نویسه باشد.'});
    try{
      const result=await pool.query(
        'UPDATE customers SET full_name=$1 WHERE id=$2 RETURNING id,phone,full_name',
        [fullName||null,req.customer.id]
      );
      res.json({customer:result.rows[0],message:'اطلاعات پروفایل ذخیره شد.'});
    }catch(_error){res.status(503).json({error:'ذخیره پروفایل ناموفق بود.'});}
  });


  router.get('/api/customer/wishlist', requireCustomer, async (req,res)=>{
    try{
      const result=await pool.query(
        `SELECT p.id,p.name,p.slug,p.sku,p.price_toman,p.image_url,p.stock_quantity,p.is_active,
                p.category_id,c.name AS category_name
         FROM customer_wishlist w JOIN products p ON p.id=w.product_id
         LEFT JOIN categories c ON c.id=p.category_id
         WHERE w.customer_id=$1 AND p.is_active=TRUE
         ORDER BY w.created_at DESC,w.id DESC`,
        [req.customer.id]
      );
      res.json({items:result.rows});
    }catch(_error){res.status(503).json({error:'دریافت علاقه‌مندی‌ها ناموفق بود.'});}
  });

  router.post('/api/customer/wishlist', requireCustomer, async (req,res)=>{
    const productId=Number(req.body&&req.body.product_id);
    if(!Number.isSafeInteger(productId)||productId<1)return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
    try{
      const product=await pool.query('SELECT id FROM products WHERE id=$1 AND is_active=TRUE',[productId]);
      if(!product.rowCount)return res.status(404).json({error:'محصول فعال پیدا نشد.'});
      const result=await pool.query(
        'INSERT INTO customer_wishlist(customer_id,product_id) VALUES($1,$2) ON CONFLICT(customer_id,product_id) DO NOTHING RETURNING id',
        [req.customer.id,productId]
      );
      res.status(result.rowCount?201:200).json({ok:true,added:!!result.rowCount});
    }catch(_error){res.status(503).json({error:'ثبت علاقه‌مندی ناموفق بود.'});}
  });

  router.delete('/api/customer/wishlist/:productId', requireCustomer, async (req,res)=>{
    if(!/^[1-9]\d*$/.test(req.params.productId))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
    try{
      await pool.query('DELETE FROM customer_wishlist WHERE customer_id=$1 AND product_id=$2',[req.customer.id,req.params.productId]);
      res.json({ok:true,removed:true});
    }catch(_error){res.status(503).json({error:'حذف علاقه‌مندی ناموفق بود.'});}
  });


  router.get('/api/customer/addresses', requireCustomer, async (req, res) => {
    try {
      const result = await pool.query(
        'SELECT id,title,recipient_name,recipient_phone,province,city,postal_code,address,is_default,created_at FROM customer_addresses WHERE customer_id=$1 ORDER BY is_default DESC,id DESC',
        [req.customer.id]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'دریافت نشانی‌ها ناموفق بود.' }); }
  });

  router.post('/api/customer/addresses', requireCustomer, async (req, res) => {
    const b = req.body || {};
    const fields = ['recipient_name','recipient_phone','province','city','address'];
    if (fields.some(k => typeof b[k] !== 'string' || !b[k].trim()) ||
        fields.some(k => b[k].trim().length > (k === 'address' ? 2000 : 160)) ||
        (b.postal_code !== undefined && b.postal_code !== null && (typeof b.postal_code !== 'string' || b.postal_code.length > 20)) ||
        (b.title !== undefined && b.title !== null && (typeof b.title !== 'string' || b.title.length > 80))) {
      return res.status(400).json({ error: 'اطلاعات نشانی کامل یا معتبر نیست.' });
    }
    const recipientPhone = normalizePhone(b.recipient_phone);
    if (!recipientPhone) return res.status(400).json({ error: 'شماره موبایل گیرنده معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const existing = await client.query('SELECT COUNT(*)::integer AS count FROM customer_addresses WHERE customer_id=$1', [req.customer.id]);
      if (existing.rows[0].count >= 20) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'حداکثر ۲۰ نشانی برای هر حساب قابل ثبت است.' });
      }
      const result = await client.query(
        `INSERT INTO customer_addresses(customer_id,title,recipient_name,recipient_phone,province,city,postal_code,address,is_default)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id,title,recipient_name,recipient_phone,province,city,postal_code,address,is_default`,
        [req.customer.id,b.title || null,b.recipient_name.trim(),recipientPhone,b.province.trim(),b.city.trim(),b.postal_code || null,b.address.trim(),Boolean(b.is_default) || existing.rows[0].count===0]
      );
      await client.query('COMMIT');
      res.status(201).json({ item: result.rows[0] });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(500).json({ error: 'ثبت نشانی ناموفق بود.' });
    } finally { client.release(); }
  });

  async function createOrderForCustomer(req,res,customer) {
    const b = req.body || {};
    let addressId = req.guestCheckout ? '' : String(b.address_id || '');
    const key = typeof req.get('idempotency-key') === 'string' ? req.get('idempotency-key').trim() : '';
    const method = b.payment_method;
    if ((!req.guestCheckout && !/^[1-9]\d*$/.test(addressId)) || !/^[A-Za-z0-9._:-]{12,100}$/.test(key) ||
        !['card_transfer','cash_on_delivery'].includes(method) ||
        !Array.isArray(b.items) || b.items.length < 1 || b.items.length > 30) {
      return res.status(400).json({ error: 'نشانی، روش پرداخت، کلید یکتای درخواست یا اقلام سفارش معتبر نیست.' });
    }
    const seen = new Set();
    for (const item of b.items) {
      if (!item || !/^[1-9]\d*$/.test(String(item.product_id)) ||
          !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 50 ||
          (item.variant_id !== undefined && item.variant_id !== null && !/^[1-9]\d*$/.test(String(item.variant_id))) ||
          seen.has(String(item.product_id) + ':' + String(item.variant_id || ''))) {
        return res.status(400).json({ error: 'یکی از اقلام سفارش نامعتبر یا تکراری است.' });
      }
      seen.add(String(item.product_id) + ':' + String(item.variant_id || ''));
    }
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const previous = await client.query(
        'SELECT order_id FROM customer_order_requests WHERE customer_id=$1 AND idempotency_key=$2 FOR UPDATE',
        [customer.id,key]
      );
      if (previous.rowCount && previous.rows[0].order_id) {
        const existingOrder = await client.query('SELECT id,order_number,status,total_toman FROM orders WHERE id=$1', [previous.rows[0].order_id]);
        await client.query('COMMIT');
        return res.status(200).json({ order: existingOrder.rows[0], reused: true });
      }
      if (!previous.rowCount) {
        await client.query('INSERT INTO customer_order_requests(customer_id,idempotency_key) VALUES($1,$2)', [customer.id,key]);
      }
      if(req.guestCheckout){
        const address=await client.query('INSERT INTO customer_addresses(customer_id,title,recipient_name,recipient_phone,province,city,postal_code,address,is_default) VALUES($1,$2,$3,$4,$5,$6,$7,$8,FALSE) RETURNING id',[customer.id,'نشانی سفارش مهمان',b.full_name.trim(),customer.phone,b.province.trim(),b.city.trim(),b.postal_code||null,b.address.trim()]);
        addressId=String(address.rows[0].id);
      }else{
        const address=await client.query('SELECT id FROM customer_addresses WHERE id=$1 AND customer_id=$2',[addressId,customer.id]);
        if(!address.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'نشانی انتخاب‌شده متعلق به این حساب نیست.'});}
      }
      const lines = [];
      let subtotal = 0;
      for (const item of [...b.items].sort((a,c) => Number(a.product_id)-Number(c.product_id))) {
        const product = await client.query(
          'SELECT id,name,sku,price_toman,cost_price_toman,stock_quantity,is_active FROM products WHERE id=$1 FOR UPDATE',
          [item.product_id]
        );
        if (!product.rowCount || !product.rows[0].is_active) throw Object.assign(new Error('محصول فعال پیدا نشد.'),{status:409});
        let variant = null;
        if (item.variant_id) {
          const vr = await client.query(
            'SELECT id,sku,option_values,price_toman,cost_price_toman,stock_quantity,is_active FROM product_variants WHERE id=$1 AND product_id=$2 FOR UPDATE',
            [item.variant_id,item.product_id]
          );
          if (!vr.rowCount || !vr.rows[0].is_active) throw Object.assign(new Error('تنوع انتخاب‌شده معتبر نیست.'),{status:409});
          variant = vr.rows[0];
          if (variant.stock_quantity < item.quantity) throw Object.assign(new Error('موجودی تنوع انتخاب‌شده کافی نیست.'),{status:409});
        } else {
          const activeVariants = await client.query('SELECT 1 FROM product_variants WHERE product_id=$1 AND is_active=TRUE LIMIT 1', [item.product_id]);
          if (activeVariants.rowCount) throw Object.assign(new Error('برای این محصول باید یک تنوع انتخاب شود.'),{status:409});
          if (product.rows[0].stock_quantity < item.quantity) throw Object.assign(new Error('موجودی محصول کافی نیست.'),{status:409});
        }
        const unitPrice = Number(variant ? variant.price_toman : product.rows[0].price_toman);
        const lineTotal = unitPrice * item.quantity;
        if (!Number.isSafeInteger(unitPrice) || !Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(subtotal + lineTotal)) {
          throw Object.assign(new Error('مبلغ سفارش از محدوده مجاز بیشتر است.'),{status:400});
        }
        const optionLabel = variant ? Object.entries(variant.option_values).map(([k,v]) => k+': '+v).join('، ') : null;
        lines.push({product:product.rows[0],variant,quantity:item.quantity,unitPrice,lineTotal,optionLabel,costUnitPrice:(variant ? variant.cost_price_toman : product.rows[0].cost_price_toman)});
        subtotal += lineTotal;
      }
      const orderNumber = 'YS-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const order = await client.query(
        `INSERT INTO orders(order_number,customer_id,address_id,status,payment_method,payment_status,subtotal_toman,shipping_fee_toman,discount_toman,total_toman,customer_note,shipping_quote_status,checkout_type)
         VALUES($1,$2,$3,'pending_review',$4,'unpaid',$5,0,0,$5,$6,'awaiting_store_quote',$7)
         RETURNING id,order_number,status,payment_method,payment_status,subtotal_toman,shipping_fee_toman,total_toman,created_at`,
        [orderNumber,customer.id,addressId,method,subtotal,typeof b.customer_note==='string'?b.customer_note.slice(0,1000):null,req.guestCheckout?'guest':'account']
      );
      await client.query("INSERT INTO order_status_history(order_id,from_status,to_status,actor_type,note) VALUES($1,NULL,'pending_review','system','ثبت اولیه سفارش')",[order.rows[0].id]);
      const notificationTemplate = await client.query(
        `SELECT nt.subject,nt.body FROM notification_templates nt
         LEFT JOIN notification_preferences np ON np.customer_id=$1 AND np.channel='sms'
         WHERE nt.event_key='order.created' AND nt.channel='sms' AND nt.is_active=TRUE
           AND COALESCE(np.transactional_enabled,TRUE)=TRUE
         LIMIT 1`,
        [customer.id]
      );
      if (notificationTemplate.rowCount) {
        const template = notificationTemplate.rows[0];
        const message = String(template.body)
          .replace(/\{\{order_number\}\}/g,order.rows[0].order_number)
          .replace(/\{\{total_toman\}\}/g,String(subtotal));
        await client.query(
          `INSERT INTO notification_outbox(customer_id,channel,event_key,recipient,subject,body)
           VALUES($1,'sms','order.created',$2,$3,$4)`,
          [customer.id,customer.phone,template.subject||null,message]
        );
      }
      for (const line of lines) {
        const item = await client.query(
          `INSERT INTO order_items(order_id,product_id,product_name_snapshot,sku_snapshot,unit_price_toman,quantity,line_total_toman,variant_id,variant_label_snapshot,variant_sku_snapshot,cost_unit_price_snapshot_toman)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [order.rows[0].id,line.product.id,line.product.name,line.variant ? line.variant.sku : line.product.sku,line.unitPrice,line.quantity,line.lineTotal,line.variant ? line.variant.id : null,line.optionLabel,line.variant ? line.variant.sku : null,line.costUnitPrice===null||line.costUnitPrice===undefined?null:Number(line.costUnitPrice)]
        );
        if (line.variant) {
          await client.query('UPDATE product_variants SET stock_quantity=stock_quantity-$1,updated_at=NOW() WHERE id=$2',[line.quantity,line.variant.id]);
          await client.query('INSERT INTO variant_stock_movements(variant_id,movement_type,quantity_change,note) VALUES($1,\'reservation\',$2,\'رزرو موجودی سفارش مشتری\')',[line.variant.id,-line.quantity]);
          await client.query('INSERT INTO order_stock_reservations(order_id,variant_id,quantity) VALUES($1,$2,$3)',[order.rows[0].id,line.variant.id,line.quantity]);
        } else {
          await client.query('UPDATE products SET stock_quantity=stock_quantity-$1,updated_at=NOW() WHERE id=$2',[line.quantity,line.product.id]);
          await client.query('INSERT INTO stock_movements(product_id,order_id,movement_type,quantity_change,note) VALUES($1,$2,\'reservation\',$3,\'رزرو موجودی سفارش مشتری\')',[line.product.id,order.rows[0].id,-line.quantity]);
          await client.query('INSERT INTO order_stock_reservations(order_id,product_id,quantity) VALUES($1,$2,$3)',[order.rows[0].id,line.product.id,line.quantity]);
        }
      }
      await client.query('UPDATE customer_order_requests SET order_id=$1 WHERE customer_id=$2 AND idempotency_key=$3',[order.rows[0].id,customer.id,key]);
      await client.query('COMMIT');
      res.status(201).json({ order: order.rows[0], message: 'سفارش ثبت شد و برای بررسی فروشگاه ارسال گردید.' });
    } catch (error) {
      await client.query('ROLLBACK');
      res.status(error.status || 500).json({ error: error.status ? error.message : 'ثبت سفارش ناموفق بود؛ موجودی و سفارش تغییری نکردند.' });
    } finally { client.release(); }
  }

  router.post('/api/customer/orders', requireCustomer, (req,res) => createOrderForCustomer(req,res,req.customer));

  const guestOrderLimiter = require('express-rate-limit')({windowMs:15*60*1000,limit:10,standardHeaders:'draft-7',legacyHeaders:false,message:{error:'تعداد تلاش‌های ثبت سفارش زیاد است؛ کمی بعد دوباره تلاش کنید.'}});
  router.post('/api/guest/orders', guestOrderLimiter, async (req,res) => {
    const b=req.body||{},key=typeof req.get('idempotency-key')==='string'?req.get('idempotency-key').trim():'';
    const phone=normalizePhone(b.phone);
    const required=['full_name','province','city','address'];
    if(!phone||required.some(k=>typeof b[k]!=='string'||!b[k].trim())||b.full_name.trim().length>160||b.province.trim().length>100||b.city.trim().length>100||b.address.trim().length>2000||(b.postal_code!==undefined&&b.postal_code!==null&&(typeof b.postal_code!=='string'||b.postal_code.length>20))||!/^[A-Za-z0-9._:-]{12,100}$/.test(key)||!['card_transfer','cash_on_delivery'].includes(b.payment_method)||!Array.isArray(b.items)||b.items.length<1||b.items.length>30){
      return res.status(400).json({error:'نام، موبایل، نشانی، روش پرداخت، کلید یکتا یا اقلام سفارش معتبر نیست.'});
    }
    const guestSeen=new Set();
    for(const item of b.items){
      if(!item||! /^[1-9]\d*$/.test(String(item.product_id))||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>50||(item.variant_id!==undefined&&item.variant_id!==null&&!/^[1-9]\d*$/.test(String(item.variant_id)))||guestSeen.has(String(item.product_id)+':'+String(item.variant_id||''))){
        return res.status(400).json({error:'یکی از اقلام سفارش مهمان نامعتبر یا تکراری است.'});
      }
      guestSeen.add(String(item.product_id)+':'+String(item.variant_id||''));
    }
    let client;try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'پایگاه داده موقتاً در دسترس نیست.'});}
    let customer;
    try{
      await client.query('BEGIN');
      const savedCustomer=await client.query('INSERT INTO customers(phone,full_name) VALUES($1,$2) ON CONFLICT(phone) DO UPDATE SET full_name=COALESCE(customers.full_name,EXCLUDED.full_name),updated_at=NOW() RETURNING id,phone,full_name',[phone,b.full_name.trim()]);
      customer=savedCustomer.rows[0];
      await client.query('INSERT INTO customer_order_requests(customer_id,idempotency_key) VALUES($1,$2) ON CONFLICT(customer_id,idempotency_key) DO NOTHING',[customer.id,key]);
      const previous=await client.query('SELECT order_id FROM customer_order_requests WHERE customer_id=$1 AND idempotency_key=$2 FOR UPDATE',[customer.id,key]);
      if(previous.rowCount&&previous.rows[0].order_id){
        const existing=await client.query('SELECT id,order_number,status,total_toman FROM orders WHERE id=$1',[previous.rows[0].order_id]);
        await client.query('COMMIT');
        return res.status(200).json({order:existing.rows[0],reused:true,message:'این سفارش قبلاً ثبت شده است.'});
      }
      await client.query('COMMIT');
    }catch(_error){await client.query('ROLLBACK');return res.status(503).json({error:'ثبت اطلاعات خریدار و نشانی ناموفق بود.'});}
    finally{client.release();}
    req.customer=customer;req.guestCheckout=true;req.body={...b};
    return createOrderForCustomer(req,res,customer);
  });

    router.post('/api/customer/support/tickets', requireCustomer, async (req, res) => {
    const b = req.body || {};
    const subject = typeof b.subject === 'string' ? b.subject.trim() : '';
    const message = typeof b.message === 'string' ? b.message.trim() : '';
    if (!subject || subject.length > 200 || !message || message.length > 5000) return res.status(400).json({ error: 'موضوع یا متن پیام معتبر نیست.' });

    // A customer may link a support ticket only to an order that belongs to
    // their own account. Never trust an order ID supplied by the browser.
    const orderId = b.order_id === undefined || b.order_id === null || b.order_id === ''
      ? null : String(b.order_id);
    if (orderId !== null && !/^[1-9]\\d*$/.test(orderId)) {
      return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
    }
    if (orderId !== null) {
      try {
        const ownedOrder = await pool.query(
          'SELECT id FROM orders WHERE id=$1 AND customer_id=$2',
          [orderId, req.customer.id]
        );
        if (!ownedOrder.rowCount) return res.status(404).json({ error: 'سفارش موردنظر برای این حساب پیدا نشد.' });
      } catch (_error) {
        return res.status(503).json({ error: 'بررسی سفارش برای ثبت درخواست پشتیبانی ناموفق بود.' });
      }
    }

    try {
      const result = await pool.query(
        `WITH ticket AS (
           INSERT INTO support_tickets(ticket_number,customer_id,order_id,subject)
           VALUES('TK-'||UPPER(SUBSTRING(MD5(RANDOM()::text||CLOCK_TIMESTAMP()::text) FROM 1 FOR 12)),$1,$2,$3)
           RETURNING id,ticket_number,subject,status,created_at
         )
         INSERT INTO support_messages(ticket_id,sender_customer_id,message)
         SELECT id,$1,$4 FROM ticket
         RETURNING ticket_id`,
        [req.customer.id,orderId,subject,message]
      );
      res.status(201).json({ ticket_id: result.rows[0].ticket_id, message: 'درخواست پشتیبانی ثبت شد.' });
    } catch (_error) { res.status(503).json({ error: 'ثبت درخواست پشتیبانی ناموفق بود.' }); }
  });


  router.get('/api/customer/orders', requireCustomer, async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT o.id,o.order_number,o.status,o.payment_method,o.payment_status,o.subtotal_toman,
                o.shipping_fee_toman,o.discount_toman,o.total_toman,o.shipping_quote_status,o.shipping_quote_note,o.shipping_carrier,o.tracking_number,o.tracking_url,o.shipped_at,o.created_at,
                COALESCE((SELECT json_agg(json_build_object('from_status',h.from_status,'to_status',h.to_status,'actor_type',h.actor_type,'note',h.note,'created_at',h.created_at) ORDER BY h.created_at ASC) FROM order_status_history h WHERE h.order_id=o.id),'[]'::json) AS status_history,
                COALESCE(json_agg(json_build_object('id',oi.id,'product_name',oi.product_name_snapshot,
                  'sku',oi.sku_snapshot,'quantity',oi.quantity,'unit_price_toman',oi.unit_price_toman,
                  'line_total_toman',oi.line_total_toman,'variant',oi.variant_label_snapshot))
                  FILTER(WHERE oi.id IS NOT NULL),'[]'::json) AS items
         FROM orders o LEFT JOIN order_items oi ON oi.order_id=o.id
         WHERE o.customer_id=$1 GROUP BY o.id ORDER BY o.created_at DESC LIMIT 100`,
        [req.customer.id]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'دریافت سفارش‌ها ناموفق بود.' }); }
  });


  router.post('/api/customer/orders/:id/shipping-quote', requireCustomer, async (req, res) => {
    if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
    const decision = req.body && req.body.decision;
    if (!['accepted','rejected'].includes(decision)) return res.status(400).json({ error: 'پاسخ هزینه ارسال معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const order = await client.query(
        'SELECT id,shipping_quote_status,status,total_toman FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE',
        [req.params.id,req.customer.id]
      );
      if (!order.rowCount || order.rows[0].shipping_quote_status !== 'pending_customer' ||
          ['cancelled','returned'].includes(order.rows[0].status)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'هزینه ارسال در انتظار تأیید برای این سفارش وجود ندارد.' });
      }
      const updated = await client.query(
        'UPDATE orders SET shipping_quote_status=$1,updated_at=NOW() WHERE id=$2 RETURNING id,order_number,shipping_fee_toman,total_toman,shipping_quote_status',
        [decision,req.params.id]
      );
      await client.query('COMMIT');
      res.json({ item: updated.rows[0], message: decision === 'accepted' ? 'هزینه ارسال تأیید شد؛ سفارش برای بررسی نهایی فروشگاه آماده است.' : 'هزینه ارسال رد شد؛ می‌توانی سفارش را لغو کنی.' });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(503).json({ error: 'ثبت پاسخ هزینه ارسال ناموفق بود.' });
    } finally { client.release(); }
  });

  router.post('/api/customer/orders/:id/cancel', requireCustomer, async (req, res) => {
    if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const order = await client.query(
        'SELECT id,status,payment_status FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE',
        [req.params.id,req.customer.id]
      );
      if (!order.rowCount || !['pending_review','awaiting_payment'].includes(order.rows[0].status) ||
          order.rows[0].payment_status !== 'unpaid') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'این سفارش در وضعیت قابل لغو توسط مشتری نیست.' });
      }
      await client.query("UPDATE orders SET status='cancelled',updated_at=NOW() WHERE id=$1", [req.params.id]);
      await client.query("INSERT INTO order_status_history(order_id,from_status,to_status,actor_type,note) VALUES($1,$2,'cancelled','customer','لغو توسط مشتری')",[req.params.id,order.rows[0].status]);
      await client.query('COMMIT');
      res.json({ ok: true, message: 'سفارش لغو شد و موجودی رزروشده آزاد گردید.' });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(503).json({ error: 'لغو سفارش ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/customer/support/tickets', requireCustomer, async (req, res) => {
    try {
      const result = await pool.query(
        'SELECT id,ticket_number,subject,status,priority,created_at,updated_at FROM support_tickets WHERE customer_id=$1 ORDER BY updated_at DESC LIMIT 100',
        [req.customer.id]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'دریافت درخواست‌های پشتیبانی ناموفق بود.' }); }
  });

  router.get('/api/customer/support/tickets/:id/messages', requireCustomer, async (req, res) => {
    if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ error: 'شناسه درخواست معتبر نیست.' });
    try {
      const ticket = await pool.query('SELECT id FROM support_tickets WHERE id=$1 AND customer_id=$2', [req.params.id,req.customer.id]);
      if (!ticket.rowCount) return res.status(404).json({ error: 'درخواست پشتیبانی پیدا نشد.' });
      const messages = await pool.query(
        `SELECT id,message,created_at,
          CASE WHEN sender_customer_id IS NULL THEN 'support' ELSE 'customer' END AS sender
         FROM support_messages WHERE ticket_id=$1 AND is_internal_note=FALSE ORDER BY created_at,id`,
        [req.params.id]
      );
      res.json({ items: messages.rows });
    } catch (_error) { res.status(503).json({ error: 'دریافت پیام‌ها ناموفق بود.' }); }
  });

  router.post('/api/customer/reviews', requireCustomer, async (req, res) => {
    const b = req.body || {};
    const rating = b.rating;
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    const title = typeof b.title === 'string' ? b.title.trim() : null;
    if (!/^[1-9]\d*$/.test(String(b.order_item_id || '')) || !Number.isInteger(rating) ||
        rating < 1 || rating > 5 || !body || body.length > 5000 || (title && title.length > 180)) {
      return res.status(400).json({ error: 'امتیاز، متن نظر یا شناسه کالای خریداری‌شده معتبر نیست.' });
    }
    try {
      const purchased = await pool.query(
        `SELECT oi.id,oi.product_id,o.id AS order_id,o.status
         FROM order_items oi JOIN orders o ON o.id=oi.order_id
         WHERE oi.id=$1 AND o.customer_id=$2`,
        [b.order_item_id,req.customer.id]
      );
      if (!purchased.rowCount || purchased.rows[0].status !== 'delivered') {
        return res.status(403).json({ error: 'ثبت نظر فقط برای کالای سفارش تحویل‌شده امکان‌پذیر است.' });
      }
      const result = await pool.query(
        `INSERT INTO product_reviews(product_id,customer_id,order_item_id,rating,title,body,status)
         VALUES($1,$2,$3,$4,$5,$6,'pending')
         RETURNING id,rating,title,body,status,created_at`,
        [purchased.rows[0].product_id,req.customer.id,b.order_item_id,rating,title,body]
      );
      res.status(201).json({ item: result.rows[0], message: 'نظر برای بررسی مدیر فروشگاه ارسال شد.' });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'برای این خرید قبلاً نظر ثبت شده است.' });
      res.status(503).json({ error: 'ثبت نظر ناموفق بود.' });
    }
  });

  router.post('/api/customer/returns', requireCustomer, async (req, res) => {
    const b = req.body || {};
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (!/^[1-9]\d*$/.test(String(b.order_id || '')) || !reason || reason.length > 2000 ||
        !Array.isArray(b.items) || b.items.length < 1 || b.items.length > 30) {
      return res.status(400).json({ error: 'اطلاعات درخواست مرجوعی معتبر نیست.' });
    }
    const seen = new Set();
    for (const item of b.items) {
      if (!item || !/^[1-9]\d*$/.test(String(item.order_item_id || '')) ||
          !Number.isInteger(item.quantity) || item.quantity < 1 || seen.has(String(item.order_item_id))) {
        return res.status(400).json({ error: 'اقلام درخواست مرجوعی نامعتبر یا تکراری هستند.' });
      }
      seen.add(String(item.order_item_id));
    }
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const order = await client.query('SELECT id,status FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE', [b.order_id,req.customer.id]);
      if (!order.rowCount || order.rows[0].status !== 'delivered') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'درخواست مرجوعی فقط برای سفارش تحویل‌شده ثبت می‌شود.' });
      }
      const requestNumber = 'RT-' + crypto.randomBytes(6).toString('hex').toUpperCase();
      const request = await client.query(
        `INSERT INTO return_requests(return_number,order_id,customer_id,reason,customer_note)
         VALUES($1,$2,$3,$4,$5) RETURNING id,return_number,status,created_at`,
        [requestNumber,b.order_id,req.customer.id,reason,typeof b.note==='string'?b.note.slice(0,2000):null]
      );
      for (const item of b.items) {
        const purchased = await client.query(
          'SELECT id,quantity FROM order_items WHERE id=$1 AND order_id=$2',
          [item.order_item_id,b.order_id]
        );
        if (!purchased.rowCount) throw Object.assign(new Error('یکی از کالاها متعلق به این سفارش نیست.'),{status:400});
        const prior = await client.query(
          `SELECT COALESCE(SUM(ri.quantity),0)::integer AS quantity
           FROM return_request_items ri JOIN return_requests rr ON rr.id=ri.return_request_id
           WHERE ri.order_item_id=$1 AND rr.status IN ('requested','approved','received','refunded','closed')`,
          [item.order_item_id]
        );
        if (Number(prior.rows[0].quantity)+item.quantity > purchased.rows[0].quantity) {
          throw Object.assign(new Error('تعداد مرجوعی از تعداد خرید بیشتر می‌شود.'),{status:409});
        }
        await client.query('INSERT INTO return_request_items(return_request_id,order_item_id,quantity) VALUES($1,$2,$3)',[request.rows[0].id,item.order_item_id,item.quantity]);
      }
      await client.query('COMMIT');
      res.status(201).json({ item: request.rows[0], message: 'درخواست مرجوعی برای بررسی فروشگاه ثبت شد؛ وجه یا موجودی هنوز تغییر نکرده است.' });
    } catch (error) {
      await client.query('ROLLBACK');
      res.status(error.status || 500).json({ error: error.status ? error.message : 'ثبت درخواست مرجوعی ناموفق بود.' });
    } finally { client.release(); }
  });

  router.post('/api/customer/wholesale-memberships', requireCustomer, async (req, res) => {
    const b = req.body || {};
    if (!/^[1-9]\d*$/.test(String(b.group_id || '')) ||
        (b.business_name !== undefined && (typeof b.business_name !== 'string' || b.business_name.trim().length > 180)) ||
        (b.business_registration !== undefined && (typeof b.business_registration !== 'string' || b.business_registration.trim().length > 100))) {
      return res.status(400).json({ error: 'اطلاعات درخواست همکاری معتبر نیست.' });
    }
    try {
      const group = await pool.query('SELECT id FROM customer_groups WHERE id=$1 AND is_active=TRUE AND group_type IN (\'wholesale\',\'partner\')', [b.group_id]);
      if (!group.rowCount) return res.status(404).json({ error: 'گروه همکاری فعال پیدا نشد.' });
      const result = await pool.query(
        `INSERT INTO customer_group_memberships(customer_id,group_id,business_name,business_registration,status)
         VALUES($1,$2,$3,$4,'pending')
         ON CONFLICT(customer_id,group_id) DO UPDATE SET
           business_name=EXCLUDED.business_name,business_registration=EXCLUDED.business_registration,
           status=CASE WHEN customer_group_memberships.status='rejected' THEN 'pending' ELSE customer_group_memberships.status END,
           updated_at=NOW()
         RETURNING id,group_id,status,created_at,updated_at`,
        [req.customer.id,b.group_id,b.business_name ? b.business_name.trim() : null,b.business_registration ? b.business_registration.trim() : null]
      );
      res.status(201).json({ item: result.rows[0], message: 'درخواست عضویت برای بررسی مدیر ارسال شد.' });
    } catch (_error) { res.status(503).json({ error: 'ثبت درخواست همکاری ناموفق بود.' }); }
  });



  router.post('/api/customer/support/tickets/:id/reply', requireCustomer, async (req, res) => {
    if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ error: 'شناسه درخواست معتبر نیست.' });
    const message = typeof (req.body && req.body.message) === 'string' ? req.body.message.trim() : '';
    if (!message || message.length > 5000) return res.status(400).json({ error: 'متن پیام باید بین ۱ تا ۵۰۰۰ نویسه باشد.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const ticket = await client.query(
        'SELECT id,status FROM support_tickets WHERE id=$1 AND customer_id=$2 FOR UPDATE',
        [req.params.id,req.customer.id]
      );
      if (!ticket.rowCount || ticket.rows[0].status === 'closed') {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'درخواست پشتیبانی فعال پیدا نشد.' });
      }
      const result = await client.query(
        'INSERT INTO support_messages(ticket_id,sender_customer_id,message) VALUES($1,$2,$3) RETURNING id,message,created_at',
        [req.params.id,req.customer.id,message]
      );
      await client.query("UPDATE support_tickets SET status='waiting_staff',updated_at=NOW() WHERE id=$1", [req.params.id]);
      await client.query('COMMIT');
      res.status(201).json({ item: result.rows[0] });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(503).json({ error: 'ارسال پیام پشتیبانی ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/customer-groups', async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT id,name,group_type,requires_approval FROM customer_groups
         WHERE is_active=TRUE AND group_type IN ('wholesale','partner') ORDER BY name`
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'گروه‌های همکاری فعلاً در دسترس نیستند.' }); }
  });

  return router;
};
