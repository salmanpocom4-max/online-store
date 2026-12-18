const express = require('express');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

module.exports = function createCustomerCommerceRouter({ pool }) {
  const router = express.Router();
  const otpPepper = process.env.CUSTOMER_OTP_PEPPER || process.env.JWT_SECRET || '';

  function normalizePhone(value) {
    if (typeof value !== 'string') return '';
    let phone = value.replace(/[\\s()-]/g, '');
    if (phone.startsWith('0098')) phone = '+98' + phone.slice(4);
    if (phone.startsWith('98') && !phone.startsWith('+')) phone = '+' + phone;
    if (phone.startsWith('09')) phone = '+98' + phone.slice(1);
    return /^\\+989\\d{9}$/.test(phone) ? phone : '';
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
    if (!payload || !/^[1-9]\\d*$/.test(String(payload.sub))) return res.status(401).json({ error: 'نشست مشتری معتبر نیست.' });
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
    if (!phone || !/^\\d{6}$/.test(code)) return res.status(400).json({ error: 'شماره موبایل یا کد شش‌رقمی معتبر نیست.' });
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

  router.post('/api/customer/orders', requireCustomer, async (req, res) => {
    const b = req.body || {};
    const addressId = String(b.address_id || '');
    const key = typeof req.get('idempotency-key') === 'string' ? req.get('idempotency-key').trim() : '';
    const method = b.payment_method;
    if (!/^[1-9]\\d*$/.test(addressId) || !/^[A-Za-z0-9._:-]{12,100}$/.test(key) ||
        !['card_transfer','cash_on_delivery'].includes(method) ||
        !Array.isArray(b.items) || b.items.length < 1 || b.items.length > 30) {
      return res.status(400).json({ error: 'نشانی، روش پرداخت، کلید یکتای درخواست یا اقلام سفارش معتبر نیست.' });
    }
    const seen = new Set();
    for (const item of b.items) {
      if (!item || !/^[1-9]\\d*$/.test(String(item.product_id)) ||
          !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 50 ||
          (item.variant_id !== undefined && item.variant_id !== null && !/^[1-9]\\d*$/.test(String(item.variant_id))) ||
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
        [req.customer.id,key]
      );
      if (previous.rowCount && previous.rows[0].order_id) {
        const existingOrder = await client.query('SELECT id,order_number,status,total_toman FROM orders WHERE id=$1', [previous.rows[0].order_id]);
        await client.query('COMMIT');
        return res.status(200).json({ order: existingOrder.rows[0], reused: true });
      }
      if (!previous.rowCount) {
        await client.query('INSERT INTO customer_order_requests(customer_id,idempotency_key) VALUES($1,$2)', [req.customer.id,key]);
      }
      const address = await client.query('SELECT id FROM customer_addresses WHERE id=$1 AND customer_id=$2', [addressId,req.customer.id]);
      if (!address.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'نشانی انتخاب‌شده متعلق به این حساب نیست.' });
      }
      const lines = [];
      let subtotal = 0;
      for (const item of [...b.items].sort((a,c) => Number(a.product_id)-Number(c.product_id))) {
        const product = await client.query(
          'SELECT id,name,sku,price_toman,stock_quantity,is_active FROM products WHERE id=$1 FOR UPDATE',
          [item.product_id]
        );
        if (!product.rowCount || !product.rows[0].is_active) throw Object.assign(new Error('محصول فعال پیدا نشد.'),{status:409});
        let variant = null;
        if (item.variant_id) {
          const vr = await client.query(
            'SELECT id,sku,option_values,price_toman,stock_quantity,is_active FROM product_variants WHERE id=$1 AND product_id=$2 FOR UPDATE',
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
        lines.push({product:product.rows[0],variant,quantity:item.quantity,unitPrice,lineTotal,optionLabel});
        subtotal += lineTotal;
      }
      const orderNumber = 'YS-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const order = await client.query(
        `INSERT INTO orders(order_number,customer_id,address_id,status,payment_method,payment_status,subtotal_toman,shipping_fee_toman,discount_toman,total_toman,customer_note)
         VALUES($1,$2,$3,'pending_review',$4,'unpaid',$5,0,0,$5,$6)
         RETURNING id,order_number,status,payment_method,payment_status,subtotal_toman,shipping_fee_toman,total_toman,created_at`,
        [orderNumber,req.customer.id,addressId,method,subtotal,typeof b.customer_note==='string'?b.customer_note.slice(0,1000):null]
      );
      for (const line of lines) {
        const item = await client.query(
          `INSERT INTO order_items(order_id,product_id,product_name_snapshot,sku_snapshot,unit_price_toman,quantity,line_total_toman,variant_id,variant_label_snapshot,variant_sku_snapshot)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [order.rows[0].id,line.product.id,line.product.name,line.variant ? line.variant.sku : line.product.sku,line.unitPrice,line.quantity,line.lineTotal,line.variant ? line.variant.id : null,line.optionLabel,line.variant ? line.variant.sku : null]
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
      await client.query('UPDATE customer_order_requests SET order_id=$1 WHERE customer_id=$2 AND idempotency_key=$3',[order.rows[0].id,req.customer.id,key]);
      await client.query('COMMIT');
      res.status(201).json({ order: order.rows[0], message: 'سفارش ثبت شد و برای بررسی فروشگاه ارسال گردید.' });
    } catch (error) {
      await client.query('ROLLBACK');
      res.status(error.status || 500).json({ error: error.status ? error.message : 'ثبت سفارش ناموفق بود؛ موجودی و سفارش تغییری نکردند.' });
    } finally { client.release(); }
  });

  router.post('/api/customer/support/tickets', requireCustomer, async (req, res) => {
    const b = req.body || {};
    const subject = typeof b.subject === 'string' ? b.subject.trim() : '';
    const message = typeof b.message === 'string' ? b.message.trim() : '';
    if (!subject || subject.length > 200 || !message || message.length > 5000) return res.status(400).json({ error: 'موضوع یا متن پیام معتبر نیست.' });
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
        [req.customer.id,b.order_id || null,subject,message]
      );
      res.status(201).json({ ticket_id: result.rows[0].ticket_id, message: 'درخواست پشتیبانی ثبت شد.' });
    } catch (_error) { res.status(503).json({ error: 'ثبت درخواست پشتیبانی ناموفق بود.' }); }
  });

  return router;
};
