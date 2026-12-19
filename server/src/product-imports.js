const express = require('express');
const crypto = require('node:crypto');
const { fetchBasalamBooth } = require('./basalam-public-import');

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
  const fallbackSlug = (sku || name).toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 220) || 'product';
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
  const variants = [];
  if (Array.isArray(item.variants)) {
    if (item.variants.length > 100) return { error: 'ردیف ' + (index + 1) + ': تعداد تنوع‌ها بیش از حد مجاز است.' };
    for (let variantIndex = 0; variantIndex < item.variants.length; variantIndex++) {
      const variant = item.variants[variantIndex];
      const optionValues = variant?.option_values;
      if (!optionValues || typeof optionValues !== 'object' || Array.isArray(optionValues) ||
          Object.keys(optionValues).length < 1 || Object.keys(optionValues).length > 20) {
        return { error: 'ردیف ' + (index + 1) + ': مشخصات یکی از تنوع‌ها معتبر نیست.' };
      }
      const safeOptions = {};
      for (const [key, value] of Object.entries(optionValues)) {
        const optionKey = cleanText(key, 100), optionValue = cleanText(value, 160);
        if (!optionKey || !optionValue) return { error: 'ردیف ' + (index + 1) + ': نام یا مقدار تنوع خالی است.' };
        safeOptions[optionKey] = optionValue;
      }
      const variantPrice = Number(variant.price_toman);
      const variantSku = cleanText(variant.sku, 80) || null;
      if (!Number.isSafeInteger(variantPrice) || variantPrice < 0) {
        return { error: 'ردیف ' + (index + 1) + ': قیمت یکی از تنوع‌ها معتبر نیست.' };
      }
      variants.push({ sku: variantSku, option_values: safeOptions, price_toman: variantPrice,
        stock_quantity: 0, image_url: null });
    }
  }
  return { item: { name, sku, slug, price_toman: price, stock_quantity: stock, description, image_url: image, variants } };
}



function normalizeComparableName(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

function compareProductNames(left, right) {
  const a = normalizeComparableName(left).split(' ').filter(Boolean);
  const b = normalizeComparableName(right).split(' ').filter(Boolean);
  if (!a.length || !b.length) return 0;
  const setA = new Set(a), setB = new Set(b);
  let overlap = 0;
  for (const token of setA) if (setB.has(token)) overlap++;
  return (2 * overlap) / (setA.size + setB.size);
}

function buildImportPreview(items, existingRows) {
  const existingSkus = new Set(existingRows.map(x => x.sku).filter(Boolean));
  const existingSlugs = new Set(existingRows.map(x => x.slug).filter(Boolean));
  const seenSkus = new Set(), seenSlugs = new Set();
  const candidates = existingRows.filter(x => x.name).map(x => ({ name: x.name, sku: x.sku || null }));
  return items.map((item, index) => {
    const duplicate = Boolean((item.sku && (existingSkus.has(item.sku) || seenSkus.has(item.sku))) ||
      existingSlugs.has(item.slug) || seenSlugs.has(item.slug));
    const possibleDuplicates = duplicate ? [] : candidates
      .map(candidate => ({ ...candidate, similarity: compareProductNames(item.name, candidate.name) }))
      .filter(candidate => candidate.similarity >= 0.72)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 3)
      .map(candidate => ({ name: candidate.name, sku: candidate.sku,
        similarity: Math.round(candidate.similarity * 100) }));
    if (item.sku) seenSkus.add(item.sku);
    seenSlugs.add(item.slug);
    candidates.push({ name: item.name, sku: item.sku });
    return { row: index + 1, ...item, duplicate, possible_duplicate: possibleDuplicates.length > 0,
      possible_duplicates: possibleDuplicates,
      action: duplicate ? 'skip' : possibleDuplicates.length ? 'review' : 'create' };
  });
}

function applyEditedItems(items, rawEdits) {
  if (rawEdits === undefined) return { items };
  if (!Array.isArray(rawEdits) || rawEdits.length > items.length) {
    return { error: 'فهرست ویرایش‌های پیش‌نمایش معتبر نیست.' };
  }
  const edits = new Map();
  for (const edit of rawEdits) {
    if (!edit || !Number.isInteger(edit.row) || edit.row < 1 || edit.row > items.length ||
        edits.has(edit.row)) return { error: 'شماره ردیف ویرایش‌شده معتبر نیست.' };
    const normalized = normalizeItem(edit.item, edit.row - 1);
    if (normalized.error) return { error: normalized.error };
    edits.set(edit.row, normalized.item);
  }
  return { items: items.map((item, index) => edits.get(index + 1) || item) };
}

function createProductImportsRouter({ pool, requireAdmin, allowRoles }) {
  const router = express.Router();
  const access = [requireAdmin, allowRoles('owner', 'manager', 'catalog')];


  router.post('/api/admin/product-imports/basalam/preview', ...access, async (req, res) => {
    const boothUrl = cleanText(req.body?.booth_url, 500);
    if (!boothUrl) return res.status(400).json({ error: 'لینک غرفه باسلام را وارد کنید.' });
    try {
      const extracted = await fetchBasalamBooth(boothUrl);
      const items = [];
      for (let i = 0; i < extracted.items.length; i++) {
        const normalized = normalizeItem(extracted.items[i], i);
        if (!normalized.error) items.push(normalized.item);
      }
      if (!items.length) return res.status(422).json({ error: 'از این غرفه محصول قابل ورود پیدا نشد یا اطلاعات قیمت معتبر نبود.' });
      const timestamp = Date.now();
      const secret = process.env.JWT_SECRET;
      if (!secret || secret.length < 32) return res.status(503).json({ error: 'تنظیمات امنیتی ورود گروهی کامل نیست.' });
      const signature = crypto.createHmac('sha256', secret)
        .update(String(timestamp) + '.' + JSON.stringify(items)).digest('hex');
      const existing = await pool.query('SELECT name,sku,slug FROM products WHERE name IS NOT NULL');
      const preview = buildImportPreview(items, existing.rows);
      res.json({
        source: 'basalam', vendor: extracted.vendor, total: preview.length,
        booth_product_count: extracted.booth_product_count, truncated: extracted.truncated,
        variant_product_count: extracted.variant_product_count, detail_failures: extracted.detail_failures,
        imported_variant_count: items.reduce((sum, item) => sum + (item.variants?.length || 0), 0),
        ready_count: preview.filter(x => !x.duplicate && !x.possible_duplicate).length,
        duplicate_count: preview.filter(x => x.duplicate).length,
        review_required_count: preview.filter(x => !x.duplicate && x.possible_duplicate).length,
        items: preview, import_token: timestamp + '.' + signature
      });
    } catch (error) {
      res.status(error.status || 502).json({ error: error.message || 'دریافت محصولات غرفه باسلام ناموفق بود.' });
    }
  });

  router.post('/api/admin/product-imports/basalam/commit', ...access, async (req, res) => {
    const source = 'basalam';
    const rawItems = req.body?.items;
    const token = cleanText(req.body?.import_token, 200);
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > MAX_ITEMS || !token) {
      return res.status(400).json({ error: 'اطلاعات پیش‌نمایش باسلام معتبر نیست؛ دوباره لینک غرفه را بررسی کنید.' });
    }
    const parts = token.split('.');
    const timestamp = Number(parts[0]);
    const secret = process.env.JWT_SECRET;
    if (parts.length !== 2 || !Number.isSafeInteger(timestamp) || Date.now() - timestamp > 30 * 60 * 1000 ||
        timestamp > Date.now() + 60 * 1000 || !secret || secret.length < 32) {
      return res.status(400).json({ error: 'اعتبار پیش‌نمایش تمام شده است؛ دوباره محصولات را دریافت کنید.' });
    }
    const items = [];
    for (let i = 0; i < rawItems.length; i++) {
      const normalized = normalizeItem(rawItems[i], i);
      if (normalized.error) return res.status(400).json({ error: normalized.error });
      items.push(normalized.item);
    }
    const expected = crypto.createHmac('sha256', secret)
      .update(String(timestamp) + '.' + JSON.stringify(items)).digest();
    let received;
    try { received = Buffer.from(parts[1], 'hex'); } catch (_error) { received = Buffer.alloc(0); }
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
      return res.status(400).json({ error: 'اطلاعات محصولات بعد از پیش‌نمایش تغییر کرده است؛ دوباره دریافت کنید.' });
    }
    const edited = applyEditedItems(items, req.body?.edited_items);
    if (edited.error) return res.status(400).json({ error: edited.error });
    const finalItems = edited.items;
    const selectedRows = req.body?.selected_rows;
    if (selectedRows !== undefined && (!Array.isArray(selectedRows) || selectedRows.length < 1 ||
        selectedRows.length > items.length || selectedRows.some(row => !Number.isInteger(row) || row < 1 || row > items.length) ||
        new Set(selectedRows).size !== selectedRows.length)) {
      return res.status(400).json({ error: 'انتخاب محصولات معتبر نیست؛ دوباره پیش‌نمایش بگیرید.' });
    }
    const itemsToImport = selectedRows === undefined ? finalItems : selectedRows.map(row => finalItems[row - 1]);
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست؛ دوباره تلاش کنید.' }); }
    let inserted = 0, skipped = 0;
    try {
      await client.query('BEGIN');
      for (const item of itemsToImport) {
        const duplicate = await client.query(
          'SELECT id FROM products WHERE ($1::text IS NOT NULL AND sku=$1) OR slug=$2 LIMIT 1 FOR UPDATE',
          [item.sku, item.slug]
        );
        if (duplicate.rowCount) { skipped++; continue; }
        const result = await client.query(
          `INSERT INTO products (name,sku,slug,description,price_toman,stock_quantity,image_url,created_by)
           VALUES ($1,$2,$3,$4,$5,0,$6,$7) RETURNING id`,
          [item.name,item.sku,item.slug,item.description,item.price_toman,item.image_url,req.admin.sub]
        );
        for (const variant of item.variants || []) {
          const optionSignature = JSON.stringify(Object.fromEntries(Object.entries(variant.option_values).sort(([a],[b]) => a.localeCompare(b))));
          await client.query(
            `INSERT INTO product_variants
             (product_id,sku,option_values,option_signature,price_toman,stock_quantity,image_url)
             VALUES ($1,$2,$3::jsonb,$4,$5,0,$6)`,
            [result.rows[0].id,variant.sku,JSON.stringify(variant.option_values),optionSignature,variant.price_toman,variant.image_url]
          );
        }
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
        message: inserted + ' محصول از ' + itemsToImport.length + ' محصول انتخاب‌شده و ' + itemsToImport.reduce((sum, item) => sum + (item.variants?.length || 0), 0) + ' تنوع ثبت شد؛ ' + skipped + ' محصول تکراری نادیده گرفته شد. موجودی همه موارد جدید صفر است.' });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') return res.status(409).json({ error: 'به دلیل تداخل کد کالا یا شناسه نشانی، ثبت گروهی انجام نشد؛ هیچ تغییر نیمه‌کاره‌ای ذخیره نشد.' });
      res.status(500).json({ error: 'ثبت گروهی محصولات ناموفق بود.' });
    } finally { client.release(); }
  });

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
      const existing = await pool.query('SELECT name,sku,slug FROM products WHERE name IS NOT NULL');
      const preview = buildImportPreview(items, existing.rows);
      res.json({ source, total: preview.length, ready_count: preview.filter(x => !x.duplicate && !x.possible_duplicate).length,
        duplicate_count: preview.filter(x => x.duplicate).length,
        review_required_count: preview.filter(x => !x.duplicate && x.possible_duplicate).length, items: preview });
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
    const edited = applyEditedItems(items, req.body?.edited_items);
    if (edited.error) return res.status(400).json({ error: edited.error });
    const finalItems = edited.items;
    const selectedRows = req.body?.selected_rows;
    if (selectedRows !== undefined && (!Array.isArray(selectedRows) || selectedRows.length < 1 ||
        selectedRows.length > items.length || selectedRows.some(row => !Number.isInteger(row) || row < 1 || row > items.length) ||
        new Set(selectedRows).size !== selectedRows.length)) {
      return res.status(400).json({ error: 'انتخاب محصولات معتبر نیست؛ دوباره پیش‌نمایش بگیرید.' });
    }
    const itemsToImport = selectedRows === undefined ? finalItems : selectedRows.map(row => finalItems[row - 1]);
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست؛ دوباره تلاش کنید.' }); }
    let inserted = 0, skipped = 0;
    try {
      await client.query('BEGIN');
      for (const item of itemsToImport) {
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
        message: inserted + ' محصول از ' + itemsToImport.length + ' محصول انتخاب‌شده ثبت شد و ' + skipped + ' مورد تکراری نادیده گرفته شد.' });
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') return res.status(409).json({ error: 'به دلیل تداخل کد کالا یا شناسه نشانی، ثبت گروهی انجام نشد؛ هیچ تغییر نیمه‌کاره‌ای ذخیره نشد.' });
      res.status(500).json({ error: 'ثبت گروهی محصولات ناموفق بود.' });
    } finally { client.release(); }
  });

  return router;
}

module.exports = createProductImportsRouter;
module.exports.normalizeComparableName = normalizeComparableName;
module.exports.compareProductNames = compareProductNames;
module.exports.buildImportPreview = buildImportPreview;
