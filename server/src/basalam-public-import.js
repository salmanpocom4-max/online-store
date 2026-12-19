'use strict';

// Independent, read-only adapter for public Basalam booth catalog endpoints.
// Never fetches a user-supplied host: only fixed Basalam API hosts are contacted.
const CORE_HOST = 'core.basalam.com';
const SEARCH_HOST = 'services.basalam.com';
const MAX_PRODUCTS = 500;
const PAGE_SIZE = 30;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

function parseBoothUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); }
  catch (_error) { throw Object.assign(new Error('لینک غرفه معتبر نیست.'), { status: 400 }); }
  if (url.protocol !== 'https:' || !['basalam.com', 'www.basalam.com'].includes(url.hostname.toLowerCase()) ||
      url.username || url.password || url.port || url.search || url.hash) {
    throw Object.assign(new Error('فقط لینک عمومی مستقیم از دامنه basalam.com پذیرفته می‌شود.'), { status: 400 });
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 1 || !/^[a-z0-9][a-z0-9_-]{1,79}$/i.test(parts[0])) {
    throw Object.assign(new Error('نشانی باید لینک صفحه اصلی یک غرفه عمومی باسلام باشد.'), { status: 400 });
  }
  return parts[0].toLowerCase();
}

async function getJson(host, path, query = {}) {
  const url = new URL(path, 'https://' + host);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  const headers = {
    Accept: 'application/json',
    'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8',
    Origin: 'https://basalam.com',
    Referer: 'https://basalam.com/',
    'User-Agent': 'Mozilla/5.0 (compatible; OnlineStoreCatalogImporter/1.0)'
  };
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
        headers
      });
    } catch (error) {
      if (attempt === 2) throw Object.assign(new Error('ارتباط با سرویس باسلام برقرار نشد؛ بعداً دوباره تلاش کنید.'), { status: 502 });
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      const retryAfter = Number(response.headers.get('retry-after'));
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 5000) : 500 * (attempt + 1)));
      continue;
    }
    break;
  }
  if (!response || !response.ok) {
    const message = response.status === 403 ? 'باسلام دسترسی این درخواست را نپذیرفت.'
      : response.status === 429 ? 'باسلام تعداد درخواست‌ها را محدود کرده است؛ کمی بعد دوباره تلاش کنید.'
      : response.status >= 500 ? 'سرویس باسلام موقتاً پاسخ‌گو نیست.'
      : 'دریافت اطلاعات غرفه از باسلام ناموفق بود (HTTP ' + response.status + ').';
    throw Object.assign(new Error(message), { status: response.status === 429 ? 429 : 502 });
  }
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    throw Object.assign(new Error('پاسخ باسلام بیش از اندازه بزرگ بود و برای امنیت متوقف شد.'), { status: 502 });
  }
  const reader = response.body?.getReader();
  if (!reader) throw Object.assign(new Error('پاسخ باسلام خالی بود.'), { status: 502 });
  const chunks = [];
  let receivedBytes = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    receivedBytes += part.value.byteLength;
    if (receivedBytes > MAX_BODY_BYTES) {
      await reader.cancel();
      throw Object.assign(new Error('پاسخ باسلام بیش از اندازه بزرگ بود و برای امنیت متوقف شد.'), { status: 502 });
    }
    chunks.push(Buffer.from(part.value));
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(text); }
  catch (_error) { throw Object.assign(new Error('پاسخ باسلام در قالب اطلاعات قابل‌خواندن نبود.'), { status: 502 }); }
}

function toman(rial) {
  const value = Number(rial);
  return Number.isFinite(value) && value >= 0 ? Math.round(value / 10) : null;
}

function safeImage(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch (_error) { return null; }
}

// Basalam exposes product images in slightly different shapes between its
// search cards and detail responses. Inspect only known image-bearing fields.
function findImageUrl(value, depth = 0) {
  if (depth > 4 || value == null) return null;
  const direct = safeImage(value);
  if (direct) return direct;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findImageUrl(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object') return null;
  const fields = ['large', 'medium', 'original', 'original_url', 'url', 'src', 'image_url', 'imageUrl',
    'thumbnail', 'thumbnail_url', 'thumbnailUrl', 'photo', 'photo_url', 'photos', 'images', 'image',
    'cover', 'cover_image', 'picture', 'picture_url', 'main_image', 'mainImage', 'large_image',
    'medium_image', 'small_image', 'full', 'file', 'media'];
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(value, field)) {
      const found = findImageUrl(value[field], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function findImageUrls(value, depth = 0, output = []) {
  if (depth > 5 || value == null || output.length >= 30) return output;
  const direct = safeImage(value);
  if (direct) { if (!output.includes(direct)) output.push(direct); return output; }
  if (Array.isArray(value)) { for (const entry of value) findImageUrls(entry, depth + 1, output); return output; }
  if (typeof value !== 'object') return output;
  const fields = ['large','medium','original','original_url','url','src','image_url','imageUrl','thumbnail','thumbnail_url','thumbnailUrl','photo','photo_url','photos','images','image','cover','cover_image','picture','picture_url','main_image','mainImage','large_image','medium_image','small_image','full','file','media'];
  for (const field of fields) { if (Object.prototype.hasOwnProperty.call(value, field)) findImageUrls(value[field], depth + 1, output); if (output.length >= 30) break; }
  return output;
}

function mapProduct(detail, card) {
  const id = Number(detail?.id || card?.id);
  const name = String(detail?.title || card?.name || '').trim().slice(0, 240);
  const price = toman(detail?.price ?? card?.price);
  if (!Number.isSafeInteger(id) || id < 1 || !name || price === null) return null;
  const photos = Array.isArray(detail?.photos) ? detail.photos : [];
  const imageCandidates = [
    photos,
    detail?.images, detail?.image, detail?.photo, detail?.image_url, detail?.photo_url, detail?.thumbnail,
    card?.photos, card?.images, card?.image, card?.photo, card?.image_url, card?.photo_url,
    card?.thumbnail, card?.thumbnail_url, card?.picture
  ];
  const imageUrls = [...new Set(imageCandidates.flatMap(candidate => findImageUrls(candidate)))].slice(0, 30);
  const image = imageUrls[0] || imageCandidates.map(candidate => findImageUrl(candidate)).find(Boolean) || null;
  if (image && !imageUrls.includes(image)) imageUrls.unshift(image);
  const description = typeof detail?.description === 'string' ? detail.description.trim().slice(0, 1000) : '';
  const variants = (Array.isArray(detail?.variants) ? detail.variants : []).slice(0, 100).map((variant) => {
    const optionValues = {};
    for (const property of (Array.isArray(variant?.properties) ? variant.properties : [])) {
      const key = String(property?.property?.title || property?.property?.name || '').trim().slice(0, 100);
      const value = String(property?.value?.title || property?.value?.name || '').trim().slice(0, 160);
      if (key && value) optionValues[key] = value;
    }
    const variantId = Number(variant?.id);
    const variantPrice = variant?.price == null ? price : toman(variant.price);
    if (!Number.isSafeInteger(variantId) || variantId < 1 || !Object.keys(optionValues).length ||
        variantPrice === null || !Number.isSafeInteger(variantPrice)) return null;
    return {
      sku: 'basalam-' + id + '-v' + variantId,
      option_values: optionValues,
      price_toman: variantPrice,
      stock_quantity: 0,
      image_url: null
    };
  }).filter(Boolean);
  return {
    name,
    sku: 'basalam-' + id,
    slug: 'basalam-' + id,
    price_toman: price,
    stock_quantity: 0,
    description: description || null,
    image_url: image,
    image_urls: imageUrls,
    source_product_id: id,
    variant_count: variants.length,
    variants
  };
}

async function mapConcurrent(items, concurrency, fn) {
  const output = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      output[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return output;
}

async function fetchBasalamBooth(boothUrl, options = {}) {
  const identifier = parseBoothUrl(boothUrl);
  const vendor = await getJson(CORE_HOST, '/api_v2/vendor/identifier/' + encodeURIComponent(identifier));
  if (!vendor || String(vendor.identifier || '').toLowerCase() !== identifier) {
    throw Object.assign(new Error('غرفه عمومی با این نشانی پیدا نشد.'), { status: 404 });
  }

  const cards = [];
  const total = Math.max(0, Number(vendor.product_count) || 0);
  const requestedLimit = Number.isSafeInteger(options.limit) ? Math.min(MAX_PRODUCTS, Math.max(1, options.limit)) : MAX_PRODUCTS;
  const offset = Number.isSafeInteger(options.offset) ? Math.max(0, options.offset) : 0;
  const target = Math.min(Math.max(0, total - offset), requestedLimit);
  const seen = new Set();
  let start = offset;
  let searchTotal = null;
  let pageAttempts = 0;
  const maxPageAttempts = Math.ceil(requestedLimit / PAGE_SIZE) * 5;
  while (cards.length < target && pageAttempts < maxPageAttempts) {
    const requested = Math.min(PAGE_SIZE, target - cards.length);
    const page = await getJson(SEARCH_HOST, '/web/v1/search/product/search', {
      sort: 'newest',
      from: start,
      size: requested,
      'filters.vendorIdentifier': identifier
    });
    pageAttempts++;
    const rows = Array.isArray(page?.products) ? page.products : [];
    const count = Number(page?.meta?.count);
    if (Number.isSafeInteger(count) && count >= 0) searchTotal = count;
    for (const card of rows) {
      const id = Number(card?.id);
      if (Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        cards.push(card);
      }
    }
    // Basalam can remove duplicate hits from a page. Advance by the requested
    // window, then fetch the following rows to fill the missing slots.
    start += requested;
    if (!rows.length || (searchTotal !== null && start >= searchTotal)) break;
  }
  const unique = cards;

  let detailFailures = 0;
  const items = await mapConcurrent(unique, 2, async (card) => {
    try {
      const detail = await getJson(CORE_HOST, '/api_v2/product/' + Number(card.id));
      return mapProduct(detail, card);
    } catch (_error) {
      detailFailures++;
      return mapProduct(null, card);
    }
  });
  const validItems = items.filter(Boolean);
  return {
    vendor: {
      identifier,
      name: String(vendor.title || identifier).slice(0, 160),
      city: String(vendor.city?.title || '').slice(0, 100)
    },
    booth_product_count: total,
    // Cursor advancement must reflect consumed search slots, not only unique cards.
    // Basalam may return duplicate rows inside a page; counting those slots avoids
    // rescanning the same range or skipping products on the next import page.
    scanned_count: Math.min(Math.max(0, start - offset), Math.max(0, total - offset)),
    extracted_count: validItems.length,
    truncated: total > offset + target,
    variant_product_count: validItems.filter(item => item.variant_count > 0).length,
    detail_failures: detailFailures,
    items: validItems
  };
}

module.exports = { fetchBasalamBooth, parseBoothUrl, mapProduct, safeImage, findImageUrl, findImageUrls, getJson };
