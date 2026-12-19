const express = require('express');

module.exports = function createInventoryCountsRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const managers = [requireAdmin, allowRoles('owner', 'manager')];

  function validCount(value) {
    return Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;
  }

  router.post('/api/admin/inventory-counts', ...managers, async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (note.length > 500) return res.status(400).json({ error: 'توضیح حداکثر ۵۰۰ نویسه باشد.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const session = await client.query(
        'INSERT INTO inventory_count_sessions(note,created_by) VALUES($1,$2) RETURNING id,status,note,created_at',
        [note || null, req.admin.sub]
      );
      const id = session.rows[0].id;
      await client.query(
        `INSERT INTO inventory_count_items(session_id,item_type,product_id,system_quantity)
         SELECT $1,'product',p.id,p.stock_quantity FROM products p
         WHERE NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id=p.id)`,
        [id]
      );
      await client.query(
        `INSERT INTO inventory_count_items(session_id,item_type,variant_id,system_quantity)
         SELECT $1,'variant',pv.id,pv.stock_quantity FROM product_variants pv`,
        [id]
      );
      const totals = await client.query(
        'SELECT COUNT(*)::integer AS total FROM inventory_count_items WHERE session_id=$1', [id]
      );
      await client.query('COMMIT');
      res.status(201).json({ item: { ...session.rows[0], item_count: totals.rows[0].total }, message: 'برگه شمارش ایجاد شد؛ موجودی سیستم هنوز تغییر نکرده است.' });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(500).json({ error: 'ایجاد برگه شمارش ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/admin/inventory-counts', ...managers, async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT s.id,s.status,s.note,s.created_at,s.finalized_at,
          a.full_name AS created_by_name, f.full_name AS finalized_by_name,
          COUNT(i.id)::integer AS item_count,
          COUNT(i.id) FILTER (WHERE i.counted_quantity IS NOT NULL)::integer AS counted_count
         FROM inventory_count_sessions s
         LEFT JOIN admins a ON a.id=s.created_by
         LEFT JOIN admins f ON f.id=s.finalized_by
         LEFT JOIN inventory_count_items i ON i.session_id=s.id
         GROUP BY s.id,a.full_name,f.full_name ORDER BY s.created_at DESC,s.id DESC LIMIT 50`
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(500).json({ error: 'دریافت برگه‌های شمارش ناموفق بود.' }); }
  });

  router.get('/api/admin/inventory-counts/:id', ...managers, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه برگه معتبر نیست.' });
    try {
      const session = await pool.query(
        `SELECT s.id,s.status,s.note,s.created_at,s.finalized_at,a.full_name AS created_by_name
         FROM inventory_count_sessions s LEFT JOIN admins a ON a.id=s.created_by WHERE s.id=$1`,
        [req.params.id]
      );
      if (!session.rowCount) return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' });
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
      const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
      const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
      const count = await pool.query(
        `SELECT COUNT(*)::integer AS total FROM inventory_count_items i
         LEFT JOIN products p ON p.id=i.product_id
         LEFT JOIN product_variants v ON v.id=i.variant_id
         LEFT JOIN products vp ON vp.id=v.product_id
         WHERE i.session_id=$1 AND ($2='' OR p.name ILIKE '%'||$2||'%' OR vp.name ILIKE '%'||$2||'%' OR COALESCE(p.sku,v.sku,'') ILIKE '%'||$2||'%')`,
        [req.params.id, search]
      );
      const items = await pool.query(
        `SELECT i.id,i.item_type,i.system_quantity,i.counted_quantity,i.note,i.counted_at,
          CASE WHEN i.item_type='product' THEN p.name ELSE vp.name END AS product_name,
          CASE WHEN i.item_type='product' THEN p.sku ELSE v.sku END AS sku,
          CASE WHEN i.item_type='variant' THEN v.option_values ELSE NULL END AS option_values
         FROM inventory_count_items i
         LEFT JOIN products p ON p.id=i.product_id
         LEFT JOIN product_variants v ON v.id=i.variant_id
         LEFT JOIN products vp ON vp.id=v.product_id
         WHERE i.session_id=$1 AND ($2='' OR p.name ILIKE '%'||$2||'%' OR vp.name ILIKE '%'||$2||'%' OR COALESCE(p.sku,v.sku,'') ILIKE '%'||$2||'%')
         ORDER BY product_name,sku NULLS LAST,i.id LIMIT $3 OFFSET $4`,
        [req.params.id, search, limit, offset]
      );
      res.json({ item: session.rows[0], items: items.rows, total: count.rows[0].total, limit, offset });
    } catch (_error) { res.status(500).json({ error: 'دریافت جزئیات شمارش ناموفق بود.' }); }
  });

  router.patch('/api/admin/inventory-counts/:id/items/:itemId', ...managers, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.itemId)) return res.status(400).json({ error: 'شناسه برگه یا ردیف معتبر نیست.' });
    const counted = req.body?.counted_quantity;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (!validCount(counted)) return res.status(400).json({ error: 'تعداد شمارش‌شده باید عدد صحیح صفر یا بیشتر باشد.' });
    if (note.length > 500) return res.status(400).json({ error: 'دلیل حداکثر ۵۰۰ نویسه باشد.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const session = await client.query('SELECT status FROM inventory_count_sessions WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!session.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' });
      }
      if (session.rows[0].status !== 'draft') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'این برگه نهایی شده و قابل ویرایش نیست.' });
      }
      const updated = await client.query(
        `UPDATE inventory_count_items SET counted_quantity=$1,note=$2,counted_by=$3,counted_at=NOW()
         WHERE id=$4 AND session_id=$5
         RETURNING id,system_quantity,counted_quantity,note,counted_at`,
        [counted, note || null, req.params.itemId, req.params.id]
      );
      if (!updated.rowCount) {
        const exists = await client.query('SELECT status FROM inventory_count_sessions WHERE id=$1', [req.params.id]);
        await client.query('ROLLBACK');
        if (!exists.rowCount) return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' });
        return res.status(409).json({ error: 'برگه بسته شده یا ردیف شمارش وجود ندارد.' });
      }
      await client.query('COMMIT');
      res.json({ item: updated.rows[0], message: 'شمارش ردیف ذخیره شد؛ موجودی اصلی هنوز تغییر نکرده است.' });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(500).json({ error: 'ذخیره شمارش ناموفق بود.' });
    } finally { client.release(); }
  });

  router.post('/api/admin/inventory-counts/:id/finalize', ...managers, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه برگه معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const session = await client.query('SELECT id,status FROM inventory_count_sessions WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!session.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' }); }
      if (session.rows[0].status !== 'draft') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'این برگه قبلاً نهایی شده است.' }); }
      const lines = await client.query(
        'SELECT * FROM inventory_count_items WHERE session_id=$1 ORDER BY item_type,COALESCE(product_id,variant_id),id FOR UPDATE',
        [req.params.id]
      );
      if (!lines.rowCount || lines.rows.some(row => row.counted_quantity === null)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'ابتدا باید تعداد تمام ردیف‌ها ثبت شود.' });
      }
      const discrepancies = lines.rows.filter(row => row.counted_quantity !== row.system_quantity);
      if (discrepancies.some(row => !row.note || !row.note.trim())) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'برای تمام اختلاف‌ها باید دلیل ثبت شود.' });
      }
      for (const row of lines.rows) {
        const table = row.item_type === 'product' ? 'products' : 'product_variants';
        const id = row.item_type === 'product' ? row.product_id : row.variant_id;
        const current = await client.query(`SELECT stock_quantity FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
        if (!current.rowCount || current.rows[0].stock_quantity !== row.system_quantity) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'موجودی یکی از کالاها بعد از شروع شمارش تغییر کرده است؛ برگه را تازه‌سازی و دوباره شمارش کنید.' });
        }
      }
      for (const row of discrepancies) {
        const delta = row.counted_quantity - row.system_quantity;
        if (row.item_type === 'product') {
          await client.query('UPDATE products SET stock_quantity=$1,updated_at=NOW() WHERE id=$2', [row.counted_quantity, row.product_id]);
          await client.query(
            'INSERT INTO stock_movements(product_id,admin_id,movement_type,quantity_change,note) VALUES($1,$2,\'adjustment\',$3,$4)',
            [row.product_id, req.admin.sub, delta, 'شمارش فیزیکی برگه ' + req.params.id + ': ' + row.note]
          );
        } else {
          await client.query('UPDATE product_variants SET stock_quantity=$1,updated_at=NOW() WHERE id=$2', [row.counted_quantity, row.variant_id]);
          await client.query(
            'INSERT INTO variant_stock_movements(variant_id,admin_id,movement_type,quantity_change,note) VALUES($1,$2,\'adjustment\',$3,$4)',
            [row.variant_id, req.admin.sub, delta, 'شمارش فیزیکی برگه ' + req.params.id + ': ' + row.note]
          );
        }
      }
      await client.query(
        `UPDATE inventory_count_sessions SET status='finalized',finalized_by=$1,finalized_at=NOW() WHERE id=$2`,
        [req.admin.sub, req.params.id]
      );
      await client.query(
        `INSERT INTO admin_audit_logs(admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent)
         VALUES($1,'inventory.count_finalize','inventory_count', $2, $3::jsonb, $4::jsonb, $5, $6)`,
        [req.admin.sub, String(req.params.id),
          JSON.stringify({ status: 'draft' }),
          JSON.stringify({ status: 'finalized', total_items: lines.rowCount, discrepancy_count: discrepancies.length }),
          req.ip || null, typeof req.get('user-agent') === 'string' ? req.get('user-agent').slice(0,1000) : null]
      );
      await client.query('COMMIT');
      res.json({ ok: true, total_items: lines.rowCount, discrepancy_count: discrepancies.length, adjusted_count: discrepancies.length, message: 'شمارش نهایی شد و اختلاف‌ها به‌صورت گردش اصلاح موجودی ثبت شدند.' });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(500).json({ error: 'نهایی‌سازی شمارش ناموفق بود؛ هیچ بخشی از تغییرات ثبت نشد.' });
    } finally { client.release(); }
  });

  return router;
};
