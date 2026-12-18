const express = require('express');

module.exports = function createGrowthAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const managers = allowRoles('owner', 'manager');
  const supportStaff = allowRoles('owner', 'manager', 'orders', 'support');
  const catalogManagers = allowRoles('owner', 'manager', 'catalog');

  async function audit(req, action, type, id, data) {
    try {
      await pool.query(
        'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)',
        [req.admin.sub, action, type, String(id), JSON.stringify(data || {}), req.ip || null,
          typeof req.get('user-agent') === 'string' ? req.get('user-agent').slice(0, 1000) : null]
      );
    } catch (error) {
      console.error('Growth admin audit write failed:', error.message);
    }
  }

  router.get('/api/admin/customer-groups', requireAdmin, managers, async (_req, res) => {
    try {
      const result = await pool.query('SELECT id,name,group_type,requires_approval,is_active,created_at FROM customer_groups ORDER BY name');
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'گروه‌های مشتریان فعلاً در دسترس نیستند.' }); }
  });

  router.post('/api/admin/customer-groups', requireAdmin, managers, async (req, res) => {
    const b = req.body || {};
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    const type = b.group_type || 'wholesale';
    if (!name || name.length > 120 || !['retail', 'wholesale', 'partner'].includes(type) ||
        (b.requires_approval !== undefined && typeof b.requires_approval !== 'boolean')) {
      return res.status(400).json({ error: 'اطلاعات گروه مشتریان معتبر نیست.' });
    }
    try {
      const result = await pool.query(
        'INSERT INTO customer_groups (name,group_type,requires_approval) VALUES ($1,$2,$3) RETURNING id,name,group_type,requires_approval,is_active',
        [name, type, b.requires_approval !== false]
      );
      await audit(req, 'customer_group.create', 'customer_group', result.rows[0].id, result.rows[0]);
      res.status(201).json({ item: result.rows[0] });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'نام این گروه قبلاً ثبت شده است.' });
      res.status(503).json({ error: 'ثبت گروه مشتریان ناموفق بود.' });
    }
  });

  router.get('/api/admin/wholesale-memberships', requireAdmin, managers, async (req, res) => {
    const status = ['pending', 'approved', 'rejected', 'suspended'].includes(req.query.status) ? req.query.status : null;
    try {
      const result = await pool.query(
        \`SELECT m.id,m.customer_id,c.full_name,c.phone,m.group_id,g.name AS group_name,
                m.status,m.business_name,m.business_registration,m.created_at,m.approved_at
         FROM customer_group_memberships m
         JOIN customers c ON c.id=m.customer_id
         JOIN customer_groups g ON g.id=m.group_id
         WHERE ($1::text IS NULL OR m.status=$1)
         ORDER BY m.created_at DESC LIMIT 200\`,
        [status]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'درخواست‌های همکاری فعلاً در دسترس نیستند.' }); }
  });

  router.patch('/api/admin/wholesale-memberships/:id/review', requireAdmin, managers, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه درخواست معتبر نیست.' });
    const status = req.body && req.body.status;
    if (!['approved', 'rejected', 'suspended'].includes(status)) return res.status(400).json({ error: 'وضعیت بررسی معتبر نیست.' });
    try {
      const result = await pool.query(
        \`UPDATE customer_group_memberships
         SET status=$1,approved_by=$2,approved_at=CASE WHEN $1='approved' THEN NOW() ELSE NULL END,updated_at=NOW()
         WHERE id=$3 RETURNING id,customer_id,group_id,status,approved_at\`,
        [status, req.admin.sub, req.params.id]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'درخواست همکاری پیدا نشد.' });
      await audit(req, 'wholesale_membership.review', 'customer_group_membership', req.params.id, result.rows[0]);
      res.json({ item: result.rows[0] });
    } catch (_error) { res.status(503).json({ error: 'بررسی درخواست همکاری ناموفق بود.' }); }
  });

  router.get('/api/admin/wholesale-price-lists', requireAdmin, catalogManagers, async (_req, res) => {
    try {
      const result = await pool.query(
        \`SELECT l.id,l.name,l.group_id,g.name AS group_name,l.is_active,l.starts_at,l.ends_at,l.created_at,
                COUNT(i.id)::integer AS product_count
         FROM wholesale_price_lists l JOIN customer_groups g ON g.id=l.group_id
         LEFT JOIN wholesale_price_list_items i ON i.price_list_id=l.id
         GROUP BY l.id,g.name ORDER BY l.created_at DESC\`
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'فهرست قیمت عمده فعلاً در دسترس نیست.' }); }
  });

  router.post('/api/admin/wholesale-price-lists', requireAdmin, catalogManagers, async (req, res) => {
    const b = req.body || {};
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 140 || !validPositiveId(b.group_id) ||
        !Array.isArray(b.items) || b.items.length < 1 || b.items.length > 300) {
      return res.status(400).json({ error: 'نام، گروه مشتری و اقلام فهرست قیمت الزامی است.' });
    }
    const seen = new Set();
    for (const item of b.items) {
      if (!item || !validPositiveId(item.product_id) || seen.has(String(item.product_id)) ||
          !Number.isSafeInteger(item.unit_price_toman) || item.unit_price_toman < 0 ||
          !Number.isSafeInteger(item.minimum_quantity) || item.minimum_quantity < 1 || item.minimum_quantity > 1000000 ||
          !Number.isSafeInteger(item.pack_quantity) || item.pack_quantity < 1 || item.pack_quantity > 1000000) {
        return res.status(400).json({ error: 'قیمت یا حداقل تعداد یکی از محصولات معتبر نیست.' });
      }
      seen.add(String(item.product_id));
    }
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const group = await client.query('SELECT id FROM customer_groups WHERE id=$1 AND is_active=TRUE FOR SHARE', [b.group_id]);
      if (!group.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'گروه مشتری فعال پیدا نشد.' }); }
      for (const item of b.items) {
        const product = await client.query('SELECT id FROM products WHERE id=$1 AND is_active=TRUE FOR SHARE', [item.product_id]);
        if (!product.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'یکی از محصولات فعال پیدا نشد.' }); }
      }
      const list = await client.query(
        'INSERT INTO wholesale_price_lists (name,group_id,starts_at,ends_at,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id,name,group_id,is_active',
        [name, b.group_id, b.starts_at || null, b.ends_at || null, req.admin.sub]
      );
      for (const item of b.items) {
        await client.query(
          'INSERT INTO wholesale_price_list_items (price_list_id,product_id,unit_price_toman,minimum_quantity,pack_quantity) VALUES ($1,$2,$3,$4,$5)',
          [list.rows[0].id, item.product_id, item.unit_price_toman, item.minimum_quantity, item.pack_quantity]
        );
      }
      await client.query('COMMIT');
      await audit(req, 'wholesale_price_list.create', 'wholesale_price_list', list.rows[0].id, { ...list.rows[0], item_count: b.items.length });
      res.status(201).json({ item: list.rows[0], item_count: b.items.length });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23503') return res.status(400).json({ error: 'گروه یا محصول انتخاب‌شده معتبر نیست.' });
      res.status(503).json({ error: 'ثبت فهرست قیمت عمده ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/admin/support/tickets', requireAdmin, supportStaff, async (req, res) => {
    const status = ['open', 'waiting_customer', 'waiting_staff', 'resolved', 'closed'].includes(req.query.status) ? req.query.status : null;
    try {
      const result = await pool.query(
        \`SELECT t.id,t.ticket_number,t.customer_id,c.full_name,c.phone,t.order_id,o.order_number,
                t.subject,t.status,t.priority,t.assigned_admin_id,t.created_at,t.updated_at
         FROM support_tickets t JOIN customers c ON c.id=t.customer_id
         LEFT JOIN orders o ON o.id=t.order_id
         WHERE ($1::text IS NULL OR t.status=$1)
         ORDER BY CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END,
                  t.updated_at DESC LIMIT 200\`,
        [status]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'گفتگوهای پشتیبانی فعلاً در دسترس نیستند.' }); }
  });

  router.get('/api/admin/support/tickets/:id/messages', requireAdmin, supportStaff, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه گفتگو معتبر نیست.' });
    try {
      const result = await pool.query(
        \`SELECT id,sender_customer_id,sender_admin_id,message,is_internal_note,created_at
         FROM support_messages WHERE ticket_id=$1 ORDER BY created_at,id LIMIT 500\`,
        [req.params.id]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'پیام‌های گفتگو در دسترس نیستند.' }); }
  });

  router.post('/api/admin/support/tickets/:id/reply', requireAdmin, supportStaff, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه گفتگو معتبر نیست.' });
    const message = req.body && typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const internal = req.body && req.body.is_internal_note === true;
    if (!message || message.length > 10000) return res.status(400).json({ error: 'متن پیام الزامی و حداکثر ۱۰۰۰۰ نویسه است.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const ticket = await client.query('SELECT id FROM support_tickets WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!ticket.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'گفتگو پیدا نشد.' }); }
      const inserted = await client.query(
        'INSERT INTO support_messages (ticket_id,sender_admin_id,message,is_internal_note) VALUES ($1,$2,$3,$4) RETURNING id,ticket_id,message,is_internal_note,created_at',
        [req.params.id, req.admin.sub, message, internal]
      );
      if (!internal) await client.query("UPDATE support_tickets SET status='waiting_customer',updated_at=NOW() WHERE id=$1", [req.params.id]);
      else await client.query('UPDATE support_tickets SET updated_at=NOW() WHERE id=$1', [req.params.id]);
      await client.query('COMMIT');
      await audit(req, 'support.reply', 'support_ticket', req.params.id, { message_id: inserted.rows[0].id, is_internal_note: internal });
      res.status(201).json({ item: inserted.rows[0] });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(503).json({ error: 'ثبت پاسخ پشتیبانی ناموفق بود.' });
    } finally { client.release(); }
  });

  router.patch('/api/admin/support/tickets/:id', requireAdmin, supportStaff, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه گفتگو معتبر نیست.' });
    const b = req.body || {};
    const allowed = ['open', 'waiting_customer', 'waiting_staff', 'resolved', 'closed'];
    if (b.status !== undefined && !allowed.includes(b.status)) return res.status(400).json({ error: 'وضعیت گفتگو معتبر نیست.' });
    if (b.priority !== undefined && !['low', 'normal', 'high', 'urgent'].includes(b.priority)) return res.status(400).json({ error: 'اولویت گفتگو معتبر نیست.' });
    if (b.assigned_admin_id !== undefined && b.assigned_admin_id !== null && !validPositiveId(b.assigned_admin_id)) return res.status(400).json({ error: 'مدیر مسئول معتبر نیست.' });
    const keys = ['status', 'priority', 'assigned_admin_id'].filter(k => Object.prototype.hasOwnProperty.call(b, k));
    if (!keys.length) return res.status(400).json({ error: 'تغییری ارسال نشده است.' });
    try {
      const values = keys.map(k => b[k]);
      const sets = keys.map((k, i) => k + '=$' + (i + 1));
      sets.push('updated_at=NOW()');
      values.push(req.params.id);
      const result = await pool.query(
        'UPDATE support_tickets SET ' + sets.join(',') + ' WHERE id=$' + values.length +
        ' RETURNING id,ticket_number,status,priority,assigned_admin_id,updated_at',
        values
      );
      if (!result.rowCount) return res.status(404).json({ error: 'گفتگو پیدا نشد.' });
      await audit(req, 'support.ticket.update', 'support_ticket', req.params.id, result.rows[0]);
      res.json({ item: result.rows[0] });
    } catch (_error) { res.status(503).json({ error: 'به‌روزرسانی گفتگو ناموفق بود.' }); }
  });

  router.get('/api/admin/notification-templates', requireAdmin, catalogManagers, async (_req, res) => {
    try {
      const result = await pool.query('SELECT id,event_key,channel,subject,body,is_active,updated_at FROM notification_templates ORDER BY event_key,channel');
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'قالب‌های پیام فعلاً در دسترس نیستند.' }); }
  });

  router.post('/api/admin/notification-templates', requireAdmin, catalogManagers, async (req, res) => {
    const b = req.body || {};
    if (typeof b.event_key !== 'string' || !/^[a-z][a-z0-9_.-]{1,99}$/.test(b.event_key) ||
        !['sms', 'email'].includes(b.channel) || typeof b.body !== 'string' || !b.body.trim() || b.body.length > 10000 ||
        (b.subject !== undefined && b.subject !== null && (typeof b.subject !== 'string' || b.subject.length > 200))) {
      return res.status(400).json({ error: 'اطلاعات قالب پیام معتبر نیست.' });
    }
    try {
      const result = await pool.query(
        'INSERT INTO notification_templates (event_key,channel,subject,body) VALUES ($1,$2,$3,$4) RETURNING id,event_key,channel,subject,body,is_active',
        [b.event_key, b.channel, b.subject || null, b.body.trim()]
      );
      await audit(req, 'notification_template.create', 'notification_template', result.rows[0].id, result.rows[0]);
      res.status(201).json({ item: result.rows[0] });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'برای این رویداد و کانال قبلاً قالب ثبت شده است.' });
      res.status(503).json({ error: 'ثبت قالب پیام ناموفق بود.' });
    }
  });

  router.get('/api/currency-rates', async (_req, res) => {
    try {
      const result = await pool.query(
        \`SELECT DISTINCT ON (quote_currency) quote_currency,rate,source,observed_at
         FROM exchange_rate_snapshots WHERE base_currency='IRR'
         ORDER BY quote_currency,observed_at DESC\`
      );
      res.json({ base_currency: 'IRR', accounting_currency: 'TOMAN', rates: result.rows, note: 'نرخ‌ها فقط در صورت ثبت منبع معتبر و زمان مشاهده نمایش داده می‌شوند.' });
    } catch (_error) { res.status(503).json({ error: 'نرخ ارز فعلاً در دسترس نیست.' }); }
  });

  return router;
};
