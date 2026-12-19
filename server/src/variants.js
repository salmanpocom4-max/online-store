const express = require('express');

function stableOptionSignature(options) {
  return Object.keys(options).sort((a, b) => a.localeCompare(b, 'en'))
    .map(key => key.trim().toLocaleLowerCase('en') + ':' + String(options[key]).trim().toLocaleLowerCase('en'))
    .join('|');
}

function validateOptions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'گزینه‌های تنوع باید به شکل یک شیء ارسال شوند.';
  const entries = Object.entries(value);
  if (!entries.length || entries.length > 12) return 'هر تنوع باید حداقل یک و حداکثر ۱۲ ویژگی انتخابی داشته باشد.';
  for (const [key, val] of entries) {
    if (typeof key !== 'string' || !key.trim() || key.trim().length > 60 ||
        typeof val !== 'string' || !val.trim() || val.trim().length > 100) {
      return 'نام ویژگی یا مقدار انتخابی معتبر نیست.';
    }
  }
  return null;
}

function createVariantsRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();

  router.get('/api/products/:productId/variants', async (req, res) => {
    if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    try {
      const product = await pool.query('SELECT id, is_active FROM products WHERE id=$1', [req.params.productId]);
      if (!product.rowCount || !product.rows[0].is_active) return res.status(404).json({ error: 'محصول پیدا نشد.' });
      const result = await pool.query(
        `SELECT id, sku, option_values, price_toman, stock_quantity, image_url
         FROM product_variants WHERE product_id=$1 AND is_active=TRUE
         ORDER BY id`,
        [req.params.productId]
      );
      res.json({ items: result.rows });
    } catch (_error) {
      res.status(500).json({ error: 'دریافت تنوع‌های محصول ناموفق بود.' });
    }
  });

  router.get('/api/admin/products/:productId/variants', requireAdmin,
    allowRoles('owner', 'manager', 'catalog', 'warehouse'), async (req, res) => {
      if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
      try {
        const product = await pool.query('SELECT id FROM products WHERE id=$1', [req.params.productId]);
        if (!product.rowCount) return res.status(404).json({ error: 'محصول پیدا نشد.' });
        const result = await pool.query(
          `SELECT id, product_id, sku, option_values, price_toman, stock_quantity, image_url,
                  is_active, default_location_id, created_at, updated_at
           FROM product_variants WHERE product_id=$1 ORDER BY id`,
          [req.params.productId]
        );
        const items = result.rows.map(row => {
          if (req.admin.role !== 'warehouse') return row;
          const { price_toman, ...warehouseSafe } = row;
          return warehouseSafe;
        });
        res.json({ items });
      } catch (_error) {
        res.status(500).json({ error: 'دریافت تنوع‌های محصول ناموفق بود.' });
      }
    });

  router.post('/api/admin/products/:productId/variants', requireAdmin,
    allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
      if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
      const b = req.body || {};
      const optionError = validateOptions(b.option_values);
      if (optionError) return res.status(400).json({ error: optionError });
      if (!Number.isSafeInteger(b.price_toman) || b.price_toman < 0) return res.status(400).json({ error: 'قیمت تنوع باید عدد صحیح و غیرمنفی باشد.' });
      if (!Number.isSafeInteger(b.stock_quantity) || b.stock_quantity < 0 || b.stock_quantity > 2147483647) return res.status(400).json({ error: 'موجودی تنوع معتبر نیست.' });
      if (b.sku !== undefined && b.sku !== null && (typeof b.sku !== 'string' || !b.sku.trim() || b.sku.trim().length > 80)) return res.status(400).json({ error: 'کد کالای تنوع معتبر نیست.' });
      if (b.image_url !== undefined && b.image_url !== null && (typeof b.image_url !== 'string' || b.image_url.length > 2000 || !/^https:\/\//i.test(b.image_url))) return res.status(400).json({ error: 'نشانی تصویر باید HTTPS باشد.' });

      let client;
      try { client = await pool.connect(); }
      catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
      try {
        await client.query('BEGIN');
        const product = await client.query('SELECT id, is_active FROM products WHERE id=$1 FOR UPDATE', [req.params.productId]);
        if (!product.rowCount || !product.rows[0].is_active) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'محصول فعال پیدا نشد.' });
        }
        const signature = stableOptionSignature(b.option_values);
        const inserted = await client.query(
          `INSERT INTO product_variants
             (product_id, sku, option_values, option_signature, price_toman, stock_quantity, image_url)
           VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7)
           RETURNING id, product_id, sku, option_values, price_toman, stock_quantity, image_url, is_active`,
          [req.params.productId, b.sku ? b.sku.trim() : null, JSON.stringify(b.option_values), signature, b.price_toman, b.stock_quantity, b.image_url || null]
        );
        if (b.stock_quantity > 0) {
          const movement = await client.query(
            `INSERT INTO variant_stock_movements (variant_id, admin_id, movement_type, quantity_change, note)
             VALUES ($1,$2,'initial',$3,'موجودی اولیه تنوع هنگام ثبت')
             RETURNING id, note`,
            [inserted.rows[0].id, req.admin.sub, b.stock_quantity]
          );
          await client.query(
            'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
            [req.admin.sub,'variant.initial_stock','product_variant',String(inserted.rows[0].id),
              JSON.stringify({stock_quantity:0}),
              JSON.stringify({stock_quantity:b.stock_quantity,note:movement.rows[0].note,stock_movement_id:movement.rows[0].id}),
              req.ip||null,typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
          );
        }
        await client.query('COMMIT');
        res.status(201).json({ item: inserted.rows[0] });
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') return res.status(409).json({ error: 'این ترکیب ویژگی‌ها یا کد کالا قبلاً ثبت شده است.' });
        if (error.code === '23503') return res.status(400).json({ error: 'محصول معتبر نیست.' });
        res.status(500).json({ error: 'ثبت تنوع محصول ناموفق بود.' });
      } finally { client.release(); }
    });

  router.post('/api/admin/products/:productId/variants/bulk', requireAdmin,
    allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
      if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
      const items = req.body && req.body.items;
      if (!Array.isArray(items) || items.length < 1 || items.length > 25) {
        return res.status(400).json({ error: 'در هر مرحله بین ۱ تا ۲۵ تنوع وارد کنید.' });
      }
      const signatures = new Set(), skus = new Set();
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        if (!item || typeof item !== 'object' || Array.isArray(item)) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': اطلاعات تنوع معتبر نیست.' });
        const optionError = validateOptions(item.option_values);
        if (optionError) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': ' + optionError });
        if (!Number.isSafeInteger(item.price_toman) || item.price_toman < 0) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': قیمت معتبر نیست.' });
        if (!Number.isSafeInteger(item.stock_quantity) || item.stock_quantity < 0 || item.stock_quantity > 2147483647) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': موجودی معتبر نیست.' });
        if (item.sku !== undefined && item.sku !== null && (typeof item.sku !== 'string' || !item.sku.trim() || item.sku.trim().length > 80)) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': کد فنی معتبر نیست.' });
        if (item.image_url !== undefined && item.image_url !== null && (typeof item.image_url !== 'string' || item.image_url.length > 2000 || !/^https:\/\//i.test(item.image_url))) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': تصویر باید نشانی HTTPS داشته باشد.' });
        const signature = stableOptionSignature(item.option_values);
        if (signatures.has(signature)) return res.status(409).json({ error: 'ردیف ' + (index + 1) + ': ترکیب ویژگی‌ها در همین فایل تکراری است.' });
        signatures.add(signature);
        const sku = item.sku ? item.sku.trim().toLocaleLowerCase('en') : '';
        if (sku && skus.has(sku)) return res.status(409).json({ error: 'ردیف ' + (index + 1) + ': کد فنی در همین فایل تکراری است.' });
        if (sku) skus.add(sku);
      }
      let client;
      try { client = await pool.connect(); }
      catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
      try {
        await client.query('BEGIN');
        const product = await client.query('SELECT id, is_active FROM products WHERE id=$1 FOR UPDATE', [req.params.productId]);
        if (!product.rowCount || !product.rows[0].is_active) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'محصول فعال پیدا نشد.' });
        }
        const insertedItems = [];
        for (const item of items) {
          const signature = stableOptionSignature(item.option_values);
          const inserted = await client.query(
            `INSERT INTO product_variants
              (product_id, sku, option_values, option_signature, price_toman, stock_quantity, image_url)
             VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7)
             RETURNING id, product_id, sku, option_values, price_toman, stock_quantity, image_url, is_active`,
            [req.params.productId, item.sku ? item.sku.trim() : null, JSON.stringify(item.option_values), signature, item.price_toman, item.stock_quantity, item.image_url || null]
          );
          insertedItems.push(inserted.rows[0]);
          if (item.stock_quantity > 0) {
            const movement = await client.query(
              `INSERT INTO variant_stock_movements (variant_id, admin_id, movement_type, quantity_change, note)
               VALUES ($1,$2,'initial',$3,'موجودی اولیه هنگام ورود گروهی تنوع‌ها')
               RETURNING id, note`,
              [inserted.rows[0].id, req.admin.sub, item.stock_quantity]
            );
            await client.query(
              'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
              [req.admin.sub,'variant.initial_stock','product_variant',String(inserted.rows[0].id),
                JSON.stringify({stock_quantity:0}),
                JSON.stringify({stock_quantity:item.stock_quantity,note:movement.rows[0].note,stock_movement_id:movement.rows[0].id}),
                req.ip||null,typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
            );
          }
        }
        await client.query('COMMIT');
        res.status(201).json({ items: insertedItems, imported_count: insertedItems.length });
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') return res.status(409).json({ error: 'یکی از ترکیب‌ها یا کدهای فنی قبلاً ثبت شده است؛ هیچ تنوعی از این بسته ثبت نشد.' });
        if (error.code === '23503') return res.status(400).json({ error: 'محصول معتبر نیست.' });
        res.status(500).json({ error: 'ورود گروهی تنوع‌ها ناموفق بود.' });
      } finally { client.release(); }
    });

  router.patch('/api/admin/variants/:variantId', requireAdmin,
    allowRoles('owner', 'manager', 'catalog', 'warehouse'), async (req, res) => {
      if (!validPositiveId(req.params.variantId)) return res.status(400).json({ error: 'شناسه تنوع معتبر نیست.' });
      const b = req.body || {};
      const allowed = ['sku', 'option_values', 'price_toman', 'stock_quantity', 'image_url', 'is_active'];
      const keys = allowed.filter(k => Object.prototype.hasOwnProperty.call(b, k));
      if (!keys.length) return res.status(400).json({ error: 'موردی برای ویرایش ارسال نشده است.' });
      // Warehouse staff may adjust quantity only; catalog and pricing fields remain restricted.
      if (req.admin.role === 'warehouse' && keys.some(key => key !== 'stock_quantity')) {
        return res.status(403).json({ error: 'انباردار فقط اجازه اصلاح تعداد موجودی تنوع را دارد.' });
      }
      if (b.option_values !== undefined) { const e = validateOptions(b.option_values); if (e) return res.status(400).json({ error: e }); }
      if (b.price_toman !== undefined && (!Number.isSafeInteger(b.price_toman) || b.price_toman < 0)) return res.status(400).json({ error: 'قیمت تنوع معتبر نیست.' });
      if (b.stock_quantity !== undefined && (!Number.isSafeInteger(b.stock_quantity) || b.stock_quantity < 0 || b.stock_quantity > 2147483647)) return res.status(400).json({ error: 'موجودی تنوع معتبر نیست.' });
      if (b.sku !== undefined && b.sku !== null && (typeof b.sku !== 'string' || !b.sku.trim() || b.sku.trim().length > 80)) return res.status(400).json({ error: 'کد کالا معتبر نیست.' });
      if (b.image_url !== undefined && b.image_url !== null && (typeof b.image_url !== 'string' || b.image_url.length > 2000 || !/^https:\/\//i.test(b.image_url))) return res.status(400).json({ error: 'نشانی تصویر باید HTTPS باشد.' });
      if (b.is_active !== undefined && typeof b.is_active !== 'boolean') return res.status(400).json({ error: 'وضعیت فعال بودن معتبر نیست.' });
      if (b.note !== undefined && (typeof b.note !== 'string' || b.note.trim().length > 500)) {
        return res.status(400).json({ error: 'توضیح تغییر موجودی معتبر نیست.' });
      }

      let client;
      try { client = await pool.connect(); }
      catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
      try {
        await client.query('BEGIN');
        const current = await client.query('SELECT * FROM product_variants WHERE id=$1 FOR UPDATE', [req.params.variantId]);
        if (!current.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'تنوع پیدا نشد.' }); }
        const before = current.rows[0];
        const values = [];
        const sets = [];
        for (const key of keys) {
          let value = b[key];
          if (key === 'sku' && typeof value === 'string') value = value.trim();
          if (key === 'option_values') value = JSON.stringify(value);
          values.push(value);
          sets.push(key === 'option_values' ? `option_values=$${values.length}::jsonb` : `${key}=$${values.length}`);
        }
        if (b.option_values !== undefined) {
          values.push(stableOptionSignature(b.option_values));
          sets.push(`option_signature=$${values.length}`);
        }
        sets.push('updated_at=NOW()');
        values.push(req.params.variantId);
        const updated = await client.query(
          `UPDATE product_variants SET ${sets.join(', ')} WHERE id=$${values.length}
           RETURNING id, product_id, sku, option_values, price_toman, stock_quantity, image_url, is_active`,
          values
        );
        let stockMovement = null;
        const stockChanged = b.stock_quantity !== undefined && b.stock_quantity !== before.stock_quantity;
        if (stockChanged) {
          const stockNote = typeof b.note === 'string' ? b.note.trim() : '';
          if (!stockNote) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'برای تغییر موجودی تنوع، دلیل تغییر را وارد کن.' });
          }
          const movement = await client.query(
            `INSERT INTO variant_stock_movements (variant_id, admin_id, movement_type, quantity_change, note)
             VALUES ($1,$2,'adjustment',$3,$4)
             RETURNING id, quantity_change, note, created_at`,
            [req.params.variantId, req.admin.sub, b.stock_quantity - before.stock_quantity, stockNote]
          );
          stockMovement = movement.rows[0];
        }
        const auditBefore = {
          id:before.id,product_id:before.product_id,sku:before.sku,
          option_values:before.option_values,price_toman:before.price_toman,
          stock_quantity:before.stock_quantity,image_url:before.image_url,is_active:before.is_active
        };
        const auditAfter = {
          ...updated.rows[0],
          ...(stockChanged ? {stock_change_note:stockMovement.note,stock_movement_id:stockMovement.id} : {})
        };
        const stockOnly = stockChanged && keys.every(key => key === 'stock_quantity');
        await client.query(
          'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
          [req.admin.sub,stockOnly?'variant.stock_adjustment':'variant.update','product_variant',String(req.params.variantId),
           JSON.stringify(auditBefore),JSON.stringify(auditAfter),req.ip || null,
           typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
        );
        await client.query('COMMIT');
        // Match the warehouse-safe GET projection: stock staff must not receive catalog pricing.
        const responseItem = req.admin.role === 'warehouse'
          ? (({ price_toman, ...warehouseSafe }) => warehouseSafe)(updated.rows[0])
          : updated.rows[0];
        res.json({ item: responseItem });
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') return res.status(409).json({ error: 'کد کالا یا ترکیب ویژگی‌ها تکراری است.' });
        res.status(500).json({ error: 'ویرایش تنوع محصول ناموفق بود.' });
      } finally { client.release(); }
    });

  router.get('/api/admin/variants/:variantId/history', requireAdmin,
    allowRoles('owner', 'manager', 'catalog', 'warehouse'), async (req, res) => {
      if (!validPositiveId(req.params.variantId)) return res.status(400).json({ error: 'شناسه تنوع معتبر نیست.' });
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
      try {
        const variant = await pool.query(
          `SELECT id, product_id, sku, option_values, stock_quantity
           FROM product_variants WHERE id=$1`,
          [req.params.variantId]
        );
        if (!variant.rowCount) return res.status(404).json({ error: 'تنوع پیدا نشد.' });
        const movements = await pool.query(
          `SELECT m.id, m.movement_type, m.quantity_change, m.note, m.created_at,
                  a.full_name AS admin_name
           FROM variant_stock_movements m
           LEFT JOIN admins a ON a.id=m.admin_id
           WHERE m.variant_id=$1
           ORDER BY m.created_at DESC, m.id DESC LIMIT $2`,
          [req.params.variantId, limit]
        );
        res.json({ variant: variant.rows[0], movements: movements.rows });
      } catch (_error) {
        res.status(500).json({ error: 'دریافت سابقه موجودی تنوع ناموفق بود.' });
      }
    });

  router.delete('/api/admin/variants/:variantId', requireAdmin,
    allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
      if (!validPositiveId(req.params.variantId)) return res.status(400).json({ error: 'شناسه تنوع معتبر نیست.' });
      let client;
      try { client = await pool.connect(); }
      catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
      try {
        await client.query('BEGIN');
        const current = await client.query(
          'SELECT id,product_id,sku,option_values,price_toman,stock_quantity,image_url,is_active FROM product_variants WHERE id=$1 FOR UPDATE',
          [req.params.variantId]
        );
        if (!current.rowCount || !current.rows[0].is_active) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'تنوع فعال پیدا نشد.' });
        }
        const result = await client.query(
          'UPDATE product_variants SET is_active=FALSE, updated_at=NOW() WHERE id=$1 RETURNING id,product_id,sku,option_values,price_toman,stock_quantity,image_url,is_active',
          [req.params.variantId]
        );
        await client.query(
          'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
          [req.admin.sub,'variant.deactivate','product_variant',String(req.params.variantId),JSON.stringify(current.rows[0]),JSON.stringify(result.rows[0]),req.ip || null,req.get('user-agent') || null]
        );
        await client.query('COMMIT');
        res.json({ ok: true, message: 'تنوع غیرفعال شد؛ سوابق آن حذف نشد.' });
      } catch (_error) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'غیرفعال‌سازی تنوع ناموفق بود.' });
      } finally { client.release(); }
    });

  return router;
}

module.exports = createVariantsRouter;
