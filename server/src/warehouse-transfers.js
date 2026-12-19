const express = require('express');

module.exports = function createWarehouseTransfersRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const managers = [requireAdmin, allowRoles('owner', 'manager')];
  const transferUsers = [requireAdmin, allowRoles('owner', 'manager', 'warehouse')];

  function validItems(items) {
    if (!Array.isArray(items) || items.length < 1 || items.length > 100) return 'انتقال باید بین ۱ تا ۱۰۰ ردیف کالا داشته باشد.';
    const seen = new Set();
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return 'ساختار ردیف انتقال معتبر نیست.';
      const hasProduct = item.product_id !== undefined && item.product_id !== null;
      const hasVariant = item.variant_id !== undefined && item.variant_id !== null;
      const id = hasProduct ? Number(item.product_id) : Number(item.variant_id);
      if (hasProduct === hasVariant || !Number.isSafeInteger(id) || id <= 0 ||
          !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.quantity > 1000000) {
        return 'شناسه یا تعداد یکی از ردیف‌های انتقال معتبر نیست.';
      }
      const key = (hasProduct ? 'p:' : 'v:') + id;
      if (seen.has(key)) return 'یک کالا یا تنوع در ردیف‌های انتقال تکرار شده است.';
      seen.add(key);
    }
    return null;
  }

  router.get('/api/admin/warehouse-transfer-items', ...transferUsers, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    if (q.length < 2) return res.json({ items: [] });
    try {
      const products = await pool.query(
        `SELECT p.id AS item_id,'product' AS item_type,p.name,p.technical_code AS sku,p.stock_quantity,
                p.default_location_id
         FROM products p
         WHERE p.is_active=TRUE AND (p.name ILIKE $1 OR COALESCE(p.technical_code,'') ILIKE $1)
           AND NOT EXISTS(SELECT 1 FROM product_variants v WHERE v.product_id=p.id)
         ORDER BY p.name,p.id LIMIT 20`,
        ['%' + q + '%']
      );
      const variants = await pool.query(
        `SELECT v.id AS item_id,'variant' AS item_type,p.name,
                COALESCE(v.sku,p.technical_code) AS sku,v.stock_quantity,v.default_location_id,
                v.option_values
         FROM product_variants v JOIN products p ON p.id=v.product_id
         WHERE v.is_active=TRUE AND p.is_active=TRUE
           AND (p.name ILIKE $1 OR COALESCE(v.sku,'') ILIKE $1 OR COALESCE(p.technical_code,'') ILIKE $1
             OR v.option_values::text ILIKE $1)
         ORDER BY p.name,v.id LIMIT 30`,
        ['%' + q + '%']
      );
      const items = [...products.rows, ...variants.rows].map(row => ({
        ...row,
        label: row.name + (row.option_values ? ' · ' + Object.values(row.option_values).join(' / ') : ''),
      }));
      res.json({ items });
    } catch (_error) { res.status(503).json({ error: 'جست‌وجوی کالا برای انتقال ناموفق بود.' }); }
  });

  router.post('/api/admin/warehouse-transfers', ...transferUsers, async (req, res) => {
    const b = req.body || {};
    const sourceId = Number(b.source_location_id), destinationId = Number(b.destination_location_id);
    const note = typeof b.note === 'string' ? b.note.trim() : '';
    const itemError = validItems(b.items);
    if (!Number.isSafeInteger(sourceId) || sourceId <= 0 || !Number.isSafeInteger(destinationId) ||
        destinationId <= 0 || sourceId === destinationId) return res.status(400).json({ error: 'انبار مبدأ و مقصد باید دو محل معتبر و متفاوت باشند.' });
    if (!note || note.length > 500) return res.status(400).json({ error: 'دلیل انتقال الزامی است و حداکثر ۵۰۰ نویسه دارد.' });
    if (itemError) return res.status(400).json({ error: itemError });
    const client = await pool.connect().catch(() => null);
    if (!client) return res.status(503).json({ error: 'اتصال به پایگاه داده در دسترس نیست.' });
    try {
      await client.query('BEGIN');
      const locations = await client.query(
        'SELECT id FROM warehouse_locations WHERE id=ANY($1::bigint[]) AND is_active=TRUE ORDER BY id FOR SHARE',
        [[sourceId, destinationId]]
      );
      if (locations.rowCount !== 2) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'انبار مبدأ یا مقصد فعال نیست.' });
      }
      const transfer = await client.query(
        `INSERT INTO warehouse_transfers(source_location_id,destination_location_id,note,created_by)
         VALUES($1,$2,$3,$4) RETURNING id,status,created_at`,
        [sourceId, destinationId, note, req.admin.sub]
      );
      for (const item of b.items) {
        if (item.product_id !== undefined && item.product_id !== null) {
          const found = await client.query(
            'SELECT id FROM products WHERE id=$1 AND is_active=TRUE AND NOT EXISTS(SELECT 1 FROM product_variants WHERE product_id=products.id) FOR SHARE',
            [item.product_id]
          );
          if (!found.rowCount) throw Object.assign(new Error('کالای بدون تنوع فعال پیدا نشد.'), { statusCode: 400 });
          await client.query('INSERT INTO warehouse_transfer_items(transfer_id,product_id,quantity) VALUES($1,$2,$3)', [transfer.rows[0].id, item.product_id, item.quantity]);
        } else {
          const found = await client.query('SELECT id FROM product_variants WHERE id=$1 AND is_active=TRUE FOR SHARE', [item.variant_id]);
          if (!found.rowCount) throw Object.assign(new Error('تنوع فعال پیدا نشد.'), { statusCode: 400 });
          await client.query('INSERT INTO warehouse_transfer_items(transfer_id,variant_id,quantity) VALUES($1,$2,$3)', [transfer.rows[0].id, item.variant_id, item.quantity]);
        }
      }
      await client.query('COMMIT');
      res.status(201).json({ item: transfer.rows[0], message: 'درخواست انتقال ثبت شد؛ تا تأیید مدیر هیچ موجودی تغییر نمی‌کند.' });
    } catch (error) {
      await client.query('ROLLBACK');
      res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'ثبت درخواست انتقال ناموفق بود.' });
    } finally { client.release(); }
  });

  router.get('/api/admin/warehouse-transfers', ...transferUsers, async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT t.id,t.status,t.note,t.created_at,t.completed_at,
                src.name AS source_name,src.code AS source_code,dst.name AS destination_name,dst.code AS destination_code,
                creator.full_name AS created_by_name,completer.full_name AS completed_by_name,
                COUNT(i.id)::int AS item_count,COALESCE(SUM(i.quantity),0)::bigint AS total_quantity
         FROM warehouse_transfers t
         JOIN warehouse_locations src ON src.id=t.source_location_id
         JOIN warehouse_locations dst ON dst.id=t.destination_location_id
         LEFT JOIN admins creator ON creator.id=t.created_by
         LEFT JOIN admins completer ON completer.id=t.completed_by
         LEFT JOIN warehouse_transfer_items i ON i.transfer_id=t.id
         WHERE ($1::boolean OR t.created_by=$2)
         GROUP BY t.id,src.name,src.code,dst.name,dst.code,creator.full_name,completer.full_name
         ORDER BY t.created_at DESC LIMIT 100`,
        [['owner','manager'].includes(req.admin.role), req.admin.sub]
      );
      res.json({ items: result.rows });
    } catch (_error) { res.status(503).json({ error: 'دریافت سوابق انتقال ناموفق بود.' }); }
  });

  router.get('/api/admin/warehouse-transfers/:id', ...transferUsers, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه انتقال معتبر نیست.' });
    try {
      const header = await pool.query(
        `SELECT t.*,src.name AS source_name,src.code AS source_code,dst.name AS destination_name,dst.code AS destination_code,
                creator.full_name AS created_by_name,completer.full_name AS completed_by_name
         FROM warehouse_transfers t JOIN warehouse_locations src ON src.id=t.source_location_id
         JOIN warehouse_locations dst ON dst.id=t.destination_location_id
         LEFT JOIN admins creator ON creator.id=t.created_by LEFT JOIN admins completer ON completer.id=t.completed_by
         WHERE t.id=$1 AND ($2::boolean OR t.created_by=$3)`,
        [req.params.id, ['owner','manager'].includes(req.admin.role), req.admin.sub]
      );
      if (!header.rowCount) return res.status(404).json({ error: 'انتقال پیدا نشد.' });
      const items = await pool.query(
        `SELECT i.id,i.product_id,i.variant_id,i.quantity,p.name,p.technical_code,
                v.sku AS variant_sku,v.option_values
         FROM warehouse_transfer_items i
         LEFT JOIN products p ON p.id=COALESCE(i.product_id,(SELECT product_id FROM product_variants WHERE id=i.variant_id))
         LEFT JOIN product_variants v ON v.id=i.variant_id
         WHERE i.transfer_id=$1 ORDER BY i.id`,
        [req.params.id]
      );
      res.json({ item: header.rows[0], items: items.rows });
    } catch (_error) { res.status(503).json({ error: 'دریافت جزئیات انتقال ناموفق بود.' }); }
  });

  router.post('/api/admin/warehouse-transfers/:id/complete', ...managers, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه انتقال معتبر نیست.' });
    const client = await pool.connect().catch(() => null);
    if (!client) return res.status(503).json({ error: 'اتصال به پایگاه داده در دسترس نیست.' });
    try {
      await client.query('BEGIN');
      const transfer = await client.query('SELECT * FROM warehouse_transfers WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!transfer.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'انتقال پیدا نشد.' }); }
      const t = transfer.rows[0];
      const activeLocations = await client.query('SELECT id FROM warehouse_locations WHERE id=ANY($1::bigint[]) AND is_active=TRUE', [[t.source_location_id,t.destination_location_id]]);
      if (activeLocations.rowCount !== 2) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'انبار مبدأ یا مقصد غیرفعال شده است؛ انتقال انجام نشد.' }); }
      if (t.status !== 'draft') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'این انتقال قبلاً تعیین تکلیف شده است.' }); }
      const lines = await client.query('SELECT * FROM warehouse_transfer_items WHERE transfer_id=$1 ORDER BY product_id NULLS LAST,variant_id NULLS LAST FOR UPDATE', [req.params.id]);
      if (!lines.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'انتقال هیچ کالایی ندارد.' }); }
      const before = [];
      for (const line of lines.rows) {
        const isProduct = line.product_id !== null;
        const itemId = isProduct ? line.product_id : line.variant_id;
        const item = isProduct
          ? await client.query('SELECT id,stock_quantity,default_location_id FROM products WHERE id=$1 AND is_active=TRUE FOR UPDATE', [itemId])
          : await client.query('SELECT id,stock_quantity,default_location_id FROM product_variants WHERE id=$1 AND is_active=TRUE FOR UPDATE', [itemId]);
        if (!item.rowCount) throw Object.assign(new Error('یکی از کالاها یا تنوع‌ها دیگر فعال نیست.'), { statusCode: 409 });
        const current = item.rows[0];
        const balanceRows = await client.query(
          `SELECT id,location_id,quantity FROM warehouse_location_stock
           WHERE ${isProduct ? 'product_id' : 'variant_id'}=$1 ORDER BY location_id FOR UPDATE`,
          [itemId]
        );
        let balances = balanceRows.rows;
        if (!balances.length) {
          if (String(current.default_location_id || '') !== String(t.source_location_id)) {
            throw Object.assign(new Error('برای این کالا هنوز موجودی مکانی ثبت نشده و محل پیش‌فرض آن با مبدأ انتقال یکسان نیست. ابتدا محل نگهداری کالا را درست تنظیم کن.'), { statusCode: 409 });
          }
          const seeded = await client.query(
            `INSERT INTO warehouse_location_stock(location_id,${isProduct ? 'product_id' : 'variant_id'},quantity)
             VALUES($1,$2,$3) RETURNING id,location_id,quantity`,
            [t.source_location_id, itemId, current.stock_quantity]
          );
          balances = seeded.rows;
        }
        const balanceTotal = balances.reduce((sum, row) => sum + Number(row.quantity), 0);
        if (balanceTotal !== Number(current.stock_quantity)) {
          throw Object.assign(new Error('جمع موجودی محل‌ها با موجودی کل کالا برابر نیست. برای جلوگیری از مغایرت، انتقال متوقف شد و ابتدا باید موجودی مکانی تطبیق داده شود.'), { statusCode: 409 });
        }
        const source = balances.find(row => String(row.location_id) === String(t.source_location_id));
        const sourceQty = source ? Number(source.quantity) : 0;
        if (sourceQty < Number(line.quantity)) {
          throw Object.assign(new Error('موجودی مبدأ برای یکی از ردیف‌ها کافی نیست.'), { statusCode: 409 });
        }
        before.push({ item_type: isProduct ? 'product' : 'variant', item_id: Number(itemId), source_quantity: sourceQty, transfer_quantity: Number(line.quantity) });
        if (source) {
          await client.query('UPDATE warehouse_location_stock SET quantity=quantity-$1,updated_at=NOW() WHERE id=$2', [line.quantity, source.id]);
        } else {
          throw Object.assign(new Error('موجودی محل مبدأ پیدا نشد.'), { statusCode: 409 });
        }
        await client.query(
          `INSERT INTO warehouse_location_stock(location_id,${isProduct ? 'product_id' : 'variant_id'},quantity)
           VALUES($1,$2,$3)
           ON CONFLICT (${isProduct ? 'location_id,product_id' : 'location_id,variant_id'}) WHERE ${isProduct ? 'product_id IS NOT NULL' : 'variant_id IS NOT NULL'}
           DO UPDATE SET quantity=warehouse_location_stock.quantity+EXCLUDED.quantity,updated_at=NOW()`,
          [t.destination_location_id, itemId, line.quantity]
        );
        const movementTable = isProduct ? 'stock_movements' : 'variant_stock_movements';
        const itemColumn = isProduct ? 'product_id' : 'variant_id';
        await client.query(
          `INSERT INTO ${movementTable}(${itemColumn},admin_id,movement_type,quantity_change,note,transfer_id)
           VALUES($1,$2,'transfer_out',$3,$4,$5),($1,$2,'transfer_in',$6,$4,$5)`,
          [itemId, req.admin.sub, -Number(line.quantity), 'انتقال داخلی شماره ' + req.params.id + ': ' + t.note, req.params.id, Number(line.quantity)]
        );
      }
      await client.query(
        `UPDATE warehouse_transfers SET status='completed',completed_by=$1,completed_at=NOW() WHERE id=$2`,
        [req.admin.sub, req.params.id]
      );
      await client.query(
        `INSERT INTO admin_audit_logs(admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent)
         VALUES($1,'warehouse.transfer_complete','warehouse_transfer',$2,$3::jsonb,$4::jsonb,$5,$6)`,
        [req.admin.sub,String(req.params.id),JSON.stringify({status:'draft',items:before}),
          JSON.stringify({status:'completed',source_location_id:t.source_location_id,destination_location_id:t.destination_location_id,items:before}),
          req.ip||null,typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
      );
      await client.query('COMMIT');
      res.json({ message: 'انتقال با موفقیت تأیید شد؛ تعداد کل موجودی فروشگاه تغییر نکرد.' });
    } catch (error) {
      await client.query('ROLLBACK');
      res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'تکمیل انتقال ناموفق بود؛ هیچ بخشی از انتقال اعمال نشد.' });
    } finally { client.release(); }
  });

  return router;
};
