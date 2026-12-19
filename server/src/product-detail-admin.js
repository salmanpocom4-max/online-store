const express = require('express');
const multer = require('multer');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

module.exports = function createProductDetailAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId, uploadDir }) {
  const router = express.Router();
  const canEdit = [requireAdmin, allowRoles('owner', 'manager', 'catalog')];
  const canRead = [requireAdmin, allowRoles('owner', 'manager', 'catalog', 'warehouse')];
  const imageDir = uploadDir || path.resolve(__dirname, '../uploads/products');
  fs.mkdirSync(imageDir, { recursive: true });
  const imageUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, imageDir),
      filename: (_req, file, cb) => {
        const ext = ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' })[file.mimetype];
        cb(null, crypto.randomUUID() + (ext || '.upload'));
      }
    }),
    limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 8, parts: 10 },
    fileFilter: (_req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))
  });

  async function writeProductDetailAudit(client, req, action, entityId, beforeData, afterData) {
    await client.query(
      `INSERT INTO admin_audit_logs
       (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent)
       VALUES ($1,$2,'product_detail',$3,$4::jsonb,$5::jsonb,$6,$7)`,
      [req.admin.sub, action, String(entityId),
       beforeData === null ? null : JSON.stringify(beforeData),
       afterData === null ? null : JSON.stringify(afterData),
       req.ip || null, req.get('user-agent') || null]
    );
  }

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
            (image.source_url !== undefined && image.source_url !== null && (typeof image.source_url !== 'string' || image.source_url.length > 2000 || !/^https:\/\//i.test(image.source_url))) ||
            (image.rights_status !== undefined && !['unverified','permission_granted','own_photo','licensed'].includes(image.rights_status)) ||
            (image.rights_note !== undefined && image.rights_note !== null && (typeof image.rights_note !== 'string' || image.rights_note.length > 500)) ||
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

  router.get('/api/admin/products/:id/detail', ...canRead, async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    try {
      const product = await pool.query('SELECT id,name,technical_code,original_price_toman,default_location_id FROM products WHERE id=$1', [req.params.id]);
      if (!product.rowCount) return res.status(404).json({ error: 'محصول پیدا نشد.' });
      const [images, archivedImages, relations] = await Promise.all([
        pool.query('SELECT id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note FROM product_images WHERE product_id=$1 AND is_active=TRUE ORDER BY is_primary DESC,sort_order,id', [req.params.id]),
        pool.query('SELECT id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note FROM product_images WHERE product_id=$1 AND is_active=FALSE ORDER BY id DESC', [req.params.id]),
        pool.query('SELECT r.related_product_id AS product_id,r.relation_type AS type,r.sort_order,p.name FROM product_relations r JOIN products p ON p.id=r.related_product_id WHERE r.product_id=$1 AND r.is_active=TRUE ORDER BY r.relation_type,r.sort_order', [req.params.id])
      ]);
      res.json({ item: product.rows[0], images: images.rows, archivedImages: archivedImages.rows, relations: relations.rows });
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
      const product = await client.query('SELECT id,original_price_toman,technical_code FROM products WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!product.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'محصول پیدا نشد.' });
      }
      const beforeDetail = product.rows[0];
      const beforeCounts = await client.query(
        'SELECT (SELECT COUNT(*)::int FROM product_images WHERE product_id=$1 AND is_active=TRUE) AS active_images, (SELECT COUNT(*)::int FROM product_relations WHERE product_id=$1 AND is_active=TRUE) AS active_relations',
        [req.params.id]
      );
      const fields = ['original_price_toman', 'technical_code'].filter(key => Object.prototype.hasOwnProperty.call(req.body, key));
      if (fields.length) {
        const values = fields.map(key => key === 'technical_code' && req.body[key] !== null ? req.body[key].trim() || null : req.body[key]);
        values.push(req.params.id);
        await client.query('UPDATE products SET ' + fields.map((key, index) => key + '=$' + (index + 1)).join(', ') + ',updated_at=NOW() WHERE id=$' + values.length, values);
      }
      if (Array.isArray(req.body.images)) {
        const activeImageCount = await client.query(
          'SELECT COUNT(*)::integer AS count FROM product_images WHERE product_id=$1 AND is_active=TRUE',
          [req.params.id]
        );
        if (activeImageCount.rows[0].count + req.body.images.length > 30) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'هر محصول حداکثر می‌تواند ۳۰ تصویر فعال داشته باشد؛ تصاویر قبلی حفظ شدند.' });
        }
        for (const image of req.body.images) {
          if (image.is_primary === true) {
            await client.query('UPDATE product_images SET is_primary=FALSE WHERE product_id=$1 AND is_active=TRUE', [req.params.id]);
          }
          await client.query(
            'INSERT INTO product_images(product_id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
            [req.params.id, image.url, image.alt_text || null, image.sort_order ?? 0, image.is_primary === true, image.source_url || null, image.rights_status || 'unverified', image.rights_note || null]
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
             ON CONFLICT(product_id,related_product_id,relation_type) DO UPDATE SET sort_order=EXCLUDED.sort_order,is_active=TRUE`,
            [req.params.id, relation.product_id, relation.type, relation.sort_order ?? 0]
          );
        }
      }
      const afterDetail = await client.query('SELECT id,original_price_toman,technical_code FROM products WHERE id=$1', [req.params.id]);
      const afterCounts = await client.query(
        'SELECT (SELECT COUNT(*)::int FROM product_images WHERE product_id=$1 AND is_active=TRUE) AS active_images, (SELECT COUNT(*)::int FROM product_relations WHERE product_id=$1 AND is_active=TRUE) AS active_relations',
        [req.params.id]
      );
      await writeProductDetailAudit(client, req, 'product.detail.update', req.params.id,
        { ...beforeDetail, ...beforeCounts.rows[0] },
        { ...afterDetail.rows[0], ...afterCounts.rows[0] });
      await client.query('COMMIT');
      res.json({ ok: true, message: 'اطلاعات تکمیلی محصول ذخیره شد. تصاویر و ارتباط‌های قبلی حذف نشدند.' });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Admin product detail update failed:', error.message);
      res.status(503).json({ error: 'ذخیره اطلاعات تکمیلی ناموفق بود؛ وجود مهاجرت صفحه محصول را بررسی کنید.' });
    } finally { client.release(); }
  });



  router.delete('/api/admin/products/:id/relations/:relatedId/:type', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.relatedId) ||
        !['similar', 'complementary'].includes(req.params.type)) {
      return res.status(400).json({ error: 'شناسه یا نوع ارتباط معتبر نیست.' });
    }
    try {
      const result = await pool.query(
        'UPDATE product_relations SET is_active=FALSE WHERE product_id=$1 AND related_product_id=$2 AND relation_type=$3 AND is_active=TRUE RETURNING product_id',
        [req.params.id, req.params.relatedId, req.params.type]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'ارتباط فعال پیدا نشد.' });
      res.json({ ok: true, message: 'ارتباط غیرفعال شد؛ سابقه آن برای بازیابی باقی ماند.' });
    } catch (error) {
      console.error('Admin product relation archive failed:', error.message);
      res.status(503).json({ error: 'غیرفعال‌سازی ارتباط ناموفق بود.' });
    }
  });

  router.post('/api/admin/products/:id/images/upload', ...canEdit, (req, res, next) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    imageUpload.single('image')(req, res, async error => {
      if (error) {
        const message = error.code === 'LIMIT_FILE_SIZE' ? 'حجم هر عکس حداکثر ۸ مگابایت است.' : 'فایل تصویر پذیرفته نشد؛ فقط JPG، PNG یا WebP مجاز است.';
        return res.status(400).json({ error: message });
      }
      if (!req.file) return res.status(400).json({ error: 'یک فایل تصویر انتخاب کن.' });
      const filePath = path.join(imageDir, path.basename(req.file.filename));
      try {
        const handle = await fs.promises.open(filePath, 'r');
        const header = Buffer.alloc(12);
        await handle.read(header, 0, header.length, 0);
        await handle.close();
        const detected = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff ? 'image/jpeg'
          : header.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
          : header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;
        if (!detected || detected !== req.file.mimetype) {
          await fs.promises.unlink(filePath).catch(() => {});
          return res.status(400).json({ error: 'محتوای فایل با قالب تصویر اعلام‌شده مطابقت ندارد.' });
        }
        const { alt_text, source_url, rights_status, rights_note, sort_order, is_primary } = req.body;
        if ((alt_text && alt_text.length > 240) ||
            (source_url && (source_url.length > 2000 || !/^https:\/\//i.test(source_url))) ||
            (rights_status && !['unverified','permission_granted','own_photo','licensed'].includes(rights_status)) ||
            (rights_note && rights_note.length > 500) ||
            (sort_order !== undefined && (!/^\d+$/.test(sort_order) || Number(sort_order) > 100000)) ||
            (is_primary !== undefined && !['true','false'].includes(is_primary))) {
          await fs.promises.unlink(filePath).catch(() => {});
          return res.status(400).json({ error: 'مشخصات تصویر معتبر نیست.' });
        }
        const client = await pool.connect();
        let committed = false;
        try {
          await client.query('BEGIN');
          const product = await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE', [req.params.id]);
          if (!product.rowCount) {
            await client.query('ROLLBACK');
            await fs.promises.unlink(filePath).catch(() => {});
            return res.status(404).json({ error: 'محصول پیدا نشد.' });
          }
          const count = await client.query('SELECT COUNT(*)::integer AS count FROM product_images WHERE product_id=$1 AND is_active=TRUE', [req.params.id]);
          if (count.rows[0].count >= 30) {
            await client.query('ROLLBACK');
            await fs.promises.unlink(filePath).catch(() => {});
            return res.status(409).json({ error: 'برای هر محصول حداکثر ۳۰ تصویر فعال می‌توان ثبت کرد.' });
          }
          const currentPrimary = await client.query('SELECT id FROM product_images WHERE product_id=$1 AND is_active=TRUE AND is_primary=TRUE LIMIT 1', [req.params.id]);
          const makePrimary = is_primary === 'true' || !currentPrimary.rowCount;
          if (makePrimary) await client.query('UPDATE product_images SET is_primary=FALSE WHERE product_id=$1 AND is_active=TRUE', [req.params.id]);
          const publicBase = (process.env.PUBLIC_BASE_URL || (req.protocol + '://' + req.get('host'))).replace(/\/+$/, '');
          const imageUrl = publicBase + '/uploads/products/' + path.basename(req.file.filename);
          const inserted = await client.query(
            'INSERT INTO product_images(product_id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note',
            [req.params.id, imageUrl, alt_text || null, Number(sort_order || 0), makePrimary, source_url || null, rights_status || 'unverified', rights_note || null]
          );
          await writeProductDetailAudit(client, req, 'product.image.upload', inserted.rows[0].id, null, inserted.rows[0]);
          await client.query('COMMIT');
          committed = true;
          return res.status(201).json({ ok: true, image: inserted.rows[0], message: 'تصویر با موفقیت به گالری محصول اضافه شد.' });
        } catch (dbError) {
          await client.query('ROLLBACK').catch(() => {});
          throw dbError;
        } finally {
          client.release();
          if (!committed) await fs.promises.unlink(filePath).catch(() => {});
        }
      } catch (uploadError) {
        console.error('Product image upload failed:', uploadError.message);
        await fs.promises.unlink(filePath).catch(() => {});
        return res.status(503).json({ error: 'ذخیره تصویر انجام نشد؛ فضای ذخیره‌سازی و پایگاه داده را بررسی کنید.' });
      }
    });
  });

  // Image records are archived, never physically deleted, so accidental changes remain recoverable.
  router.patch('/api/admin/products/:id/images/reorder', ...canEdit, async (req, res) => {
    const productId = req.params.id;
    const imageIds = req.body?.image_ids;
    if (!validPositiveId(productId) || !Array.isArray(imageIds) || imageIds.length < 1 || imageIds.length > 30 ||
        imageIds.some(id => !validPositiveId(id)) || new Set(imageIds.map(String)).size !== imageIds.length) {
      return res.status(400).json({ error: 'فهرست شناسه تصاویر برای مرتب‌سازی معتبر نیست.' });
    }
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const product = await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE', [productId]);
      if (!product.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'محصول پیدا نشد.' }); }
      const active = await client.query('SELECT id FROM product_images WHERE product_id=$1 AND is_active=TRUE ORDER BY id FOR UPDATE', [productId]);
      const currentIds = active.rows.map(row => String(row.id)).sort();
      const requestedIds = imageIds.map(String).sort();
      if (currentIds.length !== requestedIds.length || currentIds.some((id, index) => id !== requestedIds[index])) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'فهرست تصاویر تغییر کرده است؛ صفحه را تازه‌سازی و دوباره تلاش کن.' });
      }
      await client.query(
        `UPDATE product_images AS image
         SET sort_order=ordered.position-1
         FROM unnest($2::bigint[]) WITH ORDINALITY AS ordered(id,position)
         WHERE image.id=ordered.id AND image.product_id=$1 AND image.is_active=TRUE`,
        [productId, imageIds]
      );
      await writeProductDetailAudit(client, req, 'product.image.reorder', productId,
        { image_ids: currentIds }, { image_ids: imageIds.map(String) });
      await client.query('COMMIT');
      return res.json({ ok: true, message: 'ترتیب تصاویر ذخیره شد.' });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Admin product image reorder failed:', error.message);
      return res.status(503).json({ error: 'مرتب‌سازی تصاویر انجام نشد.' });
    } finally { client.release(); }
  });

  router.patch('/api/admin/products/:id/images/:imageId', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.imageId)) return res.status(400).json({ error: 'شناسه محصول یا تصویر معتبر نیست.' });
    const body = req.body || {};
    const allowed = ['alt_text', 'sort_order', 'is_primary', 'rights_status', 'rights_note'];
    if (!Object.keys(body).length || Object.keys(body).some(key => !allowed.includes(key)) ||
        (body.alt_text !== undefined && body.alt_text !== null && (typeof body.alt_text !== 'string' || body.alt_text.length > 240)) ||
        (body.sort_order !== undefined && (!Number.isInteger(body.sort_order) || body.sort_order < 0 || body.sort_order > 100000)) ||
        (body.is_primary !== undefined && typeof body.is_primary !== 'boolean') ||
        (body.rights_status !== undefined && !['unverified','permission_granted','own_photo','licensed'].includes(body.rights_status)) ||
        (body.rights_note !== undefined && body.rights_note !== null && (typeof body.rights_note !== 'string' || body.rights_note.length > 500))) {
      return res.status(400).json({ error: 'اطلاعات ویرایش تصویر معتبر نیست.' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const image = await client.query('SELECT id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note FROM product_images WHERE id=$1 AND product_id=$2 AND is_active=TRUE FOR UPDATE', [req.params.imageId, req.params.id]);
      if (!image.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'تصویر فعال پیدا نشد.' }); }
      if (body.is_primary === true) await client.query('UPDATE product_images SET is_primary=FALSE WHERE product_id=$1 AND is_active=TRUE', [req.params.id]);
      const sets = [], values = [];
      for (const key of allowed) if (Object.prototype.hasOwnProperty.call(body, key)) {
        values.push(key === 'alt_text' || key === 'rights_note' ? (body[key] || null) : body[key]);
        sets.push(key + '=$' + values.length);
      }
      values.push(req.params.imageId, req.params.id);
      await client.query('UPDATE product_images SET ' + sets.join(', ') + ' WHERE id=$' + (values.length - 1) + ' AND product_id=$' + values.length, values);
      const updatedImage = await client.query('SELECT id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note FROM product_images WHERE id=$1 AND product_id=$2', [req.params.imageId, req.params.id]);
      await writeProductDetailAudit(client, req, 'product.image.update', req.params.imageId, image.rows[0], updatedImage.rows[0]);
      await client.query('COMMIT');
      res.json({ ok: true, message: 'مشخصات تصویر به‌روزرسانی شد.' });
    } catch (error) {
      await client.query('ROLLBACK'); console.error('Admin product image update failed:', error.message);
      res.status(503).json({ error: 'ویرایش تصویر انجام نشد.' });
    } finally { client.release(); }
  });

  router.post('/api/admin/products/:id/images/:imageId/restore', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.imageId)) return res.status(400).json({ error: 'شناسه محصول یا تصویر معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const product = await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!product.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'محصول پیدا نشد.' }); }
      const count = await client.query('SELECT COUNT(*)::int AS total FROM product_images WHERE product_id=$1 AND is_active=TRUE', [req.params.id]);
      if (count.rows[0].total >= 30) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'سقف ۳۰ تصویر فعال پر است؛ ابتدا یک تصویر را از نمایش خارج کن.' }); }
      const restored = await client.query(
        `UPDATE product_images AS target
         SET is_active=TRUE,
             is_primary=NOT EXISTS (SELECT 1 FROM product_images AS active WHERE active.product_id=target.product_id AND active.is_active=TRUE AND active.is_primary=TRUE)
         WHERE target.id=$1 AND target.product_id=$2 AND target.is_active=FALSE
         RETURNING id,is_primary`,
        [req.params.imageId, req.params.id]
      );
      if (!restored.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'تصویر آرشیوشده پیدا نشد.' }); }
      await writeProductDetailAudit(client, req, 'product.image.restore', req.params.imageId, { is_active: false }, { is_active: true, is_primary: restored.rows[0].is_primary });
      await client.query('COMMIT');
      res.json({ ok: true, message: 'تصویر بازیابی شد و دوباره در گالری فعال قرار گرفت.' });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Admin product image restore failed:', error.message);
      res.status(503).json({ error: 'بازیابی تصویر ناموفق بود.' });
    } finally { client.release(); }
  });

  router.delete('/api/admin/products/:id/images/:imageId', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.imageId)) return res.status(400).json({ error: 'شناسه محصول یا تصویر معتبر نیست.' });
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const image = await client.query('SELECT id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note FROM product_images WHERE id=$1 AND product_id=$2 AND is_active=TRUE FOR UPDATE', [req.params.imageId, req.params.id]);
        if (!image.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'تصویر فعال پیدا نشد.' }); }
        await client.query('UPDATE product_images SET is_active=FALSE,is_primary=FALSE WHERE id=$1 AND product_id=$2 AND is_active=TRUE', [req.params.imageId, req.params.id]);
        await writeProductDetailAudit(client, req, 'product.image.archive', req.params.imageId, image.rows[0], { ...image.rows[0], is_active: false, is_primary: false });
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
      res.json({ ok: true, message: 'تصویر از نمایش خارج شد؛ سابقه آن برای بازیابی باقی ماند.' });
    } catch (error) {
      console.error('Admin product image archive failed:', error.message);
      res.status(503).json({ error: 'خارج کردن تصویر از نمایش ناموفق بود.' });
    }
  });

  return router;
};
 + (values.length - 1) + ' AND product_id=
      res.json({ ok: true, message: 'مشخصات تصویر به‌روزرسانی شد.' });
    } catch (error) {
      await client.query('ROLLBACK'); console.error('Admin product image update failed:', error.message);
      res.status(503).json({ error: 'ویرایش تصویر انجام نشد.' });
    } finally { client.release(); }
  });

  router.post('/api/admin/products/:id/images/:imageId/restore', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.imageId)) return res.status(400).json({ error: 'شناسه محصول یا تصویر معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const product = await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!product.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'محصول پیدا نشد.' }); }
      const count = await client.query('SELECT COUNT(*)::int AS total FROM product_images WHERE product_id=$1 AND is_active=TRUE', [req.params.id]);
      if (count.rows[0].total >= 30) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'سقف ۳۰ تصویر فعال پر است؛ ابتدا یک تصویر را از نمایش خارج کن.' }); }
      const restored = await client.query(
        `UPDATE product_images AS target
         SET is_active=TRUE,
             is_primary=NOT EXISTS (SELECT 1 FROM product_images AS active WHERE active.product_id=target.product_id AND active.is_active=TRUE AND active.is_primary=TRUE)
         WHERE target.id=$1 AND target.product_id=$2 AND target.is_active=FALSE
         RETURNING id`,
        [req.params.imageId, req.params.id]
      );
      if (!restored.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'تصویر آرشیوشده پیدا نشد.' }); }
      await client.query('COMMIT');
      res.json({ ok: true, message: 'تصویر بازیابی شد و دوباره در گالری فعال قرار گرفت.' });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Admin product image restore failed:', error.message);
      res.status(503).json({ error: 'بازیابی تصویر ناموفق بود.' });
    } finally { client.release(); }
  });

  router.delete('/api/admin/products/:id/images/:imageId', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.imageId)) return res.status(400).json({ error: 'شناسه محصول یا تصویر معتبر نیست.' });
    try {
      const result = await pool.query('UPDATE product_images SET is_active=FALSE,is_primary=FALSE WHERE id=$1 AND product_id=$2 AND is_active=TRUE RETURNING id', [req.params.imageId, req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: 'تصویر فعال پیدا نشد.' });
      res.json({ ok: true, message: 'تصویر از نمایش خارج شد؛ سابقه آن برای بازیابی باقی ماند.' });
    } catch (error) {
      console.error('Admin product image archive failed:', error.message);
      res.status(503).json({ error: 'خارج کردن تصویر از نمایش ناموفق بود.' });
    }
  });

  return router;
};
 + values.length, values);
      const updatedImage = await client.query('SELECT id,image_url,alt_text,sort_order,is_primary,source_url,rights_status,rights_note FROM product_images WHERE id=$1 AND product_id=$2', [req.params.imageId, req.params.id]);
      await writeProductDetailAudit(client, req, 'product.image.update', req.params.imageId, image.rows[0], updatedImage.rows[0]);
      await client.query('COMMIT');
      res.json({ ok: true, message: 'مشخصات تصویر به‌روزرسانی شد.' });
    } catch (error) {
      await client.query('ROLLBACK'); console.error('Admin product image update failed:', error.message);
      res.status(503).json({ error: 'ویرایش تصویر انجام نشد.' });
    } finally { client.release(); }
  });

  router.post('/api/admin/products/:id/images/:imageId/restore', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.imageId)) return res.status(400).json({ error: 'شناسه محصول یا تصویر معتبر نیست.' });
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
    try {
      await client.query('BEGIN');
      const product = await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!product.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'محصول پیدا نشد.' }); }
      const count = await client.query('SELECT COUNT(*)::int AS total FROM product_images WHERE product_id=$1 AND is_active=TRUE', [req.params.id]);
      if (count.rows[0].total >= 30) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'سقف ۳۰ تصویر فعال پر است؛ ابتدا یک تصویر را از نمایش خارج کن.' }); }
      const restored = await client.query(
        `UPDATE product_images AS target
         SET is_active=TRUE,
             is_primary=NOT EXISTS (SELECT 1 FROM product_images AS active WHERE active.product_id=target.product_id AND active.is_active=TRUE AND active.is_primary=TRUE)
         WHERE target.id=$1 AND target.product_id=$2 AND target.is_active=FALSE
         RETURNING id`,
        [req.params.imageId, req.params.id]
      );
      if (!restored.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'تصویر آرشیوشده پیدا نشد.' }); }
      await client.query('COMMIT');
      res.json({ ok: true, message: 'تصویر بازیابی شد و دوباره در گالری فعال قرار گرفت.' });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('Admin product image restore failed:', error.message);
      res.status(503).json({ error: 'بازیابی تصویر ناموفق بود.' });
    } finally { client.release(); }
  });

  router.delete('/api/admin/products/:id/images/:imageId', ...canEdit, async (req, res) => {
    if (!validPositiveId(req.params.id) || !validPositiveId(req.params.imageId)) return res.status(400).json({ error: 'شناسه محصول یا تصویر معتبر نیست.' });
    try {
      const result = await pool.query('UPDATE product_images SET is_active=FALSE,is_primary=FALSE WHERE id=$1 AND product_id=$2 AND is_active=TRUE RETURNING id', [req.params.imageId, req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: 'تصویر فعال پیدا نشد.' });
      res.json({ ok: true, message: 'تصویر از نمایش خارج شد؛ سابقه آن برای بازیابی باقی ماند.' });
    } catch (error) {
      console.error('Admin product image archive failed:', error.message);
      res.status(503).json({ error: 'خارج کردن تصویر از نمایش ناموفق بود.' });
    }
  });

  return router;
};
