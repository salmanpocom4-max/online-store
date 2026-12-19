const express = require('express');
const crypto = require('node:crypto');
const { fetchBasalamBooth } = require('./basalam-public-import');
const { buildImportPreview } = require('./product-name-matching');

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

function createProductImportsRouter({ pool, requireAdmin, allowRoles, fetchBooth = fetchBasalamBooth }) {
  const router = express.Router();
  const access = [requireAdmin, allowRoles('owner', 'manager', 'catalog')];

  router.get('/api/admin/product-imports/drafts', ...access, async (req, res) => {
    try {
      const result = await pool.query(
        'SELECT id,source,source_metadata,jsonb_array_length(items)::integer AS item_count,created_at,updated_at,expires_at FROM product_import_drafts WHERE admin_id=$1 AND expires_at>NOW() ORDER BY updated_at DESC LIMIT 50',
        [req.admin.sub]
      );
      res.json({ items: result.rows });
    } catch (_error) {
      res.status(500).json({ error: 'دریافت پیش‌نویس‌های ورود گروهی ناموفق بود.' });
    }
  });

  router.post('/api/admin/product-imports/drafts', ...access, async (req, res) => {
    const source = cleanText(req.body?.source, 30);
    const rawItems = req.body?.items;
    const token = cleanText(req.body?.import_token, 200);
    const rawSourceMetadata = req.body?.source_metadata;
    let sourceMetadata = {};
    if (source === 'basalam' && rawSourceMetadata !== undefined) {
      if (!rawSourceMetadata || typeof rawSourceMetadata !== 'object' || Array.isArray(rawSourceMetadata)) {
        return res.status(400).json({ error: 'اطلاعات ادامه دریافت باسلام معتبر نیست.' });
      }
      const boothUrl = cleanText(rawSourceMetadata.booth_url, 500);
      const offset = Number(rawSourceMetadata.offset);
      const nextOffset = rawSourceMetadata.next_offset == null ? null : Number(rawSourceMetadata.next_offset);
      const boothProductCount = Number(rawSourceMetadata.booth_product_count);
      if (!boothUrl || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000000 ||
          (nextOffset !== null && (!Number.isSafeInteger(nextOffset) || nextOffset <= offset || nextOffset > 10000000)) ||
          !Number.isSafeInteger(boothProductCount) || boothProductCount < offset || boothProductCount > 10000000 ||
          (nextOffset !== null && nextOffset > boothProductCount)) {
        return res.status(400).json({ error: 'اطلاعات صفحه غرفه باسلام معتبر نیست.' });
      }
      sourceMetadata = { booth_url: boothUrl, offset, next_offset: nextOffset, booth_product_count: boothProductCount };
    }
    if (!SOURCES.has(source) || !Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > MAX_ITEMS) {
      return res.status(400).json({ error: 'اطلاعات پیش‌نویس ورود گروهی معتبر نیست.' });
    }
    const items = [];
    for (let i = 0; i < rawItems.length; i++) {
      const normalized = normalizeItem(rawItems[i], i);
      if (normalized.error) return res.status(400).json({ error: normalized.error });
      items.push(normalized.item);
    }
    if (source === 'basalam') {
      const parts = token.split('.');
      const timestamp = Number(parts[0]);
      const secret = process.env.JWT_SECRET;
      if (parts.length !== 2 || !Number.isSafeInteger(timestamp) || Date.now() - timestamp > 30 * 60 * 1000 ||
          timestamp > Date.now() + 60 * 1000 || !secret || secret.length < 32) {
        return res.status(400).json({ error: 'اعتبار پیش‌نمایش باسلام تمام شده است؛ دوباره محصولات را دریافت کنید.' });
      }
      const expected = crypto.createHmac('sha256', secret)
        .update(String(timestamp) + '.' + JSON.stringify(items)).digest();
      let received;
      try { received = Buffer.from(parts[1], 'hex'); } catch (_error) { received = Buffer.alloc(0); }
      if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
        return res.status(400).json({ error: 'اطلاعات اولیه باسلام معتبر نیست؛ دوباره محصولات را دریافت کنید.' });
      }
    }
    const edited = applyEditedItems(items, req.body?.edited_items);
    if (edited.error) return res.status(400).json({ error: edited.error });
    const selectedRows = req.body?.selected_rows === undefined ? [] : req.body.selected_rows;
    if (!Array.isArray(selectedRows) || selectedRows.length > items.length ||
        selectedRows.some(row => !Number.isInteger(row) || row < 1 || row > items.length) ||
        new Set(selectedRows).size !== selectedRows.length) {
      return res.status(400).json({ error: 'انتخاب‌های پیش‌نویس معتبر نیستند.' });
    }
    try {
      const result = await pool.query(
        'INSERT INTO product_import_drafts (admin_id,source,items,draft_items,selected_rows,source_metadata) VALUES ($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb) RETURNING id,source,created_at,expires_at',
        [req.admin.sub, source, JSON.stringify(items), JSON.stringify(edited.items), JSON.stringify(selectedRows), JSON.stringify(sourceMetadata)]
      );
      res.status(201).json({ ok: true, draft: result.rows[0], message: 'پیش‌نویس ورود گروهی ذخیره شد؛ تا ۱۴ روز قابل بازیابی است.' });
    } catch (_error) {
      res.status(500).json({ error: 'ذخیره پیش‌نویس ورود گروهی ناموفق بود.' });
    }
  });

  router.get('/api/admin/product-imports/drafts/:id', ...access, async (req, res) => {
    const draftId = Number(req.params.id);
    if (!Number.isSafeInteger(draftId) || draftId < 1) return res.status(400).json({ error: 'شناسه پیش‌نویس معتبر نیست.' });
    try {
      const found = await pool.query(
        'SELECT id,source,items,draft_items,selected_rows,source_metadata,created_at,updated_at,expires_at FROM product_import_drafts WHERE id=$1 AND admin_id=$2 AND expires_at>NOW()',
        [draftId, req.admin.sub]
      );
      if (!found.rowCount) return res.status(404).json({ error: 'پیش‌نویس پیدا نشد یا مهلت آن تمام شده است.' });
      const draft = found.rows[0];
      if (!Array.isArray(draft.items) || !Array.isArray(draft.draft_items) || draft.items.length !== draft.draft_items.length) {
        return res.status(422).json({ error: 'اطلاعات ذخیره‌شده پیش‌نویس معتبر نیست.' });
      }
      const items = [], draftItems = [];
      for (let i = 0; i < draft.items.length; i++) {
        const original = normalizeItem(draft.items[i], i);
        const edited = normalizeItem(draft.draft_items[i], i);
        if (original.error || edited.error) return res.status(422).json({ error: 'اطلاعات یکی از محصولات پیش‌نویس معتبر نیست.' });
        items.push(original.item);
        draftItems.push(edited.item);
      }
      const existing = await pool.query('SELECT name,sku,slug FROM products WHERE name IS NOT NULL');
      const preview = buildImportPreview(items, existing.rows);
      const selectedRows = (Array.isArray(draft.selected_rows) ? draft.selected_rows : [])
        .filter(row => preview.some(item => item.row === row && !item.duplicate));
      let importToken = null;
      if (draft.source === 'basalam') {
        const timestamp = Date.now();
        const secret = process.env.JWT_SECRET;
        if (!secret || secret.length < 32) return res.status(503).json({ error: 'تنظیمات امنیتی ورود گروهی کامل نیست.' });
        const signature = crypto.createHmac('sha256', secret)
          .update(String(timestamp) + '.' + JSON.stringify(items)).digest('hex');
        importToken = timestamp + '.' + signature;
      }
      res.json({
        id: draft.id, source: draft.source, total: preview.length, items: preview,
        draft_items: draftItems, selected_rows: selectedRows,
        ready_count: preview.filter(x => !x.duplicate && !x.possible_duplicate).length,
        duplicate_count: preview.filter(x => x.duplicate).length,
        review_required_count: preview.filter(x => !x.duplicate && x.possible_duplicate).length,
        import_token: importToken, source_metadata: draft.source_metadata || {}, created_at: draft.created_at, expires_at: draft.expires_at
      });
    } catch (_error) {
      res.status(500).json({ error: 'بازیابی پیش‌نویس ورود گروهی ناموفق بود.' });
    }
  });

  router.delete('/api/admin/product-imports/drafts/:id', ...access, async (req, res) => {
    const draftId = Number(req.params.id);
    if (!Number.isSafeInteger(draftId) || draftId < 1) return res.status(400).json({ error: 'شناسه پیش‌نویس معتبر نیست.' });
    try {
      const result = await pool.query(
        'DELETE FROM product_import_drafts WHERE id=$1 AND admin_id=$2 RETURNING id',
        [draftId, req.admin.sub]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'پیش‌نویس پیدا نشد.' });
      res.json({ ok: true, message: 'پیش‌نویس انتخاب‌شده حذف شد.' });
    } catch (_error) {
      res.status(500).json({ error: 'حذف پیش‌نویس ناموفق بود.' });
    }
  });


  router.post('/api/admin/product-imports/basalam/preview', ...access, async (req, res) => {
    const boothUrl = cleanText(req.body?.booth_url, 500);
    const offset = req.body?.offset === undefined ? 0 : Number(req.body.offset);
    if (!boothUrl) return res.status(400).json({ error: 'لینک غرفه باسلام را وارد کنید.' });
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000000) {
      return res.status(400).json({ error: 'شماره صفحه محصولات معتبر نیست.' });
    }
    try {
      const extracted = await fetchBooth(boothUrl, { limit: MAX_ITEMS, offset });
      const items = [];
      for (let i = 0; i < extracted.items.length; i++) {
        const normalized = normalizeItem(extracted.items[i], i);
        if (!normalized.error) items.push(normalized.item);
      }
      const scannedCount = Number.isSafeInteger(extracted.scanned_count) ? extracted.scanned_count : extracted.items.length;
      if (!items.length && scannedCount <= 0) return res.status(422).json({ error: 'از این صفحه محصول قابل ورود پیدا نشد یا اطلاعات قیمت معتبر نبود.' });
      const nextOffset = Math.min(Math.max(0, Number(extracted.booth_product_count) || 0), offset + scannedCount);
      const hasMore = nextOffset < (Number(extracted.booth_product_count) || 0);
      const timestamp = Date.now();
      const secret = process.env.JWT_SECRET;
      if (!secret || secret.length < 32) return res.status(503).json({ error: 'تنظیمات امنیتی ورود گروهی کامل نیست.' });
      const signature = crypto.createHmac('sha256', secret)
        .update(String(timestamp) + '.' + JSON.stringify(items)).digest('hex');
      const existing = await pool.query('SELECT name,sku,slug FROM products WHERE name IS NOT NULL');
      const preview = buildImportPreview(items, existing.rows);
      res.json({
        source: 'basalam', vendor: extracted.vendor, total: preview.length,
        booth_product_count: extracted.booth_product_count, offset, scanned_count: scannedCount,
        next_offset: hasMore ? nextOffset : null, has_more: hasMore, truncated: hasMore,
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
    const selectedEntries = selectedRows === undefined
      ? finalItems.map((item, index) => ({ item, row: index + 1 }))
      : selectedRows.map(row => ({ item: finalItems[row - 1], row }));
    if (source === 'basalam' && selectedEntries.some(entry => !entry.item.image_url)) {
      return res.status(422).json({ error: 'برای ثبت محصول باسلام، تصویر الزامی است. محصول بدون تصویر وارد نمی‌شود؛ دوباره دریافت کنید تا تصویر از باسلام بازیابی شود.' });
    }
    const itemsToImport = selectedEntries.map(entry => entry.item);
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست؛ دوباره تلاش کنید.' }); }
    let inserted = 0, skipped = 0;
    const importedRows = [], skippedRows = [];
    try {
      await client.query('BEGIN');
      for (const { item, row } of selectedEntries) {
        const duplicate = await client.query(
          'SELECT id FROM products WHERE ($1::text IS NOT NULL AND sku=$1) OR slug=$2 LIMIT 1 FOR UPDATE',
          [item.sku, item.slug]
        );
        if (duplicate.rowCount) { skipped++; skippedRows.push({ row, name: item.name, sku: item.sku, reason: 'duplicate' }); continue; }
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
        importedRows.push({ row, name: item.name, sku: item.sku, variant_count: (item.variants || []).length });
      }
      await client.query('COMMIT');
      res.status(201).json({ ok:true, imported_count:inserted, skipped_count:skipped,
        report: { selected_count: itemsToImport.length, imported: importedRows, skipped: skippedRows },
        message: inserted + ' محصول از ' + itemsToImport.length + ' محصول انتخاب‌شده و ' + importedRows.reduce((sum, item) => sum + item.variant_count, 0) + ' تنوع ثبت شد؛ ' + skipped + ' محصول تکراری نادیده گرفته شد. موجودی همه موارد جدید صفر است.' });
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
    const selectedEntries = selectedRows === undefined
      ? finalItems.map((item, index) => ({ item, row: index + 1 }))
      : selectedRows.map(row => ({ item: finalItems[row - 1], row }));
    const itemsToImport = selectedEntries.map(entry => entry.item);
    let client;
    try { client = await pool.connect(); }
    catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست؛ دوباره تلاش کنید.' }); }
    let inserted = 0, skipped = 0;
    const importedRows = [], skippedRows = [];
    try {
      await client.query('BEGIN');
      for (const { item, row } of selectedEntries) {
        const duplicate = await client.query(
          'SELECT id FROM products WHERE ($1::text IS NOT NULL AND sku=$1) OR slug=$2 LIMIT 1 FOR UPDATE',
          [item.sku, item.slug]
        );
        if (duplicate.rowCount) { skipped++; skippedRows.push({ row, name: item.name, sku: item.sku, reason: 'duplicate' }); continue; }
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
        importedRows.push({ row, name: item.name, sku: item.sku, variant_count: 0 });
      }
      await client.query('COMMIT');
      res.status(201).json({ ok:true, imported_count:inserted, skipped_count:skipped,
        report: { selected_count: itemsToImport.length, imported: importedRows, skipped: skippedRows },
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
