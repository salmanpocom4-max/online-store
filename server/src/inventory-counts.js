const express = require('express');
const multer = require('multer');
const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

module.exports = function createInventoryCountsRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const managers = [requireAdmin, allowRoles('owner', 'manager')];
  const countReaders = [requireAdmin, (req, res, next) => {
    if (!['owner', 'manager', 'warehouse'].includes(req.admin?.role)) return res.status(403).json({ error: 'شما اجازه مشاهده شمارش انبار را ندارید.' });
    return next();
  }];
  async function canAccessCount(req, res, session) {
    if (['owner', 'manager'].includes(req.admin.role)) return true;
    if (req.admin.role === 'warehouse' && String(session.assigned_to || '') === String(req.admin.sub)) return true;
    res.status(403).json({ error: 'این برگه شمارش به حساب شما اختصاص داده نشده است.' });
    return false;
  }

  function validCount(value) {
    return Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;
  }

  router.post('/api/admin/inventory-counts', ...managers, async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const locationLabel = typeof req.body?.location_label === 'string' ? req.body.location_label.trim() : '';
    const categoryId = req.body?.category_id === null || req.body?.category_id === '' || req.body?.category_id === undefined ? null : Number(req.body.category_id);
    const assignedTo = req.body?.assigned_to === null || req.body?.assigned_to === '' || req.body?.assigned_to === undefined ? null : Number(req.body.assigned_to);
    const brandId = req.body?.brand_id === null || req.body?.brand_id === '' || req.body?.brand_id === undefined ? null : Number(req.body.brand_id);
    const locationId = req.body?.location_id === null || req.body?.location_id === '' || req.body?.location_id === undefined ? null : Number(req.body.location_id);
    if (note.length > 500 || locationLabel.length > 120) return res.status(400).json({ error: 'توضیح حداکثر ۵۰۰ و محل انبار حداکثر ۱۲۰ نویسه باشد.' });
    if (categoryId !== null && (!Number.isSafeInteger(categoryId) || categoryId <= 0)) return res.status(400).json({ error: 'دسته‌بندی معتبر نیست.' });
    if (assignedTo !== null && (!Number.isSafeInteger(assignedTo) || assignedTo <= 0)) return res.status(400).json({ error: 'کارمند انتخاب‌شده معتبر نیست.' });
    if (brandId !== null && (!Number.isSafeInteger(brandId) || brandId <= 0)) return res.status(400).json({ error: 'برند معتبر نیست.' });
    if (locationId !== null && (!Number.isSafeInteger(locationId) || locationId <= 0)) return res.status(400).json({ error: 'محل انبار معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('inventory_count_plan'),hashtext(COALESCE($1::text,'all') || ':' || COALESCE($2::text,'all') || ':' || COALESCE($3::text,'all') || ':' || COALESCE($4,'')))",
        [categoryId, brandId, locationId, locationLabel || null]
      );
      const overlapping = await client.query(
        'SELECT id FROM inventory_count_sessions WHERE status=\'draft\' AND scope_category_id IS NOT DISTINCT FROM $1::bigint AND scope_brand_id IS NOT DISTINCT FROM $2::bigint AND location_id IS NOT DISTINCT FROM $3::bigint AND location_label IS NOT DISTINCT FROM $4 LIMIT 1',
        [categoryId, brandId, locationId, locationLabel || null]
      );
      if (overlapping.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'برای این محدوده دسته‌بندی، برند و محل، یک برنامه شمارش باز وجود دارد؛ همان برنامه را ادامه بده تا شمارش تکراری ایجاد نشود.' });
      }
      if (categoryId !== null) {
        const category = await client.query('SELECT id FROM categories WHERE id=$1 AND is_active=TRUE', [categoryId]);
        if (!category.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'دسته‌بندی فعال پیدا نشد.' }); }
      }
      if (brandId !== null) {
        const brand = await client.query('SELECT id FROM brands WHERE id=$1 AND is_active=TRUE', [brandId]);
        if (!brand.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'برند فعال پیدا نشد.' }); }
      }
      if (locationId !== null) {
        const location = await client.query('SELECT id FROM warehouse_locations WHERE id=$1 AND is_active=TRUE', [locationId]);
        if (!location.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'محل فعال انبار پیدا نشد.' }); }
      }
      if (assignedTo !== null) {
        const staff = await client.query("SELECT id FROM admins WHERE id=$1 AND is_active=TRUE AND role='warehouse'", [assignedTo]);
        if (!staff.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'فقط کارمند فعال با نقش انبار قابل تخصیص است.' }); }
      }
      const session = await client.query(
        'INSERT INTO inventory_count_sessions(note,created_by,scope_category_id,scope_brand_id,location_id,assigned_to,location_label) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,status,note,created_at,scope_category_id,scope_brand_id,location_id,assigned_to,location_label',
        [note || null, req.admin.sub, categoryId, brandId, locationId, assignedTo, locationLabel || null]
      );
      const id = session.rows[0].id;
      await client.query(
        `WITH RECURSIVE location_scope(id) AS (
           SELECT id FROM warehouse_locations WHERE id=$4::bigint
           UNION ALL SELECT child.id FROM warehouse_locations child JOIN location_scope parent ON child.parent_id=parent.id
         )
         INSERT INTO inventory_count_items(session_id,item_type,product_id,system_quantity)
         SELECT $1,'product',p.id,
           CASE WHEN $4::bigint IS NULL THEN p.stock_quantity
             ELSE COALESCE((SELECT SUM(wls.quantity)::integer FROM warehouse_location_stock wls WHERE wls.product_id=p.id AND wls.location_id IN (SELECT id FROM location_scope)),
               CASE WHEN NOT EXISTS(SELECT 1 FROM warehouse_location_stock any_balance WHERE any_balance.product_id=p.id)
                 AND p.default_location_id IN (SELECT id FROM location_scope) THEN p.stock_quantity ELSE 0 END)
           END
         FROM products p
         WHERE ($2::bigint IS NULL OR p.category_id=$2) AND ($3::bigint IS NULL OR p.brand_id=$3)
           AND ($4::bigint IS NULL OR EXISTS(SELECT 1 FROM warehouse_location_stock wls WHERE wls.product_id=p.id AND wls.location_id IN (SELECT id FROM location_scope))
             OR (NOT EXISTS(SELECT 1 FROM warehouse_location_stock any_balance WHERE any_balance.product_id=p.id) AND p.default_location_id IN (SELECT id FROM location_scope)))
           AND NOT EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id=p.id)`,
        [id, categoryId, brandId, locationId]
      );
      await client.query(
        `WITH RECURSIVE location_scope(id) AS (
           SELECT id FROM warehouse_locations WHERE id=$4::bigint
           UNION ALL SELECT child.id FROM warehouse_locations child JOIN location_scope parent ON child.parent_id=parent.id
         )
         INSERT INTO inventory_count_items(session_id,item_type,variant_id,system_quantity)
         SELECT $1,'variant',pv.id,
           CASE WHEN $4::bigint IS NULL THEN pv.stock_quantity
             ELSE COALESCE((SELECT SUM(wls.quantity)::integer FROM warehouse_location_stock wls WHERE wls.variant_id=pv.id AND wls.location_id IN (SELECT id FROM location_scope)),
               CASE WHEN NOT EXISTS(SELECT 1 FROM warehouse_location_stock any_balance WHERE any_balance.variant_id=pv.id)
                 AND pv.default_location_id IN (SELECT id FROM location_scope) THEN pv.stock_quantity ELSE 0 END)
           END
         FROM product_variants pv JOIN products p ON p.id=pv.product_id
         WHERE ($2::bigint IS NULL OR p.category_id=$2) AND ($3::bigint IS NULL OR p.brand_id=$3)
           AND ($4::bigint IS NULL OR EXISTS(SELECT 1 FROM warehouse_location_stock wls WHERE wls.variant_id=pv.id AND wls.location_id IN (SELECT id FROM location_scope))
             OR (NOT EXISTS(SELECT 1 FROM warehouse_location_stock any_balance WHERE any_balance.variant_id=pv.id) AND pv.default_location_id IN (SELECT id FROM location_scope)))`,
        [id, categoryId, brandId, locationId]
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

  router.get('/api/admin/inventory-counts/assignable-staff', ...managers, async (_req, res) => {
    try {
      const result = await pool.query("SELECT id,full_name FROM admins WHERE is_active=TRUE AND role='warehouse' ORDER BY full_name,id");
      res.json({ items: result.rows });
    } catch (_error) { res.status(500).json({ error: 'دریافت فهرست کارکنان انبار ناموفق بود.' }); }
  });

  router.get('/api/admin/inventory-counts/assignable-brands', ...managers, async (_req, res) => {
    try {
      const result = await pool.query('SELECT id,name FROM brands WHERE is_active=TRUE ORDER BY name,id');
      res.json({ items: result.rows });
    } catch (_error) { res.status(500).json({ error: 'دریافت فهرست برندها ناموفق بود.' }); }
  });

  router.get('/api/admin/inventory-counts', ...countReaders, async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT s.id,s.status,s.note,s.location_label,s.scope_category_id,c.name AS category_name,s.scope_brand_id,b.name AS brand_name,s.location_id,wl.name AS warehouse_location_name,wl.code AS warehouse_location_code,
          s.assigned_to,assigned.full_name AS assigned_to_name,s.created_at,s.finalized_at,
          a.full_name AS created_by_name, f.full_name AS finalized_by_name,
          COUNT(i.id)::integer AS item_count,
          COUNT(i.id) FILTER (WHERE i.counted_quantity IS NOT NULL)::integer AS counted_count
         FROM inventory_count_sessions s
         LEFT JOIN categories c ON c.id=s.scope_category_id
         LEFT JOIN brands b ON b.id=s.scope_brand_id
         LEFT JOIN warehouse_locations wl ON wl.id=s.location_id
         LEFT JOIN admins assigned ON assigned.id=s.assigned_to
         LEFT JOIN admins a ON a.id=s.created_by
         LEFT JOIN admins f ON f.id=s.finalized_by
         LEFT JOIN inventory_count_items i ON i.session_id=s.id
         WHERE ($1 IN ('owner','manager') OR s.assigned_to=$2::bigint)
         GROUP BY s.id,c.name,b.name,wl.name,wl.code,assigned.full_name,a.full_name,f.full_name
         ORDER BY s.created_at DESC,s.id DESC LIMIT 50`,
        [req.admin.role, req.admin.sub]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(500).json({ error: 'دریافت برگه‌های شمارش ناموفق بود.' }); }
  });

  router.get('/api/admin/inventory-counts/:id', ...countReaders, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه برگه معتبر نیست.' });
    try {
      const session = await pool.query(
        `SELECT s.id,s.status,s.note,s.location_label,s.scope_category_id,c.name AS category_name,s.scope_brand_id,b.name AS brand_name,s.location_id,wl.name AS warehouse_location_name,wl.code AS warehouse_location_code,s.assigned_to,assigned.full_name AS assigned_to_name,s.created_at,s.finalized_at,a.full_name AS created_by_name
         FROM inventory_count_sessions s LEFT JOIN categories c ON c.id=s.scope_category_id LEFT JOIN brands b ON b.id=s.scope_brand_id LEFT JOIN warehouse_locations wl ON wl.id=s.location_id LEFT JOIN admins assigned ON assigned.id=s.assigned_to LEFT JOIN admins a ON a.id=s.created_by WHERE s.id=$1`,
        [req.params.id]
      );
      if (!session.rowCount) return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' });
      if (!await canAccessCount(req, res, session.rows[0])) return;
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

  router.patch('/api/admin/inventory-counts/:id/items/:itemId', ...countReaders, async (req, res) => {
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
      const session = await client.query('SELECT status,assigned_to FROM inventory_count_sessions WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!session.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' });
      }
      if (!await canAccessCount(req, res, session.rows[0])) { await client.query('ROLLBACK'); return; }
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

  function csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    text = text.replace(/[\r\n]+/g, ' ');
    if (/^[=+@ \t\r-]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function parseCsvLine(line) {
    const values = [];
    let value = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if (char === '"' && quoted && line[i + 1] === '"') { value += '"'; i += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { values.push(value); value = ''; }
      else value += char;
    }
    if (quoted) throw new Error('ساختار CSV معتبر نیست؛ کوتیشن بسته نشده است.');
    values.push(value);
    return values;
  }

  router.get('/api/admin/inventory-counts/:id/export.csv', ...countReaders, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه برگه معتبر نیست.' });
    try {
      const session = await pool.query('SELECT id,status,assigned_to FROM inventory_count_sessions WHERE id=$1', [req.params.id]);
      if (!session.rowCount) return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' });
      if (!await canAccessCount(req, res, session.rows[0])) return;
      const result = await pool.query(
        `SELECT i.id AS item_id,i.item_type,
          CASE WHEN i.item_type='product' THEN p.name ELSE vp.name END AS product_name,
          CASE WHEN i.item_type='product' THEN p.sku ELSE v.sku END AS sku,
          CASE WHEN i.item_type='variant' THEN v.option_values ELSE NULL END AS options,
          i.system_quantity,i.counted_quantity,i.note
         FROM inventory_count_items i
         LEFT JOIN products p ON p.id=i.product_id
         LEFT JOIN product_variants v ON v.id=i.variant_id
         LEFT JOIN products vp ON vp.id=v.product_id
         WHERE i.session_id=$1 ORDER BY product_name,sku NULLS LAST,i.id`,
        [req.params.id]
      );
      const rows = [['item_id','item_type','product_name','sku','options','system_quantity','counted_quantity','note']];
      for (const row of result.rows) rows.push([
        row.item_id,row.item_type,row.product_name,row.sku,
        row.options ? JSON.stringify(row.options) : '',
        row.system_quantity,row.counted_quantity,row.note
      ]);
      const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="inventory-count-' + req.params.id + '.csv"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(csv);
    } catch (_error) { res.status(500).json({ error: 'خروجی شمارش ناموفق بود.' }); }
  });

  router.post('/api/admin/inventory-counts/:id/import.csv', ...countReaders, csvUpload.single('file'), async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه برگه معتبر نیست.' });
    if (!req.file || !req.file.buffer) return res.status(400).json({ error: 'فایل CSV را انتخاب کنید.' });
    let source = req.file.buffer.toString('utf8').replace(/^\uFEFF/, '');
    if (source.includes('\u0000')) return res.status(400).json({ error: 'فایل CSV معتبر نیست.' });
    const lines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(line => line.trim() !== '');
    if (lines.length < 2 || lines.length > 10001) return res.status(400).json({ error: 'فایل باید بین ۱ تا ۱۰٬۰۰۰ ردیف داده داشته باشد.' });
    let parsed;
    try { parsed = lines.map(parseCsvLine); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    const headers = parsed[0].map(value => value.trim().toLowerCase());
    const idIndex = headers.indexOf('item_id');
    const qtyIndex = headers.indexOf('counted_quantity');
    const noteIndex = headers.indexOf('note');
    if (idIndex < 0 || qtyIndex < 0 || noteIndex < 0) return res.status(400).json({ error: 'ستون‌های item_id، counted_quantity و note باید در فایل وجود داشته باشند.' });
    const updates = [];
    const seen = new Set();
    for (const row of parsed.slice(1)) {
      if (row.length <= Math.max(idIndex, qtyIndex, noteIndex)) return res.status(400).json({ error: 'تعداد ستون‌های یکی از ردیف‌ها ناقص است.' });
      const rawId = row[idIndex].trim();
      const rawQty = row[qtyIndex].trim();
      const note = row[noteIndex].trim();
      if (!rawId || !rawQty) continue;
      if (!/^\d+$/.test(rawId) || !/^\d+$/.test(rawQty) || Number(rawQty) > 2147483647) return res.status(400).json({ error: 'شناسه و تعداد باید عدد صحیح معتبر باشند.' });
      const itemId = Number(rawId);
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || seen.has(itemId)) return res.status(400).json({ error: 'شناسه ردیف نامعتبر یا تکراری است.' });
      if (note.length > 500) return res.status(400).json({ error: 'دلیل هر ردیف حداکثر ۵۰۰ نویسه باشد.' });
      seen.add(itemId);
      updates.push({ itemId, counted: Number(rawQty), note });
    }
    if (!updates.length) return res.status(400).json({ error: 'هیچ تعداد شمارش‌شده‌ای برای واردکردن پیدا نشد.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const session = await client.query('SELECT status,assigned_to FROM inventory_count_sessions WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!session.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'برگه شمارش پیدا نشد.' }); }
      if (!await canAccessCount(req, res, session.rows[0])) { await client.query('ROLLBACK'); return; }
      if (session.rows[0].status !== 'draft') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'برگه نهایی‌شده قابل ورود اطلاعات نیست.' }); }
      for (const update of updates) {
        const result = await client.query(
          `UPDATE inventory_count_items SET counted_quantity=$1,note=$2,counted_by=$3,counted_at=NOW()
           WHERE id=$4 AND session_id=$5 RETURNING id`,
          [update.counted, update.note || null, req.admin.sub, update.itemId, req.params.id]
        );
        if (!result.rowCount) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'ردیف شماره ' + update.itemId + ' متعلق به این برگه نیست؛ هیچ ردیفی وارد نشد.' });
        }
      }
      await client.query('COMMIT');
      res.json({ ok: true, imported_count: updates.length, message: 'اطلاعات فایل با موفقیت وارد شد؛ موجودی اصلی هنوز تغییر نکرده است.' });
    } catch (_error) {
      await client.query('ROLLBACK');
      res.status(500).json({ error: 'ورود فایل ناموفق بود؛ هیچ تغییر ناقصی ثبت نشد.' });
    } finally { client.release(); }
  });

  router.post('/api/admin/inventory-counts/:id/finalize', ...managers, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه برگه معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'پایگاه داده در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const session = await client.query('SELECT id,status,location_id FROM inventory_count_sessions WHERE id=$1 FOR UPDATE', [req.params.id]);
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
        const current = await client.query(`SELECT stock_quantity,default_location_id FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
        if (!current.rowCount) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'یکی از کالاها دیگر وجود ندارد؛ برگه را تازه‌سازی کنید.' });
        }
        let currentCountQuantity = Number(current.rows[0].stock_quantity);
        if (session.rows[0].location_id) {
          const scoped = await client.query(
            `WITH RECURSIVE location_scope(id) AS (
               SELECT id FROM warehouse_locations WHERE id=$1
               UNION ALL SELECT child.id FROM warehouse_locations child JOIN location_scope parent ON child.parent_id=parent.id
             )
             SELECT COALESCE(SUM(wls.quantity),0)::integer AS quantity,
                    EXISTS(SELECT 1 FROM warehouse_location_stock any_balance WHERE any_balance.${row.item_type === 'product' ? 'product_id' : 'variant_id'}=$2) AS has_balances,
                    EXISTS(SELECT 1 FROM location_scope WHERE id=$3) AS scope_exists
             FROM warehouse_location_stock wls
             WHERE wls.${row.item_type === 'product' ? 'product_id' : 'variant_id'}=$2
               AND wls.location_id IN (SELECT id FROM location_scope)`,
            [session.rows[0].location_id,id,current.rows[0].default_location_id]
          );
          if (!scoped.rows[0].scope_exists) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'محل شمارش دیگر معتبر نیست.' });
          }
          currentCountQuantity = scoped.rows[0].has_balances
            ? Number(scoped.rows[0].quantity)
            : (scoped.rows[0].scope_exists ? Number(current.rows[0].stock_quantity) : Number(row.system_quantity));
          if (currentCountQuantity !== row.system_quantity) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'موجودی محل بعد از شروع شمارش تغییر کرده است؛ برگه را تازه‌سازی و دوباره شمارش کنید.' });
          }
        } else if (Number(current.rows[0].stock_quantity) !== Number(row.system_quantity)) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'موجودی یکی از کالاها بعد از شروع شمارش تغییر کرده است؛ برگه را تازه‌سازی و دوباره شمارش کنید.' });
        }
      }
      for (const row of discrepancies) {
        const delta = row.counted_quantity - row.system_quantity;
        const isProduct = row.item_type === 'product';
        const itemId = isProduct ? row.product_id : row.variant_id;
        const table = isProduct ? 'products' : 'product_variants';
        if (session.rows[0].location_id) {
          await client.query("SET LOCAL app.skip_location_stock_sync = 'on'");
          const baseline = await client.query(`SELECT stock_quantity,default_location_id FROM ${table} WHERE id=$1 FOR UPDATE`,[itemId]);
          const existingBalance = await client.query(`SELECT id FROM warehouse_location_stock WHERE ${isProduct ? 'product_id' : 'variant_id'}=$1 LIMIT 1 FOR UPDATE`,[itemId]);
          if (!existingBalance.rowCount && baseline.rows[0].default_location_id) {
            await client.query(
              `INSERT INTO warehouse_location_stock(location_id,${isProduct ? 'product_id' : 'variant_id'},quantity) VALUES($1,$2,$3)`,
              [baseline.rows[0].default_location_id,itemId,baseline.rows[0].stock_quantity]
            );
          }
          if (delta < 0) {
            const sources = await client.query(
              `WITH RECURSIVE location_scope(id) AS (
                 SELECT id FROM warehouse_locations WHERE id=$1
                 UNION ALL SELECT child.id FROM warehouse_locations child JOIN location_scope parent ON child.parent_id=parent.id
               )
               SELECT wls.id,wls.quantity FROM warehouse_location_stock wls
               WHERE wls.${isProduct ? 'product_id' : 'variant_id'}=$2
                 AND wls.location_id IN (SELECT id FROM location_scope) AND wls.quantity>0
               ORDER BY wls.quantity DESC,wls.location_id FOR UPDATE`,
              [session.rows[0].location_id,itemId]
            );
            let remaining = -delta;
            for (const source of sources.rows) {
              if (remaining <= 0) break;
              const take = Math.min(remaining, Number(source.quantity));
              await client.query('UPDATE warehouse_location_stock SET quantity=quantity-$1,updated_at=NOW() WHERE id=$2',[take,source.id]);
              remaining -= take;
            }
            if (remaining > 0) throw new Error('موجودی مکانی برای اعمال اختلاف منفی کافی نیست.');
          } else if (delta > 0) {
            await client.query(
              `INSERT INTO warehouse_location_stock(location_id,${isProduct ? 'product_id' : 'variant_id'},quantity)
               VALUES($1,$2,$3)
               ON CONFLICT (${isProduct ? 'location_id,product_id' : 'location_id,variant_id'}) WHERE ${isProduct ? 'product_id IS NOT NULL' : 'variant_id IS NOT NULL'}
               DO UPDATE SET quantity=warehouse_location_stock.quantity+EXCLUDED.quantity,updated_at=NOW()`,
              [session.rows[0].location_id,itemId,delta]
            );
          }
          await client.query(`UPDATE ${table} SET stock_quantity=stock_quantity+$1,updated_at=NOW() WHERE id=$2`,[delta,itemId]);
        } else {
          await client.query(`UPDATE ${table} SET stock_quantity=$1,updated_at=NOW() WHERE id=$2`,[row.counted_quantity,itemId]);
        }
        if (isProduct) {
          await client.query(
            'INSERT INTO stock_movements(product_id,admin_id,movement_type,quantity_change,note) VALUES($1,$2,\'adjustment\',$3,$4)',
            [itemId, req.admin.sub, delta, 'شمارش فیزیکی برگه ' + req.params.id + ': ' + row.note]
          );
        } else {
          await client.query(
            'INSERT INTO variant_stock_movements(variant_id,admin_id,movement_type,quantity_change,note) VALUES($1,$2,\'adjustment\',$3,$4)',
            [itemId, req.admin.sub, delta, 'شمارش فیزیکی برگه ' + req.params.id + ': ' + row.note]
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
