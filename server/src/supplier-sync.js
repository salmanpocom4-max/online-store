'use strict';

const { fetchBasalamBooth, parseBoothUrl } = require('./basalam-public-import');

const WORKER_LOCK_ID = 731904211;
const PAGE_SIZE = 500;
const MAX_PRODUCTS_PER_SYNC = 5000;
const ALLOWED_INTERVALS = new Set([60, 360, 720, 1440]);

function safeMarkup(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 200
    ? number : null;
}

function sellingPrice(sourcePrice, markupPercent) {
  const price = Number(sourcePrice);
  const markup = Number(markupPercent);
  if (!Number.isSafeInteger(price) || price < 0 || !Number.isFinite(markup) || markup < 0 || markup > 200) {
    throw new Error('قیمت یا ضریب افزایش معتبر نیست.');
  }
  const result = Math.round(price * (100 + markup) / 100);
  if (!Number.isSafeInteger(result)) throw new Error('قیمت محاسبه‌شده از حد مجاز بیشتر است.');
  return result;
}

async function syncConnection(pool, connection, fetchBooth = fetchBasalamBooth) {
  let startOffset = Number.isSafeInteger(Number(connection.next_offset)) && Number(connection.next_offset) >= 0
    ? Number(connection.next_offset) : 0;
  let firstPage = await fetchBooth(connection.booth_url, { limit: PAGE_SIZE, offset: startOffset });
  const totalProducts = Math.max(0, Number(firstPage.booth_product_count) || 0);
  // If the booth catalog shrank below the saved cursor, restart from its first page.
  if (startOffset >= totalProducts && startOffset !== 0) {
    startOffset = 0;
    firstPage = await fetchBooth(connection.booth_url, { limit: PAGE_SIZE, offset: 0 });
  }
  const extracted = { ...firstPage, items: [...(firstPage.items || [])] };
  let scannedCount = Number.isSafeInteger(firstPage.scanned_count)
    ? firstPage.scanned_count : extracted.items.length;
  const targetToFetch = Math.min(Math.max(0, totalProducts - startOffset), MAX_PRODUCTS_PER_SYNC);
  for (let offset = startOffset + PAGE_SIZE; offset < startOffset + targetToFetch; offset += PAGE_SIZE) {
    const page = await fetchBooth(connection.booth_url, { limit: PAGE_SIZE, offset });
    extracted.items.push(...(page.items || []));
    scannedCount += Number.isSafeInteger(page.scanned_count) ? page.scanned_count : (page.items || []).length;
    if (!page.items?.length) break;
  }
  if (!Array.isArray(extracted.items) || !extracted.items.length || scannedCount <= 0) {
    throw new Error('از غرفه محصول قابل‌به‌روزرسانی دریافت نشد.');
  }
  const nextOffsetValue = Math.min(totalProducts, startOffset + scannedCount);
  const nextOffset = nextOffsetValue >= totalProducts ? 0 : nextOffsetValue;
  extracted.truncated = nextOffset > 0;
  const client = await pool.connect();
  let created = 0, updated = 0, unchanged = 0, variantsUpdated = 0;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1,$2::integer)', [WORKER_LOCK_ID, Number(connection.id)]);
    for (const item of extracted.items) {
      const sourceId = String(item.source_product_id || '');
      if (!/^\d{1,20}$/.test(sourceId)) { unchanged++; continue; }
      const price = sellingPrice(item.price_toman, connection.markup_percent);
      let link = await client.query(
        'SELECT product_id FROM supplier_sync_products WHERE connection_id=$1 AND source_product_id=$2 FOR UPDATE',
        [connection.id, sourceId]
      );
      let productId = link.rows[0]?.product_id;
      let wasCreated = false;
      if (!productId) {
        const existing = await client.query(
          'SELECT id FROM products WHERE sku=$1 OR slug=$2 FOR UPDATE',
          [item.sku, item.slug]
        );
        if (existing.rows.length > 1) {
          throw new Error('تطابق کد کالا و شناسه نشانی به بیش از یک محصول رسید؛ برای جلوگیری از تغییر محصول اشتباه، همگام‌سازی متوقف شد.');
        }
        if (existing.rowCount) {
          productId = existing.rows[0].id;
          await client.query(
            'INSERT INTO supplier_sync_products (connection_id,source_product_id,product_id) VALUES ($1,$2,$3) ON CONFLICT (connection_id,source_product_id) DO UPDATE SET product_id=EXCLUDED.product_id',
            [connection.id, sourceId, productId]
          );
        } else {
          const inserted = await client.query(
            `INSERT INTO products (name,sku,slug,description,price_toman,stock_quantity,image_url,created_by)
             VALUES ($1,$2,$3,$4,$5,0,$6,$7) RETURNING id`,
            [item.name,item.sku,item.slug,item.description,price,item.image_url,connection.created_by]
          );
          productId = inserted.rows[0].id;
          await client.query(
            'INSERT INTO supplier_sync_products (connection_id,source_product_id,product_id) VALUES ($1,$2,$3)',
            [connection.id, sourceId, productId]
          );
          created++;
          wasCreated = true;
        }
      }
      const product = await client.query('SELECT id FROM products WHERE id=$1 FOR UPDATE', [productId]);
      if (!product.rowCount) { unchanged++; continue; }
      const priceUpdate = await client.query(
        'UPDATE products SET price_toman=$1,updated_at=NOW() WHERE id=$2 AND price_toman IS DISTINCT FROM $1 RETURNING id',
        [price, productId]
      );
      if (priceUpdate.rowCount && !wasCreated) updated++;
      else if (!priceUpdate.rowCount) unchanged++;
      for (const variant of item.variants || []) {
        const variantPrice = sellingPrice(variant.price_toman, connection.markup_percent);
        const optionSignature = JSON.stringify(Object.fromEntries(Object.entries(variant.option_values || {}).sort(([a],[b]) => a.localeCompare(b))));
        const variantResult = await client.query(
          `INSERT INTO product_variants (product_id,sku,option_values,option_signature,price_toman,stock_quantity,image_url)
           VALUES ($1,$2,$3::jsonb,$4,$5,0,$6)
           ON CONFLICT (sku) DO UPDATE SET price_toman=EXCLUDED.price_toman,updated_at=NOW()
           WHERE product_variants.product_id=EXCLUDED.product_id
             AND product_variants.price_toman IS DISTINCT FROM EXCLUDED.price_toman
           RETURNING id`,
          [productId,variant.sku,JSON.stringify(variant.option_values),optionSignature,variantPrice,variant.image_url]
        );
        if (variantResult.rowCount) variantsUpdated++;
      }
    }
    await client.query(
      `UPDATE supplier_sync_connections
       SET booth_name=$3,next_offset=$4,last_synced_at=NOW(),
           next_sync_at=CASE WHEN $4>0 THEN NOW() + INTERVAL '1 minute'
                             ELSE NOW() + (interval_minutes * INTERVAL '1 minute') END,
           last_status='success',last_error=NULL,last_product_count=$2,
           updated_at=NOW()
       WHERE id=$1`,
      [connection.id, extracted.items.length, extracted.vendor?.name || connection.booth_identifier, nextOffset]
    );
    await client.query('COMMIT');
    return { created, updated, unchanged, variants_updated: variantsUpdated, fetched: extracted.items.length, total_products: totalProducts, next_offset: nextOffset, truncated: extracted.truncated };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function createSupplierSyncRouter({ pool, requireAdmin, allowRoles }) {
  const express = require('express');
  const router = express.Router();
  const access = [requireAdmin, allowRoles('owner', 'manager', 'catalog')];

  router.get('/api/admin/supplier-sync/connections', ...access, async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT id,source,booth_url,booth_name,markup_percent,interval_minutes,is_active,
                last_synced_at,next_sync_at,last_status,last_error,last_product_count,created_at
         FROM supplier_sync_connections ORDER BY created_at DESC`
      );
      res.json({ items: result.rows });
    } catch (_error) {
      res.status(503).json({ error: 'بخش اتصال تأمین‌کنندگان آماده نیست؛ ساختار پایگاه داده باید به‌روزرسانی شود.' });
    }
  });

  router.post('/api/admin/supplier-sync/connections', ...access, async (req, res) => {
    const boothUrl = typeof req.body?.booth_url === 'string' ? req.body.booth_url.trim() : '';
    const markup = safeMarkup(req.body?.markup_percent ?? 15);
    const interval = Number(req.body?.interval_minutes ?? 360);
    if (!boothUrl || markup === null || !ALLOWED_INTERVALS.has(interval)) {
      return res.status(400).json({ error: 'لینک غرفه، ضریب بین صفر تا ۲۰۰ درصد و فاصله زمانی معتبر وارد کنید.' });
    }
    let identifier;
    try { identifier = parseBoothUrl(boothUrl); }
    catch (error) { return res.status(error.status || 400).json({ error: error.message }); }
    try {
      const result = await pool.query(
        `INSERT INTO supplier_sync_connections
         (source,booth_url,booth_identifier,markup_percent,interval_minutes,created_by,next_sync_at)
         VALUES ('basalam',$1,$2,$3,$4,$5,NOW())
         RETURNING id,source,booth_url,markup_percent,interval_minutes,is_active,next_sync_at,last_status`,
        [boothUrl,identifier,markup,interval,req.admin.sub]
      );
      res.status(201).json({ item: result.rows[0], message: 'اتصال ساخته شد؛ اولین همگام‌سازی در نوبت بعدی آغاز می‌شود.' });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'این غرفه قبلاً به فهرست اتصال‌ها اضافه شده است.' });
      res.status(503).json({ error: 'ثبت اتصال انجام نشد؛ ساختار پایگاه داده را بررسی کنید.' });
    }
  });

  router.patch('/api/admin/supplier-sync/connections/:id', ...access, async (req, res) => {
    if (!/^\d+$/.test(String(req.params.id)) || Number(req.params.id) < 1) return res.status(400).json({ error: 'شناسه اتصال معتبر نیست.' });
    const keys = [];
    const values = [];
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'markup_percent')) {
      const value = safeMarkup(req.body.markup_percent);
      if (value === null) return res.status(400).json({ error: 'ضریب افزایش باید بین صفر تا ۲۰۰ درصد باشد.' });
      keys.push('markup_percent'); values.push(value);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'interval_minutes')) {
      const value = Number(req.body.interval_minutes);
      if (!ALLOWED_INTERVALS.has(value)) return res.status(400).json({ error: 'فاصله بررسی معتبر نیست.' });
      keys.push('interval_minutes'); values.push(value);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'is_active')) {
      if (typeof req.body.is_active !== 'boolean') return res.status(400).json({ error: 'وضعیت اتصال معتبر نیست.' });
      keys.push('is_active'); values.push(req.body.is_active);
      if (req.body.is_active) keys.push("next_sync_at=NOW()");
    }
    if (!keys.length) return res.status(400).json({ error: 'تغییری برای ذخیره ارسال نشده است.' });
    try {
      const assignments = keys.map((key, index) => key.includes('=') ? key : key + '=$' + (index + 1));
      values.push(req.params.id);
      const result = await pool.query(
        'UPDATE supplier_sync_connections SET ' + assignments.join(',') + ',updated_at=NOW() WHERE id=$' + values.length +
        ' RETURNING id,markup_percent,interval_minutes,is_active,next_sync_at,last_status',
        values
      );
      if (!result.rowCount) return res.status(404).json({ error: 'اتصال پیدا نشد.' });
      res.json({ item: result.rows[0], message: 'تنظیمات اتصال ذخیره شد.' });
    } catch (_error) {
      res.status(503).json({ error: 'ذخیره تنظیمات اتصال ناموفق بود.' });
    }
  });

  router.post('/api/admin/supplier-sync/connections/:id/sync-now', ...access, async (req, res) => {
    if (!/^\d+$/.test(String(req.params.id)) || Number(req.params.id) < 1) return res.status(400).json({ error: 'شناسه اتصال معتبر نیست.' });
    try {
      const found = await pool.query('SELECT * FROM supplier_sync_connections WHERE id=$1', [req.params.id]);
      if (!found.rowCount) return res.status(404).json({ error: 'اتصال پیدا نشد.' });
      const result = await syncConnection(pool, found.rows[0]);
      res.json({ ok: true, result, message: 'همگام‌سازی انجام شد.' });
    } catch (error) {
      await pool.query(
        "UPDATE supplier_sync_connections SET last_status='failed',last_error=$2,updated_at=NOW() WHERE id=$1",
        [req.params.id, String(error.message || 'خطای نامشخص').slice(0, 500)]
      ).catch(() => {});
      res.status(502).json({ error: error.message || 'همگام‌سازی ناموفق بود.' });
    }
  });

  router.delete('/api/admin/supplier-sync/connections/:id', ...access, async (req, res) => {
    if (!/^\d+$/.test(String(req.params.id)) || Number(req.params.id) < 1) return res.status(400).json({ error: 'شناسه اتصال معتبر نیست.' });
    try {
      const result = await pool.query('DELETE FROM supplier_sync_connections WHERE id=$1 RETURNING id', [req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: 'اتصال پیدا نشد.' });
      res.json({ ok: true, message: 'اتصال قطع شد؛ محصولات ثبت‌شده و موجودی فروشگاه حذف یا تغییر نکردند.' });
    } catch (_error) {
      res.status(503).json({ error: 'قطع اتصال ناموفق بود.' });
    }
  });

  return router;
}

async function runDueSupplierSyncs(pool) {
  const lock = await pool.connect();
  try {
    const acquired = await lock.query('SELECT pg_try_advisory_lock($1) AS locked', [WORKER_LOCK_ID]);
    if (!acquired.rows[0]?.locked) return;
    const due = await lock.query(
      "SELECT * FROM supplier_sync_connections WHERE is_active=TRUE AND next_sync_at<=NOW() ORDER BY next_sync_at LIMIT 5"
    );
    for (const connection of due.rows) {
      try {
        await syncConnection(pool, connection);
      } catch (error) {
        await pool.query(
          "UPDATE supplier_sync_connections SET last_status='failed',last_error=$2,next_sync_at=NOW() + INTERVAL '30 minutes',updated_at=NOW() WHERE id=$1",
          [connection.id, String(error.message || 'خطای نامشخص').slice(0, 500)]
        );
      }
    }
  } finally {
    await lock.query('SELECT pg_advisory_unlock($1)', [WORKER_LOCK_ID]).catch(() => {});
    lock.release();
  }
}

function startSupplierSyncWorker(pool) {
  if (process.env.SUPPLIER_SYNC_ENABLED === 'false') return null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runDueSupplierSyncs(pool); }
    catch (error) { console.error('Supplier sync worker error:', error.message); }
    finally { running = false; }
  };
  const timer = setInterval(tick, 60 * 1000);
  timer.unref?.();
  setTimeout(tick, 5000).unref?.();
  return timer;
}

module.exports = { createSupplierSyncRouter, startSupplierSyncWorker, sellingPrice, syncConnection };
