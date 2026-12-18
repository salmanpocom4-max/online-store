const express = require('express');

module.exports = function createProductDetailAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();
  const canEdit = [requireAdmin, allowRoles('owner', 'manager', 'catalog')];

  function validate(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return 'اطلاعات ارسالی معتبر نیست.';
    if (body.original_price_toman !== undefined && body.original_price_toman !== null &&
        (!Number.isSafeInteger(body.original_price_toman) || body.original_price_toman < 0)) return 'قیمت قبل از تخفیف باید عدد صحیح و غیرمنفی باشد.';
    if (body.technical_code !== undefined && body.technical_code !== null &&
        (typeof body.technical_code !== 'string' || body.technical_code.trim().length > 100)) return 'کد فنی معتبر نیست.';
    if (body.images !== undefined) {
      if (!Array.isArray(body.images) || body.images.length > 30) return 'فهرست تصاویر باید حداکثر ۳۰ مورد باشد.';
      for (const image of body.images) {
        if (!image || typeof image.url !== 'string' || image.url.length > 2000 || !/^https:\/\//i.test(image.url) ||
            (image.alt_text !== undefined && image.alt_text !== null && (typeof image.alt_text !== 'string' || image.alt_text.length > 240)) ||
            (image.sort_order !== undefined && (!Number.isInteger(image.sort_order) || image.sort_order < 0 || image.sort_order > 100000)) ||
            (image.is_primary !== undefined && typeof image.is_primary !== 'boolean')) return 'یکی از تصاویر یا مشخصات آن معتبر نیست؛ فقط نشانی HTTPS پذیرفته می‌شود.';
      }
    }
    if (body.relations !== undefined) {
      if (!Array.isArray(body.relations) || body.relations.length > 48) return 'فهرست محصولات مرتبط معتبر نیست.';
      const seen = new Set();
      for (const relation of body.relations) {
        if (!relation || !validPositiveId(relation.product_id) || !['similar', 'complementary'].includes(relation.type) ||
            (relation.sort_order !== undefined && (!Number.isInteger(relation.sort_order) || relation.sort_order < 0 || relation.sort_order > 100000))) return 'یکی از ارتباط‌های محصول معتبر نیست.';
        const key = String(relation.product_id) + ':' + relation.type;
        if (seen.has(key)) return 'یک محصول مرتبط دوبار با یک نوع ارتباط انتخاب شده است.';
        seen.add(key);
      }
    }
    if (!['original_price_toman', 'technical_code', 'images', 'relations'].some(key => Object.prototype.hasOwnProperty.call(body, key))) {
      return 'هیچ تغییری برای ذخیره ارسال نشده است.';
    }
    return null;
  }

  router.get('/api/admin/products/:id/detail', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    try {
      const product = await pool.query('SELECT id,name,technical_code,price_toman,original_price_toman FROM products WHERE id=$1', [req.params.id]);
      if (!product.rowCount) return res.status(404).json({ error: 'محصول پیدا نشد.' });
      const [images, relations] = await Promise.all([
        pool.query('SELECT id,image_url,alt_text,sort_order,is_primary FROM product_images WHERE product_id=$1 ORDER BY is_primary DESC,sort_order,id', [req.params.id]),
        pool.query('SELECT r.related_product_id AS product_id,r.relation_type AS type,r.sort_order,p.name FROM product_relations r JOIN products p ON p.id=r.related_product_id WHERE r.product_id=$1 ORDER BY r.relation_type,r.sort_order', [req.params.id])
      ]);
      res.json({ item: product.rows[0], images: images.rows, relations: relations.rows });
    } catch (error) {
      console.error('Admin product detail read failed:', error.message);
      res.status(503).json({ error: 'دریافت اطلاعات تکمیلی محصول ممکن نیست؛ مهاجرت صفحه محصول را بررسی کنید.' });
    }
  });

  router.patch('/api/admin/products/:id/detail', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    const error = validate(req.body);
    if (error) return res.status(400).json({ error });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const product = await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!product.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'محصول پیدا نشد.' });
      }
      const fields = ['original_price_toman', 'technical_code'].filter(key => Object.prototype.hasOwnProperty.call(req.body, key));
      if (fields.length) {
        const values = fields.map(key => key === 'technical_code' && req.body[key] !== null ? req.body[key].trim() || null : req.body[key]);
        values.push(req.params.id);
        await client.query('UPDATE products SET ' + fields.map((key, index) => key + '=$' + (index + 1)).join(', ') + ',updated_at=NOW() WHERE id=$' + values.length, values);
      }
      if (Array.isArray(req.body.images)) {
        for (const image of req.body.images) {
          await client.query(
            'INSERT INTO product_images(product_id,image_url,alt_text,sort_order,is_primary) VALUES($1,$2,$3,$4,$5)',
            [req.params.id, image.url, image.alt_text || null, image.sort_order ?? 0, image.is_primary === true]
          );
        }
      }
      if (Array.isArray(req.body.relations)) {
        for (const relation of req.body.relations) {
          if (String(relation.product_id) === String(req.params.id)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'یک محصول نمی‌تواند به‌عنوان محصول مشابه یا مکمل خودش ثبت شود.' });
          }
          const related = await client.query('SELECT id FROM products WHERE id=$1 AND is_active=TRUE', [relation.product_id]);
          if (!related.rowCount) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'یکی از محصولات مرتبط پیدا نشد یا فعال نیست؛ هیچ تغییری ذخیره نشد.' });
          }
          await client.query(
            `INSERT INTO product_relations(product_id,related_product_id,relation_type,sort_order)
             VALUES($1,$2,$3,$4)
             ON CONFLICT(product_id,related_product_id,relation_type) DO UPDATE SET sort_order=EXCLUDED.sort_order`,
            [req.params.id, relation.product_id, relation.type, relation.sort_order ?? 0]
          );
        }
      }
      await client.query('COMMIT');
      res.json({ ok: true, message: 'اطلاعات تکمیلی محصول ذخیره شد. تصاویر و ارتباط‌های قبلی حذف نشدند.' });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Admin product detail update failed:', error.message);
      res.status(503).json({ error: 'ذخیره اطلاعات تکمیلی ناموفق بود؛ وجود مهاجرت صفحه محصول را بررسی کنید.' });
    } finally { client.release(); }
  });

  return router;
};
