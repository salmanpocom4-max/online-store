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
                  is_active, created_at, updated_at
           FROM product_variants WHERE product_id=$1 ORDER BY id`,
          [req.params.productId]
        );
        res.json({ items: result.rows });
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
          await client.query(
            `INSERT INTO variant_stock_movements (variant_id, admin_id, movement_type, quantity_change, note)
             VALUES ($1,$2,'initial',$3,'موجودی اولیه تنوع هنگام ثبت')`,
            [inserted.rows[0].id, req.admin.sub, b.stock_quantity]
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

  router.patch('/api/admin/variants/:variantId', requireAdmin,
    allowRoles('owner', 'manager', 'catalog', 'warehouse'), async (req, res) => {
      if (!validPositiveId(req.params.variantId)) return res.status(400).json({ error: 'شناسه تنوع معتبر نیست.' });
      const b = req.body || {};
      const allowed = ['sku', 'option_values', 'price_toman', 'stock_quantity', 'image_url', 'is_active'];
      const keys = allowed.filter(k => Object.prototype.hasOwnProperty.call(b, k));
      if (!keys.length) return res.status(400).json({ error: 'موردی برای ویرایش ارسال نشده است.' });
      if (b.option_values !== undefined) { const e = validateOptions(b.option_values); if (e) return res.status(400).json({ error: e }); }
      if (b.price_toman !== undefined && (!Number.isSafeInteger(b.price_toman) || b.price_toman < 0)) return res.status(400).json({ error: 'قیمت تنوع معتبر نیست.' });
      if (b.stock_quantity !== undefined && (!Number.isSafeInteger(b.stock_quantity) || b.stock_quantity < 0 || b.stock_quantity > 2147483647)) return res.status(400).json({ error: 'موجودی تنوع معتبر نیست.' });
      if (b.sku !== undefined && b.sku !== null && (typeof b.sku !== 'string' || !b.sku.trim() || b.sku.trim().length > 80)) return res.status(400).json({ error: 'کد کالا معتبر نیست.' });
      if (b.image_url !== undefined && b.image_url !== null && (typeof b.image_url !== 'string' || b.image_url.length > 2000 || !/^https:\/\//i.test(b.image_url))) return res.status(400).json({ error: 'نشانی تصویر باید HTTPS باشد.' });
      if (b.is_active !== undefined && typeof b.is_active !== 'boolean') return res.status(400).json({ error: 'وضعیت فعال بودن معتبر نیست.' });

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
        if (b.stock_quantity !== undefined && b.stock_quantity !== before.stock_quantity) {
          await client.query(
            `INSERT INTO variant_stock_movements (variant_id, admin_id, movement_type, quantity_change, note)
             VALUES ($1,$2,'adjustment',$3,'اصلاح موجودی تنوع از پنل مدیریت')`,
            [req.params.variantId, req.admin.sub, b.stock_quantity - before.stock_quantity]
          );
        }
        await client.query('COMMIT');
        res.json({ item: updated.rows[0] });
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') return res.status(409).json({ error: 'کد کالا یا ترکیب ویژگی‌ها تکراری است.' });
        res.status(500).json({ error: 'ویرایش تنوع محصول ناموفق بود.' });
      } finally { client.release(); }
    });

  router.delete('/api/admin/variants/:variantId', requireAdmin,
    allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
      if (!validPositiveId(req.params.variantId)) return res.status(400).json({ error: 'شناسه تنوع معتبر نیست.' });
      try {
        const result = await pool.query(
          'UPDATE product_variants SET is_active=FALSE, updated_at=NOW() WHERE id=$1 AND is_active=TRUE RETURNING id',
          [req.params.variantId]
        );
        if (!result.rowCount) return res.status(404).json({ error: 'تنوع فعال پیدا نشد.' });
        res.json({ ok: true, message: 'تنوع غیرفعال شد؛ سوابق آن حذف نشد.' });
      } catch (_error) {
        res.status(500).json({ error: 'غیرفعال‌سازی تنوع ناموفق بود.' });
      }
    });

  return router;
}

module.exports = createVariantsRouter;
