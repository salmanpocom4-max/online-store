const express = require('express');

const SOURCES = new Set(['basalam', 'digikala', 'telegram', 'rubika', 'snappshop']);
const MAX_ITEMS = 500;

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function normalizeItem(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { error: 'ردیف ' + (index + 1) + ': ساختار اطلاعات معتبر نیست.' };
  }
  const name = cleanText(item.name, 240);
  const sku = cleanText(item.sku, 80) || null;
  const fallbackSlug = (sku || name).toLowerCase().replace(/[^\\p{L}\\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 220) || 'product';
  const slug = cleanText(item.slug, 260) || (fallbackSlug + '-' + (index + 1));
  const price = Number(item.price_toman);
  const stock = item.stock_quantity === '' || item.stock_quantity == null ? 0 : Number(item.stock_quantity);
  const description = cleanText(item.description, 1000) || null;
  const image = cleanText(item.image_url, 2000) || null;
  if (!name) return { error: 'ردیف ' + (index + 1) + ': نام محصول الزامی است.' };
  if (!Number.isSafeInteger(price) || price < 0) return { error: 'ردیف ' + (index + 1) + ': قیمت فروش باید عدد صحیح و غیرمنفی باشد.' };
  if (!Number.isSafeInteger(stock) || stock < 0) return { error: 'ردیف ' + (index + 1) + ': موجودی باید عدد صحیح و غیرمنفی باشد.' };
  if (!slug || slug.length > 260) return { error: 'ردیف ' + (index + 1) + ': شناسه نشانی معتبر نیست.' };
  if (image) {
    try { if (new URL(image).protocol !== 'https:') throw new Error(); }
    catch (_error) { return { error: 'ردیف ' + (index + 1) + ': تصویر باید نشانی HTTPS معتبر داشته باشد.' }; }
  }
  return { item: { name, sku, slug, price_toman: price, stock_quantity: stock, description, image_url: image } };
}

function createProductImportsRouter({ pool, requireAdmin, allowRoles }) {
  const router = express.Router();
  const access = [requireAdmin, allowRoles('owner', 'manager', 'catalog')];

  router.post('/api/admin/product-imports/preview', ...access, async (req, res) => {
    const source = cleanText(req.body?.source, 30);
    const rawItems = req.body?.items;
    if (!SOURCES.has(source)) return res.status(400).json({ error: 'منبع ورود گروهی معتبر نیست.' });
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > MAX_ITEMS) {
      return res.status(400).json({ error: 'در هر نوبت بین ۱ تا ۵۰۰ محصول وارد کنید.' });
    }
    const items = [];
    for (let i = 0; i < rawItems.length; i++) {
      const normalized = normalizeItem(rawItems[i], i);
      if (normalized.error) return res.status(400).json({ error: normalized.error });
      items.push(normalized.item);
    }
    try {
      const skus = items.filter(x => x.sku).map(x => x.sku);
      const slugs = items.map(x => x.slug);
      const existing = await pool.query(
        'SELECT id,sku,slug FROM products WHERE (sku = ANY($1::text[]) AND sku IS NOT NULL) OR slug = ANY($2::text[])',
        [skus, slugs]
      );
      const existingSkus = new Set(existing.rows.map(x => x.sku).filter(Boolean));
      const existingSlugs = new Set(existing.rows.map(x => x.slug));
      const seenSkus = new Set(), seenSlugs = new Set();
      const preview = items.map((item, index) => {
        const duplicate = (item.sku && (existingSkus.has(item.sku) || seenSkus.has(item.sku))) ||
          existingSlugs.has(item.slug) || seenSlugs.has(item.slug);
        if (item.sku) seenSkus.add(item.sku);
        seenSlugs.add(item.slug);
        return { row: index + 1, ...item, duplicate: Boolean(duplicate), action: duplicate ? 'skip' : 'create' };
      });
      res.json({ source, total: preview.length, ready_count: preview.filter(x => !x.duplicate).length,
        duplicate_count: preview.filter(x => x.duplicate).length, items: preview });
    } catch (_error) {
      res.status(500).json({ error: 'بررسی تکراری‌بودن محصولات ناموفق بود.' });
    }
  });

  router.post('/api/admin/product-imports/commit', ...access, async (req, res) => {
    const source = cleanText(req.body?.source, 30);
    const rawItems = req.body?.items;
    if (!SOURCES.has(source)) return res.status(400).json({ error: 'منبع ورود گروهی معتبر نیست.' });
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > MAX_ITEMS) {
      return res.status(400).json({ error: 'فهرست محصولات برای ثبت معتبر نیست.' });
    }
    const items = [];
    for (let i = 0; i < rawItems.length; i++) {
      const normalized = normalizeItem(rawItems[i], i);
      if (normalized.error) return res.status(400).json({ error: normalized.error });
      items.push(normalized.item);
    }
    const client = await pool.connect();
    let inserted = 0, skipped = 0;
    try {
      await client.query('BEGIN');
      for (const item of items) {
        const duplicate = await client.query(
          'SELECT id FROM products WHERE ($1::text IS NOT NULL AND sku=$1) OR slug=$2 LIMIT 1 FOR UPDATE',
          [item.sku, item.slug]
        );
        if (duplicate.rowCount) { skipped++; continue; }
        const result = await client.query(
          `INSERT INTO products (name,sku,slug,description,price_toman,stock_quantity,image_url,created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [item.name,item.sku,item.slug,item.description,item.price_toman,item.stock_quantity,item.image_url,req.admin.sub]
        );
        await client.query(
          `INSERT INTO admin_audit_logs
           (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent)
           VALUES ($1,'product.create','product',$2,NULL,$3::jsonb,$4,$5)`,
          [req.admin.sub,String(result.rows[0].id),JSON.stringify({source,bulk_import:true,sku:item.sku,name:item.name}),
            req.ip||null,typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
        );
        inserted++;
      }
      await client.query('COMMIT');
      res.status(201).json({ ok:true, imported_count:inserted, skipped_count:skipped,
        message: inserted + ' محصول ثبت شد و ' + skipped + ' مورد تکراری نادیده گرفته شد.' });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') return res.status(409).json({ error: 'به دلیل تداخل کد کالا یا شناسه نشانی، ثبت گروهی انجام نشد؛ هیچ تغییر نیمه‌کاره‌ای ذخیره نشد.' });
      res.status(500).json({ error: 'ثبت گروهی محصولات ناموفق بود.' });
    } finally { client.release(); }
  });

  return router;
}

module.exports = createProductImportsRouter;
