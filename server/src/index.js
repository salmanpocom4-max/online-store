require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('node:path');
const { pool } = require('./pool');
const createCatalogExtraRouter = require('./catalog-extra');
const createOperationsRouter = require('./operations-extra');
const createGrowthRouter = require('./growth');
const createGrowthAdminRouter = require('./growth-admin');
const createVariantsRouter = require('./variants');
const createProductDetailRouter = require('./product-detail');
const createProductDetailAdminRouter = require('./product-detail-admin');
const createSearchRouter = require('./search');
const createCustomerCommerceRouter = require('./customer-commerce');
const createShippingQuotesRouter = require('./shipping-quotes');
const createAnalyticsAdminRouter = require('./analytics-admin');

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map(v => v.trim()) : false
}));
app.use(express.json({ limit: '100kb' }));
const productImageUploadDir = process.env.PRODUCT_IMAGE_UPLOAD_DIR || path.resolve(__dirname, '../uploads/products');
require('node:fs').mkdirSync(productImageUploadDir, { recursive: true });
app.use('/uploads/products', express.static(productImageUploadDir, { fallthrough: false, index: false, maxAge: '7d', immutable: true, setHeaders: res => res.setHeader('X-Content-Type-Options', 'nosniff') }));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد تلاش‌های ورود بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' }
});

async function requireAdmin(req, res, next) {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    return res.status(503).json({ error: 'تنظیمات امنیتی ورود مدیر کامل نشده است.' });
  }
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'ابتدا وارد حساب مدیر شوید.' });
  let payload;
  try {
    payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'online-store-api', audience: 'online-store-admin' });
  } catch (_error) {
    return res.status(401).json({ error: 'نشست ورود معتبر نیست؛ دوباره وارد شوید.' });
  }

  if (!payload || !validPositiveId(payload.sub)) {
    return res.status(401).json({ error: 'نشست ورود معتبر نیست؛ دوباره وارد شوید.' });
  }

  try {
    // Re-check the account on every request so disabled admins and changed roles
    // lose access immediately, even if an older JWT has not expired yet.
    const result = await pool.query(
      'SELECT id, full_name, role FROM admins WHERE id=$1 AND is_active=TRUE LIMIT 1',
      [payload.sub]
    );
    const admin = result.rows[0];
    if (!admin) return res.status(401).json({ error: 'حساب مدیر غیرفعال شده است؛ دوباره وارد شوید.' });
    req.admin = { sub: String(admin.id), name: admin.full_name, role: admin.role };
    return next();
  } catch (_error) {
    return res.status(503).json({ error: 'بررسی دسترسی مدیر موقتاً در دسترس نیست.' });
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.admin || !roles.includes(req.admin.role)) {
      return res.status(403).json({ error: 'شما اجازه انجام این کار را ندارید.' });
    }
    return next();
  };
}

function validPositiveId(value) {
  return /^\d+$/.test(String(value)) && Number(value) > 0;
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, service: 'online-store-api', database: 'connected' });
  } catch (_error) {
    res.status(503).json({ ok: false, service: 'online-store-api', database: 'unavailable' });
  }
});

app.post('/api/admin/login', loginLimiter, async (req, res) => {
  const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!/^\+?[0-9]{10,15}$/.test(phone) || password.length < 1 || password.length > 200) {
    return res.status(400).json({ error: 'شماره موبایل یا رمز عبور معتبر نیست.' });
  }
  try {
    const result = await pool.query(
      'SELECT id, full_name, phone, password_hash, role FROM admins WHERE phone = $1 AND is_active = TRUE LIMIT 1',
      [phone]
    );
    const admin = result.rows[0];
    const valid = admin ? await bcrypt.compare(password, admin.password_hash) : false;
    if (!valid) return res.status(401).json({ error: 'شماره موبایل یا رمز عبور اشتباه است.' });
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) {
      return res.status(503).json({ error: 'تنظیمات امنیتی ورود مدیر کامل نشده است.' });
    }
    const token = jwt.sign(
      { sub: String(admin.id), name: admin.full_name, role: admin.role },
      secret,
      { algorithm: 'HS256', expiresIn: '2h', issuer: 'online-store-api', audience: 'online-store-admin' }
    );
    res.json({ token, token_type: 'Bearer', expires_in: 7200, admin: { id: admin.id, full_name: admin.full_name, phone: admin.phone, role: admin.role } });
  } catch (_error) {
    res.status(500).json({ error: 'ورود مدیر با خطا روبه‌رو شد.' });
  }
});

app.get('/api/categories', async (_req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, parent_id, name, slug, description FROM categories WHERE is_active = TRUE ORDER BY sort_order, name'
    );
    res.json({ items: result.rows });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت دسته‌بندی‌ها با خطا روبه‌رو شد.' });
  }
});


function validateCategory(body, partial = false) {
  if (!partial && (typeof body.name !== 'string' || !body.name.trim() || typeof body.slug !== 'string' || !body.slug.trim())) return 'نام و شناسه نشانی دسته‌بندی الزامی است.';
  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 120)) return 'نام دسته‌بندی معتبر نیست.';
  if (body.slug !== undefined && (typeof body.slug !== 'string' || !/^[a-zA-Z0-9\u0600-\u06FF_-]{1,160}$/.test(body.slug))) return 'شناسه نشانی دسته‌بندی معتبر نیست.';
  if (body.parent_id !== undefined && body.parent_id !== null && !validPositiveId(body.parent_id)) return 'دسته‌بندی والد معتبر نیست.';
  if (body.description !== undefined && body.description !== null && typeof body.description !== 'string') return 'توضیحات دسته‌بندی معتبر نیست.';
  if (body.sort_order !== undefined && (!Number.isInteger(body.sort_order) || body.sort_order < 0 || body.sort_order > 100000)) return 'ترتیب نمایش معتبر نیست.';
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') return 'وضعیت فعال بودن معتبر نیست.';
  return null;
}

app.get('/api/admin/categories', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c.parent_id, c.name, c.slug, c.description, c.is_active, c.sort_order,
              (SELECT COUNT(*)::integer FROM products p WHERE p.category_id=c.id) AS product_count
       FROM categories c ORDER BY c.sort_order, c.name`
    );
    res.json({ items: result.rows });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت دسته‌بندی‌ها ناموفق بود.' });
  }
});

app.post('/api/admin/categories', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  const error = validateCategory(req.body);
  if (error) return res.status(400).json({ error });
  try {
    if (req.body.parent_id) {
      const parent = await pool.query('SELECT id FROM categories WHERE id=$1 AND is_active=TRUE', [req.body.parent_id]);
      if (!parent.rowCount) return res.status(400).json({ error: 'دسته‌بندی والد فعال پیدا نشد.' });
    }
    const b = req.body;
    const result = await pool.query(
      `INSERT INTO categories (parent_id,name,slug,description,sort_order)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id,parent_id,name,slug,description,is_active,sort_order`,
      [b.parent_id || null, b.name.trim(), b.slug.trim(), b.description || null, b.sort_order ?? 0]
    );
    res.status(201).json({ item: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'این شناسه نشانی قبلاً استفاده شده است.' });
    if (error.code === '23503') return res.status(400).json({ error: 'دسته‌بندی والد معتبر نیست.' });
    res.status(500).json({ error: 'ثبت دسته‌بندی ناموفق بود.' });
  }
});

app.patch('/api/admin/categories/:id', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه دسته‌بندی معتبر نیست.' });
  const error = validateCategory(req.body, true);
  if (error) return res.status(400).json({ error });
  const keys = ['parent_id','name','slug','description','sort_order','is_active'].filter(key => Object.prototype.hasOwnProperty.call(req.body, key));
  if (!keys.length) return res.status(400).json({ error: 'موردی برای ویرایش ارسال نشده است.' });
  try {
    const id = req.params.id;
    if (req.body.parent_id !== undefined && req.body.parent_id !== null) {
      if (String(req.body.parent_id) === String(id)) return res.status(400).json({ error: 'یک دسته‌بندی نمی‌تواند والد خودش باشد.' });
      const parent = await pool.query(
        `WITH RECURSIVE descendants(id) AS (
           SELECT id FROM categories WHERE parent_id=$1
           UNION ALL
           SELECT c.id FROM categories c JOIN descendants d ON c.parent_id=d.id
         ) SELECT id FROM descendants WHERE id=$2 LIMIT 1`,
        [id, req.body.parent_id]
      );
      if (parent.rowCount) return res.status(400).json({ error: 'انتخاب این والد باعث ایجاد چرخه در دسته‌بندی‌ها می‌شود.' });
      const activeParent = await pool.query('SELECT id FROM categories WHERE id=$1 AND is_active=TRUE', [req.body.parent_id]);
      if (!activeParent.rowCount) return res.status(400).json({ error: 'دسته‌بندی والد فعال پیدا نشد.' });
    }
    const values = keys.map(key => key === 'name' || key === 'slug' ? req.body[key].trim() : req.body[key]);
    const assignments = keys.map((key, i) => `${key}=${i + 1}`);
    assignments.push('updated_at=NOW()');
    values.push(id);
    const result = await pool.query(
      `UPDATE categories SET ${assignments.join(', ')} WHERE id=${values.length}
       RETURNING id,parent_id,name,slug,description,is_active,sort_order`,
      values
    );
    if (!result.rowCount) return res.status(404).json({ error: 'دسته‌بندی پیدا نشد.' });
    res.json({ item: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'این شناسه نشانی قبلاً استفاده شده است.' });
    if (error.code === '23503') return res.status(400).json({ error: 'دسته‌بندی والد معتبر نیست.' });
    res.status(500).json({ error: 'ویرایش دسته‌بندی ناموفق بود.' });
  }
});

app.delete('/api/admin/categories/:id', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه دسته‌بندی معتبر نیست.' });
  try {
    const result = await pool.query(
      `WITH RECURSIVE category_tree(id) AS (
         SELECT id FROM categories WHERE id=$1 AND is_active=TRUE
         UNION ALL
         SELECT child.id FROM categories child
         JOIN category_tree parent ON child.parent_id=parent.id
         WHERE child.is_active=TRUE
       ),
       deactivated AS (
         UPDATE categories SET is_active=FALSE, updated_at=NOW()
         WHERE id IN (SELECT id FROM category_tree) AND is_active=TRUE
         RETURNING id
       )
       SELECT COUNT(*)::integer AS deactivated_count FROM deactivated`,
      [req.params.id]
    );
    const deactivatedCount = result.rows[0].deactivated_count;
    if (!deactivatedCount) return res.status(404).json({ error: 'دسته‌بندی فعال پیدا نشد.' });
    res.json({
      ok: true,
      deactivated_count: deactivatedCount,
      message: 'دسته‌بندی و زیردسته‌های فعال آن غیرفعال شدند؛ محصولات و سوابق حذف نشدند.'
    });
  } catch (_error) {
    res.status(500).json({ error: 'غیرفعال‌سازی دسته‌بندی ناموفق بود.' });
  }
});

app.get('/api/products', async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 24, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const categoryRaw = req.query.category;
  const categoryId = categoryRaw === undefined ? null : Number(categoryRaw);
  const brandRaw = req.query.brand_id;
  const brandId = brandRaw === undefined ? null : Number(brandRaw);
  const minPrice = req.query.min_price === undefined ? null : Number(req.query.min_price);
  const maxPrice = req.query.max_price === undefined ? null : Number(req.query.max_price);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).replace(/[يى]/g,'ی').replace(/ك/g,'ک') : '';
  const model = typeof req.query.model === 'string' ? req.query.model.trim().slice(0,100) : '';
  const country = typeof req.query.country === 'string' ? req.query.country.trim().slice(0,100) : '';
  const inStock = req.query.in_stock === 'true' ? true : req.query.in_stock === 'false' ? false : null;
  const sort = ['price_asc','price_desc','popular','newest','name_asc'].includes(req.query.sort) ? req.query.sort : 'newest';
  if (categoryRaw !== undefined && (typeof categoryRaw !== 'string' || !/^[1-9]\\d*$/.test(categoryRaw) || !Number.isSafeInteger(categoryId)))
    return res.status(400).json({ error: 'شناسه دسته‌بندی معتبر نیست.' });
  if (brandRaw !== undefined && (typeof brandRaw !== 'string' || !/^[1-9]\\d*$/.test(brandRaw) || !Number.isSafeInteger(brandId)))
    return res.status(400).json({ error: 'شناسه برند معتبر نیست.' });
  if ((minPrice !== null && (!Number.isSafeInteger(minPrice) || minPrice < 0)) ||
      (maxPrice !== null && (!Number.isSafeInteger(maxPrice) || maxPrice < 0)) ||
      (minPrice !== null && maxPrice !== null && minPrice > maxPrice))
    return res.status(400).json({ error: 'محدوده قیمت معتبر نیست.' });
  if (req.query.in_stock !== undefined && !['true','false'].includes(req.query.in_stock))
    return res.status(400).json({ error: 'فیلتر موجودی معتبر نیست.' });
  try {
    const result = await pool.query(
      `WITH catalog AS (
         SELECT p.id,p.sku,p.name,p.slug,p.description,p.price_toman,p.stock_quantity,
                p.image_url,p.country_of_origin,p.created_at,
                c.id AS category_id,c.name AS category_name,
                b.id AS brand_id,b.name AS brand_name,
                COALESCE((SELECT MIN(v.price_toman) FROM product_variants v
                          WHERE v.product_id=p.id AND v.is_active=TRUE),p.price_toman) AS effective_price_toman,
                CASE WHEN EXISTS (SELECT 1 FROM product_variants v
                                  WHERE v.product_id=p.id AND v.is_active=TRUE)
                     THEN EXISTS (SELECT 1 FROM product_variants v
                                  WHERE v.product_id=p.id AND v.is_active=TRUE AND v.stock_quantity>0)
                     ELSE p.stock_quantity>0 END AS has_stock,
                COALESCE((SELECT SUM(oi.quantity)::bigint FROM order_items oi
                          JOIN orders o ON o.id=oi.order_id
                          WHERE oi.product_id=p.id AND o.status IN ('paid','preparing','shipped','delivered')),0) AS popularity,
                GREATEST(similarity(lower(p.name),lower($1)),
                         similarity(lower(COALESCE(p.sku,'')),lower($1)),
                         similarity(lower(COALESCE(b.name,'')),lower($1))) AS search_score
         FROM products p
         LEFT JOIN categories c ON c.id=p.category_id
         LEFT JOIN brands b ON b.id=p.brand_id
         WHERE p.is_active=TRUE
       ),
       filtered AS (
         SELECT x.* FROM catalog x
         WHERE ($2::bigint IS NULL OR x.category_id=$2)
           AND ($3::bigint IS NULL OR x.brand_id=$3)
           AND ($4::bigint IS NULL OR x.effective_price_toman >= $4)
           AND ($5::bigint IS NULL OR x.effective_price_toman <= $5)
           AND ($6::boolean IS NULL OR x.has_stock=$6)
           AND ($7='' OR COALESCE(x.country_of_origin,'') ILIKE '%'||$7||'%')
           AND ($8='' OR x.name ILIKE '%'||$8||'%' OR COALESCE(x.sku,'') ILIKE '%'||$8||'%'
             OR COALESCE(x.brand_name,'') ILIKE '%'||$8||'%'
             OR COALESCE(x.category_name,'') ILIKE '%'||$8||'%'
             OR COALESCE(x.country_of_origin,'') ILIKE '%'||$8||'%'
             OR x.search_score>0.16
             OR EXISTS (SELECT 1 FROM product_attribute_values pav
                        JOIN product_attributes pa ON pa.id=pav.attribute_id
                        WHERE pav.product_id=x.id AND
                        (pav.value ILIKE '%'||$8||'%' OR pa.name ILIKE '%'||$8||'%'
                         OR similarity(lower(pav.value),lower($8))>0.20))
             OR EXISTS (SELECT 1 FROM product_variants pv
                        WHERE pv.product_id=x.id AND pv.is_active=TRUE
                        AND (COALESCE(pv.sku,'') ILIKE '%'||$8||'%'
                         OR pv.option_values::text ILIKE '%'||$8||'%'
                         OR similarity(lower(COALESCE(pv.sku,'')),lower($8))>0.22)))
           AND ($9='' OR EXISTS (SELECT 1 FROM product_attribute_values pav
                        JOIN product_attributes pa ON pa.id=pav.attribute_id
                        WHERE pav.product_id=x.id AND
                         (pa.name ILIKE '%model%' OR pa.name ILIKE '%مدل%')
                         AND pav.value ILIKE '%'||$9||'%'))
       )
       SELECT f.*,COUNT(*) OVER()::integer AS total_count
       FROM filtered f
       ORDER BY
         CASE WHEN $10='price_asc' THEN f.effective_price_toman END ASC,
         CASE WHEN $10='price_desc' THEN f.effective_price_toman END DESC,
         CASE WHEN $10='popular' THEN f.popularity END DESC,
         CASE WHEN $10='name_asc' THEN lower(f.name) END ASC,
         f.created_at DESC,f.id DESC
       LIMIT $11 OFFSET $12`,
      [search,categoryId,brandId,minPrice,maxPrice,inStock,country,search,model,sort,limit,offset]
    );
    res.json({
      items: result.rows.map(({ total_count, ...item }) => item),
      total: result.rows.length ? result.rows[0].total_count : 0,
      limit,offset,sort
    });
  } catch (error) {
    console.error('Public product search failed:', error.message);
    res.status(503).json({ error: 'جست‌وجو فعلاً در دسترس نیست؛ مهاجرت جست‌وجوی هوشمند را بررسی کنید.' });
  }
});

app.get('/api/admin/products', requireAdmin, allowRoles('owner', 'manager', 'catalog', 'warehouse'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  try {
    const result = await pool.query(
      `SELECT id, category_id, brand_id, sku, name, slug, description, price_toman,
              stock_quantity, is_active, image_url, country_of_origin, created_at, updated_at
       FROM products ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت فهرست مدیریت محصولات ناموفق بود.' });
  }
});

app.get('/api/admin/products/search', requireAdmin, allowRoles('owner', 'manager', 'catalog', 'warehouse'), async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  if (query.length < 2) return res.json({ items: [] });
  try {
    const result = await pool.query(
      `SELECT id, name, sku, price_toman
       FROM products
       WHERE is_active=TRUE AND (name ILIKE '%' || $1 || '%' OR COALESCE(sku,'') ILIKE '%' || $1 || '%')
       ORDER BY name
       LIMIT 25`,
      [query]
    );
    res.json({ items: result.rows });
  } catch (_error) {
    res.status(500).json({ error: 'جست‌وجوی محصولات برای ارتباط ناموفق بود.' });
  }
});

function validateProduct(body, partial = false) {
  const fields = ['name', 'slug', 'price_toman', 'stock_quantity'];
  if (!partial && fields.some(key => body[key] === undefined)) return 'نام، نشانی، قیمت و موجودی محصول الزامی است.';
  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 240)) return 'نام محصول معتبر نیست.';
  if (body.slug !== undefined && (typeof body.slug !== 'string' || !/^[a-zA-Z0-9\u0600-\u06FF_-]{1,260}$/.test(body.slug))) return 'شناسه نشانی محصول معتبر نیست.';
  if (body.price_toman !== undefined && (!Number.isSafeInteger(body.price_toman) || body.price_toman < 0)) return 'قیمت باید عدد صحیح و غیرمنفیِ قابل‌پردازش به تومان باشد.';
  if (body.stock_quantity !== undefined && (!Number.isSafeInteger(body.stock_quantity) || body.stock_quantity < 0 || body.stock_quantity > 2147483647)) return 'موجودی باید عدد صحیح بین صفر تا سقف مجاز انبار باشد.';
  if (body.category_id !== undefined && body.category_id !== null && !validPositiveId(body.category_id)) return 'دسته‌بندی معتبر نیست.';
  if (body.brand_id !== undefined && body.brand_id !== null && !validPositiveId(body.brand_id)) return 'برند معتبر نیست.';
  if (body.sku !== undefined && body.sku !== null && (typeof body.sku !== 'string' || body.sku.length > 80)) return 'کد کالا معتبر نیست.';
  if (body.description !== undefined && body.description !== null && typeof body.description !== 'string') return 'توضیحات محصول معتبر نیست.';
  if (body.image_url !== undefined && body.image_url !== null && (typeof body.image_url !== 'string' || body.image_url.length > 2000 || !/^https:\/\//i.test(body.image_url))) return 'نشانی تصویر باید با https شروع شود.';
  if (body.country_of_origin !== undefined && body.country_of_origin !== null && (typeof body.country_of_origin !== 'string' || body.country_of_origin.trim().length > 100)) return 'کشور سازنده معتبر نیست.';
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') return 'وضعیت فعال بودن معتبر نیست.';
  return null;
}


app.post('/api/admin/products/bulk-price', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  const ids = req.body && req.body.product_ids, operation = req.body && req.body.operation, amount = req.body && req.body.amount;
  const allowed = ['set','increase','decrease','increase_percent','decrease_percent'];
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || ids.some(id => !validPositiveId(id)) ||
      new Set(ids.map(String)).size !== ids.length || !allowed.includes(operation) ||
      !Number.isSafeInteger(amount) || amount < 0 || (operation.includes('percent') && amount > 10000)) {
    return res.status(400).json({error:'فهرست محصولات یا مقدار تغییر قیمت معتبر نیست؛ حداکثر ۱۰۰ محصول انتخاب کنید.'});
  }
  const client = await pool.connect().catch(() => null);
  if (!client) return res.status(503).json({error:'اتصال به پایگاه داده موقتاً در دسترس نیست.'});
  try {
    await client.query('BEGIN');
    const selected = await client.query('SELECT id,price_toman FROM products WHERE id=ANY($1::bigint[]) AND is_active=TRUE FOR UPDATE',[ids]);
    if (selected.rowCount !== ids.length) { await client.query('ROLLBACK'); return res.status(400).json({error:'بعضی محصولات فعال نیستند؛ هیچ قیمتی تغییر نکرد.'}); }
    const changed=[];
    for (const product of selected.rows) {
      let next=amount, old=Number(product.price_toman);
      if(operation==='increase') next=old+amount;
      if(operation==='decrease') next=old-amount;
      if(operation==='increase_percent') next=Math.round(old*(1+amount/100));
      if(operation==='decrease_percent') next=Math.round(old*(1-amount/100));
      if(!Number.isSafeInteger(next)||next<0) throw Object.assign(new Error('قیمت نهایی نامعتبر است.'),{code:'INVALID_PRICE'});
      await client.query('UPDATE products SET price_toman=$1,updated_at=NOW() WHERE id=$2',[next,product.id]);
      changed.push({id:product.id,before:old,after:next});
      await client.query('INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
        [req.admin.sub,'product.bulk_price','product',String(product.id),JSON.stringify({price_toman:old}),JSON.stringify({price_toman:next,operation,amount}),req.ip,req.get('user-agent')||null]);
    }
    await client.query('COMMIT');
    res.json({ok:true,updated_count:changed.length,items:changed});
  } catch(error) {
    await client.query('ROLLBACK');
    if(error.code==='INVALID_PRICE') return res.status(400).json({error:error.message});
    res.status(500).json({error:'به‌روزرسانی گروهی قیمت‌ها ناموفق بود.'});
  } finally { client.release(); }
});

app.post('/api/admin/products/import', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  const items = req.body && req.body.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 25) {
    return res.status(400).json({ error: 'هر بسته ورود باید بین ۱ تا ۲۵ محصول داشته باشد.' });
  }
  for (let index = 0; index < items.length; index++) {
    if (!items[index] || typeof items[index] !== 'object' || Array.isArray(items[index])) {
      return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': ساختار محصول معتبر نیست.' });
    }
    const error = validateProduct(items[index]);
    if (error) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': ' + error });
  }
  let client;
  try { client = await pool.connect(); }
  catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
  try {
    await client.query('BEGIN');
    const insertedItems = [];
    for (const b of items) {
      const inserted = await client.query(
        `INSERT INTO products (category_id, brand_id, sku, name, slug, description, price_toman, stock_quantity, image_url, country_of_origin, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING id, category_id, brand_id, sku, name, slug, price_toman, stock_quantity, image_url, country_of_origin`,
        [b.category_id || null, b.brand_id || null, b.sku || null, b.name.trim(), b.slug.trim(), b.description || null,
          b.price_toman, b.stock_quantity, b.image_url || null, b.country_of_origin || null, req.admin.sub]
      );
      insertedItems.push(inserted.rows[0]);
      if (b.stock_quantity > 0) {
        await client.query(
          `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
           VALUES ($1,$2,'initial',$3,'موجودی اولیه هنگام ورود گروهی محصولات')`,
          [inserted.rows[0].id, req.admin.sub, b.stock_quantity]
        );
      }
    }
    await client.query('COMMIT');
    res.status(201).json({ items: insertedItems, imported_count: insertedItems.length });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return res.status(409).json({ error: 'در این بسته، کد کالا یا شناسه نشانی تکراری است؛ هیچ‌کدام از محصولات همین بسته ثبت نشدند.' });
    if (error.code === '23503') return res.status(400).json({ error: 'شناسه دسته‌بندی یا برند یکی از ردیف‌ها معتبر نیست؛ هیچ‌کدام از محصولات همین بسته ثبت نشدند.' });
    res.status(500).json({ error: 'ورود گروهی این بسته ناموفق بود؛ هیچ‌کدام از محصولات همین بسته ثبت نشدند.' });
  } finally { client.release(); }
});

app.patch('/api/admin/products/import-by-sku', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  const items = req.body && req.body.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 25) {
    return res.status(400).json({ error: 'هر بسته به‌روزرسانی باید بین ۱ تا ۲۵ محصول داشته باشد.' });
  }
  const editable = ['name','slug','category_id','brand_id','price_toman','stock_quantity','country_of_origin','image_url','description'];
  const seen = new Set();
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.sku !== 'string' || !item.sku.trim() || item.sku.trim().length > 80) {
      return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': کد کالا برای شناسایی محصول الزامی است.' });
    }
    const key = item.sku.trim().toLocaleLowerCase('en');
    if (seen.has(key)) return res.status(409).json({ error: 'کد کالا در همین فایل تکراری است؛ هیچ محصولی از این بسته تغییر نمی‌کند.' });
    seen.add(key);
    const fields = Object.keys(item).filter(field => field !== 'sku');
    if (!fields.length || fields.some(field => !editable.includes(field))) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': ستون قابل‌ویرایش ندارد یا ستون ناشناخته دارد.' });
    const validation = validateProduct(item, true);
    if (validation) return res.status(400).json({ error: 'ردیف ' + (index + 1) + ': ' + validation });
  }
  let client;
  try { client = await pool.connect(); }
  catch (_error) { return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' }); }
  try {
    await client.query('BEGIN');
    const updatedItems = [];
    for (const item of items) {
      const current = await client.query(
        'SELECT id, sku, name, slug, category_id, brand_id, price_toman, stock_quantity, image_url, country_of_origin, description FROM products WHERE sku=$1 AND is_active=TRUE FOR UPDATE',
        [item.sku.trim()]
      );
      if (!current.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'محصول فعال با کد کالا ' + item.sku.trim() + ' پیدا نشد؛ هیچ محصولی از این بسته تغییر نکرد.' });
      }
      const keys = editable.filter(key => Object.prototype.hasOwnProperty.call(item, key));
      const values = keys.map(key => key === 'name' && typeof item[key] === 'string' ? item[key].trim() : item[key]);
      const assignments = keys.map((key, index) => key + '=$' + (index + 1));
      assignments.push('updated_at=NOW()');
      values.push(current.rows[0].id);
      const updated = await client.query(
        'UPDATE products SET ' + assignments.join(', ') + ' WHERE id=$' + values.length +
        ' RETURNING id, sku, name, slug, category_id, brand_id, price_toman, stock_quantity, image_url, country_of_origin, description',
        values
      );
      await client.query(
        'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)',
        [req.admin.sub,'product.bulk_import_update','product',String(current.rows[0].id),JSON.stringify(current.rows[0]),JSON.stringify(updated.rows[0]),req.ip,req.get('user-agent') || null]
      );
      if (keys.includes('stock_quantity') && item.stock_quantity !== current.rows[0].stock_quantity) {
        await client.query(
          "INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note) VALUES ($1,$2,'adjustment',$3,$4)",
          [current.rows[0].id, req.admin.sub, item.stock_quantity - current.rows[0].stock_quantity, 'به‌روزرسانی گروهی از فایل با تطبیق کد کالا']
        );
      }
      updatedItems.push(updated.rows[0]);
    }
    await client.query('COMMIT');
    res.json({ items: updatedItems, updated_count: updatedItems.length });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return res.status(409).json({ error: 'کد کالا یا شناسه نشانی تکراری است؛ هیچ محصولی از این بسته تغییر نکرد.' });
    if (error.code === '23503') return res.status(400).json({ error: 'دسته‌بندی یا برند یکی از ردیف‌ها معتبر نیست؛ هیچ محصولی از این بسته تغییر نکرد.' });
    res.status(500).json({ error: 'به‌روزرسانی گروهی ناموفق بود؛ این بسته ذخیره نشد.' });
  } finally { client.release(); }
});

app.post('/api/admin/products', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  const error = validateProduct(req.body);
  if (error) return res.status(400).json({ error });
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const b = req.body;
    const inserted = await client.query(
      `INSERT INTO products (category_id, brand_id, sku, name, slug, description, price_toman, stock_quantity, image_url, country_of_origin, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id, category_id, brand_id, sku, name, slug, description, price_toman, stock_quantity, is_active, image_url, country_of_origin`,
      [b.category_id || null, b.brand_id || null, b.sku || null, b.name.trim(), b.slug, b.description || null, b.price_toman, b.stock_quantity, b.image_url || null, b.country_of_origin || null, req.admin.sub]
    );
    if (b.stock_quantity > 0) {
      await client.query(
        `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
         VALUES ($1,$2,'initial',$3,'موجودی اولیه هنگام ثبت محصول')`,
        [inserted.rows[0].id, req.admin.sub, b.stock_quantity]
      );
    }
    await client.query('COMMIT');
    res.status(201).json({ item: inserted.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return res.status(409).json({ error: 'شناسه نشانی یا کد کالا تکراری است.' });
    if (error.code === '23503') return res.status(400).json({ error: 'دسته‌بندی انتخاب‌شده وجود ندارد.' });
    res.status(500).json({ error: 'ثبت محصول ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.patch('/api/admin/products/:id', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
  const error = validateProduct(req.body, true);
  if (error) return res.status(400).json({ error });
  const allowed = ['category_id', 'brand_id', 'sku', 'name', 'slug', 'description', 'price_toman', 'stock_quantity', 'image_url', 'country_of_origin', 'is_active'];
  const keys = allowed.filter(key => Object.prototype.hasOwnProperty.call(req.body, key));
  if (!keys.length) return res.status(400).json({ error: 'موردی برای ویرایش ارسال نشده است.' });
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT stock_quantity FROM products WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'محصول پیدا نشد.' });
    }
    const values = keys.map(key => key === 'name' && typeof req.body[key] === 'string' ? req.body[key].trim() : req.body[key]);
    const assignments = keys.map((key, i) => `${key} = $${i + 1}`);
    assignments.push('updated_at = NOW()');
    values.push(req.params.id);
    const updated = await client.query(
      `UPDATE products SET ${assignments.join(', ')} WHERE id = $${values.length}
       RETURNING id, category_id, brand_id, sku, name, slug, description, price_toman, stock_quantity, is_active, image_url, country_of_origin`,
      values
    );
    if (keys.includes('stock_quantity') && req.body.stock_quantity !== current.rows[0].stock_quantity) {
      await client.query(
        `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
         VALUES ($1,$2,'adjustment',$3,'اصلاح موجودی از پنل مدیریت')`,
        [req.params.id, req.admin.sub, req.body.stock_quantity - current.rows[0].stock_quantity]
      );
    }
    await client.query('COMMIT');
    res.json({ item: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return res.status(409).json({ error: 'شناسه نشانی یا کد کالا تکراری است.' });
    if (error.code === '23503') return res.status(400).json({ error: 'دسته‌بندی انتخاب‌شده وجود ندارد.' });
    res.status(500).json({ error: 'ویرایش محصول ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.delete('/api/admin/products/:id', requireAdmin, allowRoles('owner', 'manager', 'catalog'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
  try {
    const result = await pool.query(
      'UPDATE products SET is_active=FALSE, updated_at=NOW() WHERE id=$1 AND is_active=TRUE RETURNING id',
      [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'محصول فعال پیدا نشد.' });
    res.json({ ok: true, message: 'محصول غیرفعال شد؛ اطلاعات و سوابق آن حذف نشد.' });
  } catch (_error) {
    res.status(500).json({ error: 'غیرفعال‌سازی محصول ناموفق بود.' });
  }
});


app.get('/api/admin/notification-templates', requireAdmin, allowRoles('owner','manager'), async (_req,res) => {
  try {
    const result=await pool.query('SELECT id,event_key,channel,subject,body,is_active,updated_at FROM notification_templates ORDER BY channel,event_key');
    res.json({items:result.rows});
  } catch (_error) { res.status(503).json({error:'دریافت تنظیمات پیام‌ها ناموفق بود.'}); }
});

app.patch('/api/admin/notification-templates/:id', requireAdmin, allowRoles('owner','manager'), async (req,res) => {
  if(!validPositiveId(req.params.id)) return res.status(400).json({error:'شناسه پیام معتبر نیست.'});
  const body=req.body||{};
  const keys=Object.keys(body);
  if(!keys.length || keys.some(key=>!['is_active','subject','body'].includes(key)))
    return res.status(400).json({error:'فقط وضعیت، عنوان یا متن پیام قابل ویرایش است.'});
  if(body.is_active!==undefined && typeof body.is_active!=='boolean')
    return res.status(400).json({error:'وضعیت فعال یا غیرفعال معتبر نیست.'});
  if(body.subject!==undefined && body.subject!==null && (typeof body.subject!=='string' || body.subject.trim().length>200))
    return res.status(400).json({error:'عنوان ایمیل باید حداکثر ۲۰۰ نویسه باشد.'});
  if(body.body!==undefined && (typeof body.body!=='string' || !body.body.trim() || body.body.length>5000))
    return res.status(400).json({error:'متن پیام الزامی است و باید حداکثر ۵۰۰۰ نویسه باشد.'});
  const client=await pool.connect().catch(()=>null);
  if(!client) return res.status(503).json({error:'پایگاه داده موقتاً در دسترس نیست.'});
  try {
    await client.query('BEGIN');
    const updated=await client.query(
      `UPDATE notification_templates
       SET subject=CASE WHEN $1::boolean THEN $2::varchar ELSE subject END,
           body=CASE WHEN $3::boolean THEN $4::text ELSE body END,
           is_active=CASE WHEN $5::boolean THEN $6::boolean ELSE is_active END,
           updated_at=NOW()
       WHERE id=$7
       RETURNING id,event_key,channel,subject,body,is_active,updated_at`,
      [body.subject!==undefined,body.subject===undefined?null:(body.subject===null||!body.subject.trim()?null:body.subject.trim()),
       body.body!==undefined,body.body===undefined?null:body.body.trim(),
       body.is_active!==undefined,body.is_active===undefined?null:body.is_active,req.params.id]
    );
    if(!updated.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'قالب پیام پیدا نشد.'});}
    let cancelled=0;
    if(body.is_active===false){
      const stopped=await client.query("UPDATE notification_outbox SET status='cancelled',last_error='قالب پیام توسط مدیر غیرفعال شد' WHERE event_key=$1 AND channel=$2 AND status IN ('queued','failed') RETURNING id",[updated.rows[0].event_key,updated.rows[0].channel]);
      cancelled=stopped.rowCount;
    }
    await client.query('COMMIT');
    res.json({
      item:updated.rows[0],
      cancelled_pending:cancelled,
      message:body.is_active===false?'قالب پیام غیرفعال شد و پیام‌های در صف نیز متوقف شدند.':body.is_active===true?'قالب پیام فعال شد.':'تغییرات متن پیام ذخیره شد. پیام‌های جدید از متن ویرایش‌شده استفاده می‌کنند.'
    });
  } catch(_error){await client.query('ROLLBACK');res.status(503).json({error:'ذخیره تغییرات پیام ناموفق بود.'});}
  finally{client.release();}
});

const orderStatuses = ['pending_review', 'awaiting_payment', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'];
const orderTransitions = {
  pending_review: ['awaiting_payment', 'paid', 'preparing', 'cancelled'],
  awaiting_payment: ['paid', 'preparing', 'cancelled'],
  paid: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: []
};

app.get('/api/admin/orders', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !orderStatuses.includes(status)) return res.status(400).json({ error: 'وضعیت سفارش معتبر نیست.' });
  try {
    const result = await pool.query(
      `SELECT o.id, o.order_number, o.status, o.checkout_type, o.payment_method, o.payment_status,
              o.subtotal_toman, o.shipping_fee_toman, o.discount_toman, o.total_toman,
              o.shipping_quote_status, o.shipping_quote_note,
              o.created_at, c.full_name AS customer_name, c.phone AS customer_phone,
              COALESCE(json_agg(json_build_object(
                'product_name', oi.product_name_snapshot,
                'quantity', oi.quantity,
                'unit_price_toman', oi.unit_price_toman,
                'line_total_toman', oi.line_total_toman
              )) FILTER (WHERE oi.id IS NOT NULL), '[]'::json) AS items
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE ($1 = '' OR o.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%' OR c.phone ILIKE '%' || $2 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       GROUP BY o.id, c.id
       ORDER BY o.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سفارش‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/orders/:id/status', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
  const nextStatus = req.body && req.body.status;
  if (typeof nextStatus !== 'string' || !orderStatuses.includes(nextStatus)) {
    return res.status(400).json({ error: 'وضعیت جدید سفارش معتبر نیست.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT id, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    }
    const previousStatus = current.rows[0].status;
    if (nextStatus !== 'cancelled' && current.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'ابتدا هزینه ارسال باید توسط مشتری تأیید شود.' });
    }
    if (previousStatus === nextStatus) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, message: 'وضعیت سفارش تغییری نکرد.', status: previousStatus });
    }
    if (!orderTransitions[previousStatus] || !orderTransitions[previousStatus].includes(nextStatus)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این تغییر وضعیت برای سفارش مجاز نیست.' });
    }
    const approved = previousStatus === 'pending_review' && nextStatus !== 'cancelled';
    const updated = await client.query(
      `UPDATE orders
       SET status=$1,
           approved_by=CASE WHEN $2 THEN $3 ELSE approved_by END,
           approved_at=CASE WHEN $2 THEN NOW() ELSE approved_at END,
           updated_at=NOW()
       WHERE id=$4
       RETURNING id, order_number, status, payment_status, updated_at`,
      [nextStatus, approved, req.admin.sub, req.params.id]
    );
    await client.query('INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,actor_type,note) VALUES($1,$2,$3,$4,\'admin\',$5)',[req.params.id,previousStatus,nextStatus,req.admin.sub,typeof req.body.note==='string'?req.body.note.trim().slice(0,500)||null:null]);
    await client.query('COMMIT');
    res.json({ ok: true, item: updated.rows[0] });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'تغییر وضعیت سفارش ناموفق بود.' });
  } finally {
    client.release();
  }
});



app.get('/api/admin/payments', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !['pending', 'verified', 'rejected', 'failed', 'refunded'].includes(status)) {
    return res.status(400).json({ error: 'وضعیت پرداخت معتبر نیست.' });
  }
  try {
    const result = await pool.query(
      `SELECT pr.id, pr.order_id, pr.method, pr.amount_toman, pr.status,
              pr.gateway_reference, pr.receipt_image_url, pr.created_at,
              pr.verified_at, o.order_number, o.total_toman, o.status AS order_status,
              o.payment_status, c.full_name AS customer_name, c.phone AS customer_phone
       FROM payment_records pr
       JOIN orders o ON o.id = pr.order_id
       JOIN customers c ON c.id = o.customer_id
       WHERE ($1 = '' OR pr.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%'
              OR c.phone ILIKE '%' || $2 || '%'
              OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       ORDER BY pr.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت پرداخت‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/payments/:id/review', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه پرداخت معتبر نیست.' });
  const decision = req.body && req.body.decision;
  if (!['verified', 'rejected'].includes(decision)) {
    return res.status(400).json({ error: 'تصمیم بررسی باید تأیید یا رد باشد.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const payment = await client.query(
      'SELECT id, order_id, method, amount_toman, status FROM payment_records WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );
    if (!payment.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'پرداخت پیدا نشد.' });
    }
    const p = payment.rows[0];
    if (p.method !== 'card_transfer') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'بررسی دستی فقط برای پرداخت کارت‌به‌کارت مجاز است.' });
    }
    if (p.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این پرداخت قبلاً بررسی شده یا در وضعیت قابل بررسی نیست.' });
    }
    const order = await client.query(
      'SELECT id, total_toman, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE',
      [p.order_id]
    );
    if (!order.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش مربوط به پرداخت پیدا نشد.' });
    }
    if (decision === 'verified' && order.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت تا زمان تأیید هزینه ارسال توسط مشتری قابل تأیید نیست.' });
    }
    if (decision === 'verified' && ['cancelled', 'returned'].includes(order.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت سفارش لغوشده یا مرجوع‌شده قابل تأیید نیست؛ ابتدا وضعیت مالی سفارش را جداگانه بررسی کنید.' });
    }
    if (decision === 'verified' && String(p.amount_toman) !== String(order.rows[0].total_toman)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'مبلغ پرداخت با مبلغ نهایی سفارش یکسان نیست؛ ابتدا مغایرت را بررسی کنید.' });
    }
    if (decision === 'verified') {
      const alreadyVerified = await client.query(
        'SELECT id FROM payment_records WHERE order_id=$1 AND status=\'verified\' LIMIT 1',
        [p.order_id]
      );
      if (alreadyVerified.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'برای این سفارش قبلاً یک پرداخت تأیید شده است؛ از ثبت پرداخت تکراری خودداری شد.' });
      }
    }
    await client.query(
      `UPDATE payment_records
       SET status=$1, verified_by=$2, verified_at=NOW()
       WHERE id=$3`,
      [decision, req.admin.sub, p.id]
    );
    if (decision === 'verified') {
      await client.query(
        `UPDATE orders
         SET payment_status='paid',
             status=CASE WHEN status='awaiting_payment' THEN 'paid' ELSE status END,
             updated_at=NOW()
         WHERE id=$1`,
        [p.order_id]
      );
    } else {
      const remaining = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE status='verified')::integer AS verified_count,
           COUNT(*) FILTER (WHERE status='pending')::integer AS pending_count
         FROM payment_records WHERE order_id=$1`,
        [p.order_id]
      );
      const row = remaining.rows[0];
      const nextPaymentStatus = Number(row.verified_count) > 0 ? 'paid'
        : Number(row.pending_count) > 0 ? 'pending_verification' : 'failed';
      await client.query(
        'UPDATE orders SET payment_status=$1, updated_at=NOW() WHERE id=$2',
        [nextPaymentStatus, p.order_id]
      );
    }
    await client.query('COMMIT');
    res.json({
      ok: true,
      decision,
      message: decision === 'verified' ? 'پرداخت تأیید شد.' : 'پرداخت رد شد؛ سفارش خودکار لغو نشد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت نتیجه بررسی پرداخت ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.get('/api/admin/customers', requireAdmin, allowRoles('owner', 'manager', 'orders', 'support'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  try {
    const result = await pool.query(
      `SELECT c.id, c.full_name, c.phone, c.created_at,
              (SELECT COUNT(*)::integer FROM orders o WHERE o.customer_id = c.id) AS order_count,
              (SELECT COALESCE(SUM(o.total_toman), 0)::bigint FROM orders o
               WHERE o.customer_id = c.id AND o.status <> 'cancelled') AS total_purchase_toman,
              COALESCE(
                (SELECT json_agg(json_build_object(
                  'id', a.id, 'title', a.title, 'recipient_name', a.recipient_name,
                  'recipient_phone', a.recipient_phone, 'province', a.province,
                  'city', a.city, 'postal_code', a.postal_code,
                  'address', a.address, 'is_default', a.is_default
                ) ORDER BY a.is_default DESC, a.id DESC)
                 FROM customer_addresses a WHERE a.customer_id = c.id),
                '[]'::json
              ) AS addresses
       FROM customers c
       WHERE ($1 = '' OR c.phone ILIKE '%' || $1 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $1 || '%')
       ORDER BY c.created_at DESC
       LIMIT $2 OFFSET $3`,
      [search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت فهرست مشتریان ناموفق بود.' });
  }
});

app.patch('/api/admin/customers/:id', requireAdmin, allowRoles('owner', 'manager', 'support'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه مشتری معتبر نیست.' });
  const fullName = req.body && req.body.full_name;
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 160) {
    return res.status(400).json({ error: 'نام مشتری باید بین ۱ تا ۱۶۰ نویسه باشد.' });
  }
  try {
    const result = await pool.query(
      'UPDATE customers SET full_name=$1, updated_at=NOW() WHERE id=$2 RETURNING id, full_name, phone, updated_at',
      [fullName.trim(), req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'مشتری پیدا نشد.' });
    res.json({ item: result.rows[0] });
  } catch (_error) {
    res.status(500).json({ error: 'ویرایش اطلاعات مشتری ناموفق بود.' });
  }
});


app.patch('/api/admin/products/:id/reorder-point', requireAdmin, allowRoles('owner','manager','warehouse'), async (req,res)=>{
 if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
 const value=req.body&&req.body.reorder_point;
 if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>1000000))return res.status(400).json({error:'نقطه سفارش باید عدد صحیح بین صفر تا یک میلیون یا خالی باشد.'});
 try{
  const result=await pool.query('UPDATE products SET reorder_point=$1,updated_at=NOW() WHERE id=$2 AND is_active=TRUE RETURNING id,reorder_point',[value,req.params.id]);
  if(!result.rowCount)return res.status(404).json({error:'محصول فعال پیدا نشد.'});
  res.json({item:result.rows[0],message:value===null?'حد هشدار اختصاصی پاک شد و حد عمومی اعمال می‌شود.':'نقطه سفارش اختصاصی ذخیره شد.'});
 }catch(_error){res.status(503).json({error:'ذخیره نقطه سفارش ناموفق بود؛ migration مربوط باید اجرا شده باشد.'});}
});

app.get('/api/admin/inventory', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const lowStockOnly = req.query.low_stock === 'true';
  const thresholdRaw = Number.parseInt(req.query.threshold, 10);
  const threshold = Number.isSafeInteger(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 1000000 ? thresholdRaw : 5;
  try {
    const result = await pool.query(
      `SELECT p.id, p.sku, p.name, p.stock_quantity, p.reorder_point, p.is_active,
              c.name AS category_name,
              COALESCE(last_move.created_at, p.created_at) AS last_stock_activity
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN LATERAL (
         SELECT sm.created_at FROM stock_movements sm
         WHERE sm.product_id = p.id ORDER BY sm.created_at DESC LIMIT 1
       ) last_move ON TRUE
       WHERE ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR COALESCE(p.sku, '') ILIKE '%' || $1 || '%')
         AND (NOT $2 OR p.stock_quantity <= COALESCE(p.reorder_point,$5))
       ORDER BY p.stock_quantity ASC, p.name ASC
       LIMIT $3 OFFSET $4`,
      [search, lowStockOnly, limit, offset, threshold]
    );
    const summary = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE is_active=TRUE)::int AS active_products,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity=0)::int AS out_of_stock,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity>0 AND stock_quantity<=COALESCE(reorder_point,$1))::int AS low_stock
       FROM products`,
      [threshold]
    );
    res.json({ items: result.rows, summary: summary.rows[0], threshold, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت موجودی انبار ناموفق بود.' });
  }
});

app.get('/api/admin/inventory/:productId/history', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  try {
    const product = await pool.query(
      'SELECT id, sku, name, stock_quantity FROM products WHERE id=$1',
      [req.params.productId]
    );
    if (!product.rowCount) return res.status(404).json({ error: 'کالا پیدا نشد.' });
    const movements = await pool.query(
      `SELECT sm.id, sm.movement_type, sm.quantity_change, sm.note, sm.created_at,
              a.full_name AS admin_name
       FROM stock_movements sm
       LEFT JOIN admins a ON a.id = sm.admin_id
       WHERE sm.product_id=$1
       ORDER BY sm.created_at DESC LIMIT $2`,
      [req.params.productId, limit]
    );
    res.json({ product: product.rows[0], movements: movements.rows });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سابقه موجودی ناموفق بود.' });
  }
});

app.post('/api/admin/inventory/:productId/movements', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const change = req.body && req.body.quantity_change;
  const type = req.body && req.body.movement_type;
  const note = req.body && req.body.note;
  const allowedTypes = ['purchase', 'return', 'adjustment'];
  if (!Number.isSafeInteger(change) || change === 0 || Math.abs(change) > 1000000) {
    return res.status(400).json({ error: 'تعداد تغییر موجودی باید عدد صحیح و غیرصفر باشد.' });
  }
  if (!allowedTypes.includes(type)) return res.status(400).json({ error: 'نوع گردش انبار معتبر نیست.' });
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
    return res.status(400).json({ error: 'توضیحات نباید بیشتر از ۵۰۰ نویسه باشد.' });
  }
  if ((type === 'purchase' || type === 'return') && change < 0) {
    return res.status(400).json({ error: 'ورود کالا باید با تعداد مثبت ثبت شود.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const product = await client.query(
      'SELECT id, stock_quantity FROM products WHERE id=$1 FOR UPDATE',
      [req.params.productId]
    );
    if (!product.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'کالا پیدا نشد.' });
    }
    const nextStock = product.rows[0].stock_quantity + change;
    if (nextStock < 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'موجودی انبار نمی‌تواند منفی شود.' });
    }
    if (nextStock > 2147483647) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'موجودی از حد مجاز بیشتر می‌شود.' });
    }
    await client.query(
      'UPDATE products SET stock_quantity=$1, updated_at=NOW() WHERE id=$2',
      [nextStock, req.params.productId]
    );
    const movement = await client.query(
      `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, movement_type, quantity_change, note, created_at`,
      [req.params.productId, req.admin.sub, type, change, note ? note.trim() : null]
    );
    await client.query('COMMIT');
    res.status(201).json({
      item: movement.rows[0],
      stock_quantity: nextStock,
      message: 'تغییر موجودی و سابقه آن با موفقیت ثبت شد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت گردش انبار ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.use(createCatalogExtraRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createOperationsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createGrowthRouter({ pool, publicSiteUrl: process.env.PUBLIC_SITE_URL }));
app.use(createGrowthAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createVariantsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createProductDetailRouter({ pool, validPositiveId }));
app.use(createProductDetailAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId, uploadDir: productImageUploadDir }));
app.use(createSearchRouter({ pool }));
const customerOtpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد درخواست کد ورود از این اتصال بیش از حد مجاز است.' }
});
const customerOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد تلاش برای تأیید کد بیش از حد مجاز است.' }
});
app.use('/api/customer/otp/request', customerOtpRequestLimiter);
app.use('/api/customer/otp/verify', customerOtpVerifyLimiter);
app.use(createCustomerCommerceRouter({ pool }));
app.use(createShippingQuotesRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createAnalyticsAdminRouter({ pool, requireAdmin, allowRoles }));

app.use((_req, res) => res.status(404).json({ error: 'مسیر موردنظر پیدا نشد.' }));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Online store API listening on port ${port}`);
});
+values.length);}
  if(body.body!==undefined){values.push(body.body.trim());fields.push('body=

const orderStatuses = ['pending_review', 'awaiting_payment', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'];
const orderTransitions = {
  pending_review: ['awaiting_payment', 'paid', 'preparing', 'cancelled'],
  awaiting_payment: ['paid', 'preparing', 'cancelled'],
  paid: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: []
};

app.get('/api/admin/orders', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !orderStatuses.includes(status)) return res.status(400).json({ error: 'وضعیت سفارش معتبر نیست.' });
  try {
    const result = await pool.query(
      `SELECT o.id, o.order_number, o.status, o.checkout_type, o.payment_method, o.payment_status,
              o.subtotal_toman, o.shipping_fee_toman, o.discount_toman, o.total_toman,
              o.shipping_quote_status, o.shipping_quote_note,
              o.created_at, c.full_name AS customer_name, c.phone AS customer_phone,
              COALESCE(json_agg(json_build_object(
                'product_name', oi.product_name_snapshot,
                'quantity', oi.quantity,
                'unit_price_toman', oi.unit_price_toman,
                'line_total_toman', oi.line_total_toman
              )) FILTER (WHERE oi.id IS NOT NULL), '[]'::json) AS items
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE ($1 = '' OR o.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%' OR c.phone ILIKE '%' || $2 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       GROUP BY o.id, c.id
       ORDER BY o.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سفارش‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/orders/:id/status', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
  const nextStatus = req.body && req.body.status;
  if (typeof nextStatus !== 'string' || !orderStatuses.includes(nextStatus)) {
    return res.status(400).json({ error: 'وضعیت جدید سفارش معتبر نیست.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT id, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    }
    const previousStatus = current.rows[0].status;
    if (nextStatus !== 'cancelled' && current.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'ابتدا هزینه ارسال باید توسط مشتری تأیید شود.' });
    }
    if (previousStatus === nextStatus) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, message: 'وضعیت سفارش تغییری نکرد.', status: previousStatus });
    }
    if (!orderTransitions[previousStatus] || !orderTransitions[previousStatus].includes(nextStatus)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این تغییر وضعیت برای سفارش مجاز نیست.' });
    }
    const approved = previousStatus === 'pending_review' && nextStatus !== 'cancelled';
    const updated = await client.query(
      `UPDATE orders
       SET status=$1,
           approved_by=CASE WHEN $2 THEN $3 ELSE approved_by END,
           approved_at=CASE WHEN $2 THEN NOW() ELSE approved_at END,
           updated_at=NOW()
       WHERE id=$4
       RETURNING id, order_number, status, payment_status, updated_at`,
      [nextStatus, approved, req.admin.sub, req.params.id]
    );
    await client.query('INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,actor_type,note) VALUES($1,$2,$3,$4,\'admin\',$5)',[req.params.id,previousStatus,nextStatus,req.admin.sub,typeof req.body.note==='string'?req.body.note.trim().slice(0,500)||null:null]);
    await client.query('COMMIT');
    res.json({ ok: true, item: updated.rows[0] });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'تغییر وضعیت سفارش ناموفق بود.' });
  } finally {
    client.release();
  }
});



app.get('/api/admin/payments', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !['pending', 'verified', 'rejected', 'failed', 'refunded'].includes(status)) {
    return res.status(400).json({ error: 'وضعیت پرداخت معتبر نیست.' });
  }
  try {
    const result = await pool.query(
      `SELECT pr.id, pr.order_id, pr.method, pr.amount_toman, pr.status,
              pr.gateway_reference, pr.receipt_image_url, pr.created_at,
              pr.verified_at, o.order_number, o.total_toman, o.status AS order_status,
              o.payment_status, c.full_name AS customer_name, c.phone AS customer_phone
       FROM payment_records pr
       JOIN orders o ON o.id = pr.order_id
       JOIN customers c ON c.id = o.customer_id
       WHERE ($1 = '' OR pr.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%'
              OR c.phone ILIKE '%' || $2 || '%'
              OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       ORDER BY pr.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت پرداخت‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/payments/:id/review', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه پرداخت معتبر نیست.' });
  const decision = req.body && req.body.decision;
  if (!['verified', 'rejected'].includes(decision)) {
    return res.status(400).json({ error: 'تصمیم بررسی باید تأیید یا رد باشد.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const payment = await client.query(
      'SELECT id, order_id, method, amount_toman, status FROM payment_records WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );
    if (!payment.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'پرداخت پیدا نشد.' });
    }
    const p = payment.rows[0];
    if (p.method !== 'card_transfer') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'بررسی دستی فقط برای پرداخت کارت‌به‌کارت مجاز است.' });
    }
    if (p.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این پرداخت قبلاً بررسی شده یا در وضعیت قابل بررسی نیست.' });
    }
    const order = await client.query(
      'SELECT id, total_toman, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE',
      [p.order_id]
    );
    if (!order.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش مربوط به پرداخت پیدا نشد.' });
    }
    if (decision === 'verified' && order.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت تا زمان تأیید هزینه ارسال توسط مشتری قابل تأیید نیست.' });
    }
    if (decision === 'verified' && ['cancelled', 'returned'].includes(order.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت سفارش لغوشده یا مرجوع‌شده قابل تأیید نیست؛ ابتدا وضعیت مالی سفارش را جداگانه بررسی کنید.' });
    }
    if (decision === 'verified' && String(p.amount_toman) !== String(order.rows[0].total_toman)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'مبلغ پرداخت با مبلغ نهایی سفارش یکسان نیست؛ ابتدا مغایرت را بررسی کنید.' });
    }
    if (decision === 'verified') {
      const alreadyVerified = await client.query(
        'SELECT id FROM payment_records WHERE order_id=$1 AND status=\'verified\' LIMIT 1',
        [p.order_id]
      );
      if (alreadyVerified.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'برای این سفارش قبلاً یک پرداخت تأیید شده است؛ از ثبت پرداخت تکراری خودداری شد.' });
      }
    }
    await client.query(
      `UPDATE payment_records
       SET status=$1, verified_by=$2, verified_at=NOW()
       WHERE id=$3`,
      [decision, req.admin.sub, p.id]
    );
    if (decision === 'verified') {
      await client.query(
        `UPDATE orders
         SET payment_status='paid',
             status=CASE WHEN status='awaiting_payment' THEN 'paid' ELSE status END,
             updated_at=NOW()
         WHERE id=$1`,
        [p.order_id]
      );
    } else {
      const remaining = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE status='verified')::integer AS verified_count,
           COUNT(*) FILTER (WHERE status='pending')::integer AS pending_count
         FROM payment_records WHERE order_id=$1`,
        [p.order_id]
      );
      const row = remaining.rows[0];
      const nextPaymentStatus = Number(row.verified_count) > 0 ? 'paid'
        : Number(row.pending_count) > 0 ? 'pending_verification' : 'failed';
      await client.query(
        'UPDATE orders SET payment_status=$1, updated_at=NOW() WHERE id=$2',
        [nextPaymentStatus, p.order_id]
      );
    }
    await client.query('COMMIT');
    res.json({
      ok: true,
      decision,
      message: decision === 'verified' ? 'پرداخت تأیید شد.' : 'پرداخت رد شد؛ سفارش خودکار لغو نشد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت نتیجه بررسی پرداخت ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.get('/api/admin/customers', requireAdmin, allowRoles('owner', 'manager', 'orders', 'support'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  try {
    const result = await pool.query(
      `SELECT c.id, c.full_name, c.phone, c.created_at,
              (SELECT COUNT(*)::integer FROM orders o WHERE o.customer_id = c.id) AS order_count,
              (SELECT COALESCE(SUM(o.total_toman), 0)::bigint FROM orders o
               WHERE o.customer_id = c.id AND o.status <> 'cancelled') AS total_purchase_toman,
              COALESCE(
                (SELECT json_agg(json_build_object(
                  'id', a.id, 'title', a.title, 'recipient_name', a.recipient_name,
                  'recipient_phone', a.recipient_phone, 'province', a.province,
                  'city', a.city, 'postal_code', a.postal_code,
                  'address', a.address, 'is_default', a.is_default
                ) ORDER BY a.is_default DESC, a.id DESC)
                 FROM customer_addresses a WHERE a.customer_id = c.id),
                '[]'::json
              ) AS addresses
       FROM customers c
       WHERE ($1 = '' OR c.phone ILIKE '%' || $1 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $1 || '%')
       ORDER BY c.created_at DESC
       LIMIT $2 OFFSET $3`,
      [search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت فهرست مشتریان ناموفق بود.' });
  }
});

app.patch('/api/admin/customers/:id', requireAdmin, allowRoles('owner', 'manager', 'support'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه مشتری معتبر نیست.' });
  const fullName = req.body && req.body.full_name;
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 160) {
    return res.status(400).json({ error: 'نام مشتری باید بین ۱ تا ۱۶۰ نویسه باشد.' });
  }
  try {
    const result = await pool.query(
      'UPDATE customers SET full_name=$1, updated_at=NOW() WHERE id=$2 RETURNING id, full_name, phone, updated_at',
      [fullName.trim(), req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'مشتری پیدا نشد.' });
    res.json({ item: result.rows[0] });
  } catch (_error) {
    res.status(500).json({ error: 'ویرایش اطلاعات مشتری ناموفق بود.' });
  }
});


app.patch('/api/admin/products/:id/reorder-point', requireAdmin, allowRoles('owner','manager','warehouse'), async (req,res)=>{
 if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
 const value=req.body&&req.body.reorder_point;
 if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>1000000))return res.status(400).json({error:'نقطه سفارش باید عدد صحیح بین صفر تا یک میلیون یا خالی باشد.'});
 try{
  const result=await pool.query('UPDATE products SET reorder_point=$1,updated_at=NOW() WHERE id=$2 AND is_active=TRUE RETURNING id,reorder_point',[value,req.params.id]);
  if(!result.rowCount)return res.status(404).json({error:'محصول فعال پیدا نشد.'});
  res.json({item:result.rows[0],message:value===null?'حد هشدار اختصاصی پاک شد و حد عمومی اعمال می‌شود.':'نقطه سفارش اختصاصی ذخیره شد.'});
 }catch(_error){res.status(503).json({error:'ذخیره نقطه سفارش ناموفق بود؛ migration مربوط باید اجرا شده باشد.'});}
});

app.get('/api/admin/inventory', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const lowStockOnly = req.query.low_stock === 'true';
  const thresholdRaw = Number.parseInt(req.query.threshold, 10);
  const threshold = Number.isSafeInteger(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 1000000 ? thresholdRaw : 5;
  try {
    const result = await pool.query(
      `SELECT p.id, p.sku, p.name, p.stock_quantity, p.reorder_point, p.is_active,
              c.name AS category_name,
              COALESCE(last_move.created_at, p.created_at) AS last_stock_activity
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN LATERAL (
         SELECT sm.created_at FROM stock_movements sm
         WHERE sm.product_id = p.id ORDER BY sm.created_at DESC LIMIT 1
       ) last_move ON TRUE
       WHERE ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR COALESCE(p.sku, '') ILIKE '%' || $1 || '%')
         AND (NOT $2 OR p.stock_quantity <= COALESCE(p.reorder_point,$5))
       ORDER BY p.stock_quantity ASC, p.name ASC
       LIMIT $3 OFFSET $4`,
      [search, lowStockOnly, limit, offset, threshold]
    );
    const summary = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE is_active=TRUE)::int AS active_products,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity=0)::int AS out_of_stock,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity>0 AND stock_quantity<=COALESCE(reorder_point,$1))::int AS low_stock
       FROM products`,
      [threshold]
    );
    res.json({ items: result.rows, summary: summary.rows[0], threshold, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت موجودی انبار ناموفق بود.' });
  }
});

app.get('/api/admin/inventory/:productId/history', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  try {
    const product = await pool.query(
      'SELECT id, sku, name, stock_quantity FROM products WHERE id=$1',
      [req.params.productId]
    );
    if (!product.rowCount) return res.status(404).json({ error: 'کالا پیدا نشد.' });
    const movements = await pool.query(
      `SELECT sm.id, sm.movement_type, sm.quantity_change, sm.note, sm.created_at,
              a.full_name AS admin_name
       FROM stock_movements sm
       LEFT JOIN admins a ON a.id = sm.admin_id
       WHERE sm.product_id=$1
       ORDER BY sm.created_at DESC LIMIT $2`,
      [req.params.productId, limit]
    );
    res.json({ product: product.rows[0], movements: movements.rows });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سابقه موجودی ناموفق بود.' });
  }
});

app.post('/api/admin/inventory/:productId/movements', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const change = req.body && req.body.quantity_change;
  const type = req.body && req.body.movement_type;
  const note = req.body && req.body.note;
  const allowedTypes = ['purchase', 'return', 'adjustment'];
  if (!Number.isSafeInteger(change) || change === 0 || Math.abs(change) > 1000000) {
    return res.status(400).json({ error: 'تعداد تغییر موجودی باید عدد صحیح و غیرصفر باشد.' });
  }
  if (!allowedTypes.includes(type)) return res.status(400).json({ error: 'نوع گردش انبار معتبر نیست.' });
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
    return res.status(400).json({ error: 'توضیحات نباید بیشتر از ۵۰۰ نویسه باشد.' });
  }
  if ((type === 'purchase' || type === 'return') && change < 0) {
    return res.status(400).json({ error: 'ورود کالا باید با تعداد مثبت ثبت شود.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const product = await client.query(
      'SELECT id, stock_quantity FROM products WHERE id=$1 FOR UPDATE',
      [req.params.productId]
    );
    if (!product.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'کالا پیدا نشد.' });
    }
    const nextStock = product.rows[0].stock_quantity + change;
    if (nextStock < 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'موجودی انبار نمی‌تواند منفی شود.' });
    }
    if (nextStock > 2147483647) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'موجودی از حد مجاز بیشتر می‌شود.' });
    }
    await client.query(
      'UPDATE products SET stock_quantity=$1, updated_at=NOW() WHERE id=$2',
      [nextStock, req.params.productId]
    );
    const movement = await client.query(
      `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, movement_type, quantity_change, note, created_at`,
      [req.params.productId, req.admin.sub, type, change, note ? note.trim() : null]
    );
    await client.query('COMMIT');
    res.status(201).json({
      item: movement.rows[0],
      stock_quantity: nextStock,
      message: 'تغییر موجودی و سابقه آن با موفقیت ثبت شد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت گردش انبار ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.use(createCatalogExtraRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createOperationsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createGrowthRouter({ pool, publicSiteUrl: process.env.PUBLIC_SITE_URL }));
app.use(createGrowthAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createVariantsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createProductDetailRouter({ pool, validPositiveId }));
app.use(createProductDetailAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId, uploadDir: productImageUploadDir }));
app.use(createSearchRouter({ pool }));
const customerOtpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد درخواست کد ورود از این اتصال بیش از حد مجاز است.' }
});
const customerOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد تلاش برای تأیید کد بیش از حد مجاز است.' }
});
app.use('/api/customer/otp/request', customerOtpRequestLimiter);
app.use('/api/customer/otp/verify', customerOtpVerifyLimiter);
app.use(createCustomerCommerceRouter({ pool }));
app.use(createShippingQuotesRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createAnalyticsAdminRouter({ pool, requireAdmin, allowRoles }));

app.use((_req, res) => res.status(404).json({ error: 'مسیر موردنظر پیدا نشد.' }));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Online store API listening on port ${port}`);
});
+values.length);}
  if(body.is_active!==undefined){values.push(body.is_active);fields.push('is_active=

const orderStatuses = ['pending_review', 'awaiting_payment', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'];
const orderTransitions = {
  pending_review: ['awaiting_payment', 'paid', 'preparing', 'cancelled'],
  awaiting_payment: ['paid', 'preparing', 'cancelled'],
  paid: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: []
};

app.get('/api/admin/orders', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !orderStatuses.includes(status)) return res.status(400).json({ error: 'وضعیت سفارش معتبر نیست.' });
  try {
    const result = await pool.query(
      `SELECT o.id, o.order_number, o.status, o.checkout_type, o.payment_method, o.payment_status,
              o.subtotal_toman, o.shipping_fee_toman, o.discount_toman, o.total_toman,
              o.shipping_quote_status, o.shipping_quote_note,
              o.created_at, c.full_name AS customer_name, c.phone AS customer_phone,
              COALESCE(json_agg(json_build_object(
                'product_name', oi.product_name_snapshot,
                'quantity', oi.quantity,
                'unit_price_toman', oi.unit_price_toman,
                'line_total_toman', oi.line_total_toman
              )) FILTER (WHERE oi.id IS NOT NULL), '[]'::json) AS items
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE ($1 = '' OR o.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%' OR c.phone ILIKE '%' || $2 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       GROUP BY o.id, c.id
       ORDER BY o.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سفارش‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/orders/:id/status', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
  const nextStatus = req.body && req.body.status;
  if (typeof nextStatus !== 'string' || !orderStatuses.includes(nextStatus)) {
    return res.status(400).json({ error: 'وضعیت جدید سفارش معتبر نیست.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT id, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    }
    const previousStatus = current.rows[0].status;
    if (nextStatus !== 'cancelled' && current.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'ابتدا هزینه ارسال باید توسط مشتری تأیید شود.' });
    }
    if (previousStatus === nextStatus) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, message: 'وضعیت سفارش تغییری نکرد.', status: previousStatus });
    }
    if (!orderTransitions[previousStatus] || !orderTransitions[previousStatus].includes(nextStatus)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این تغییر وضعیت برای سفارش مجاز نیست.' });
    }
    const approved = previousStatus === 'pending_review' && nextStatus !== 'cancelled';
    const updated = await client.query(
      `UPDATE orders
       SET status=$1,
           approved_by=CASE WHEN $2 THEN $3 ELSE approved_by END,
           approved_at=CASE WHEN $2 THEN NOW() ELSE approved_at END,
           updated_at=NOW()
       WHERE id=$4
       RETURNING id, order_number, status, payment_status, updated_at`,
      [nextStatus, approved, req.admin.sub, req.params.id]
    );
    await client.query('INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,actor_type,note) VALUES($1,$2,$3,$4,\'admin\',$5)',[req.params.id,previousStatus,nextStatus,req.admin.sub,typeof req.body.note==='string'?req.body.note.trim().slice(0,500)||null:null]);
    await client.query('COMMIT');
    res.json({ ok: true, item: updated.rows[0] });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'تغییر وضعیت سفارش ناموفق بود.' });
  } finally {
    client.release();
  }
});



app.get('/api/admin/payments', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !['pending', 'verified', 'rejected', 'failed', 'refunded'].includes(status)) {
    return res.status(400).json({ error: 'وضعیت پرداخت معتبر نیست.' });
  }
  try {
    const result = await pool.query(
      `SELECT pr.id, pr.order_id, pr.method, pr.amount_toman, pr.status,
              pr.gateway_reference, pr.receipt_image_url, pr.created_at,
              pr.verified_at, o.order_number, o.total_toman, o.status AS order_status,
              o.payment_status, c.full_name AS customer_name, c.phone AS customer_phone
       FROM payment_records pr
       JOIN orders o ON o.id = pr.order_id
       JOIN customers c ON c.id = o.customer_id
       WHERE ($1 = '' OR pr.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%'
              OR c.phone ILIKE '%' || $2 || '%'
              OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       ORDER BY pr.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت پرداخت‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/payments/:id/review', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه پرداخت معتبر نیست.' });
  const decision = req.body && req.body.decision;
  if (!['verified', 'rejected'].includes(decision)) {
    return res.status(400).json({ error: 'تصمیم بررسی باید تأیید یا رد باشد.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const payment = await client.query(
      'SELECT id, order_id, method, amount_toman, status FROM payment_records WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );
    if (!payment.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'پرداخت پیدا نشد.' });
    }
    const p = payment.rows[0];
    if (p.method !== 'card_transfer') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'بررسی دستی فقط برای پرداخت کارت‌به‌کارت مجاز است.' });
    }
    if (p.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این پرداخت قبلاً بررسی شده یا در وضعیت قابل بررسی نیست.' });
    }
    const order = await client.query(
      'SELECT id, total_toman, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE',
      [p.order_id]
    );
    if (!order.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش مربوط به پرداخت پیدا نشد.' });
    }
    if (decision === 'verified' && order.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت تا زمان تأیید هزینه ارسال توسط مشتری قابل تأیید نیست.' });
    }
    if (decision === 'verified' && ['cancelled', 'returned'].includes(order.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت سفارش لغوشده یا مرجوع‌شده قابل تأیید نیست؛ ابتدا وضعیت مالی سفارش را جداگانه بررسی کنید.' });
    }
    if (decision === 'verified' && String(p.amount_toman) !== String(order.rows[0].total_toman)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'مبلغ پرداخت با مبلغ نهایی سفارش یکسان نیست؛ ابتدا مغایرت را بررسی کنید.' });
    }
    if (decision === 'verified') {
      const alreadyVerified = await client.query(
        'SELECT id FROM payment_records WHERE order_id=$1 AND status=\'verified\' LIMIT 1',
        [p.order_id]
      );
      if (alreadyVerified.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'برای این سفارش قبلاً یک پرداخت تأیید شده است؛ از ثبت پرداخت تکراری خودداری شد.' });
      }
    }
    await client.query(
      `UPDATE payment_records
       SET status=$1, verified_by=$2, verified_at=NOW()
       WHERE id=$3`,
      [decision, req.admin.sub, p.id]
    );
    if (decision === 'verified') {
      await client.query(
        `UPDATE orders
         SET payment_status='paid',
             status=CASE WHEN status='awaiting_payment' THEN 'paid' ELSE status END,
             updated_at=NOW()
         WHERE id=$1`,
        [p.order_id]
      );
    } else {
      const remaining = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE status='verified')::integer AS verified_count,
           COUNT(*) FILTER (WHERE status='pending')::integer AS pending_count
         FROM payment_records WHERE order_id=$1`,
        [p.order_id]
      );
      const row = remaining.rows[0];
      const nextPaymentStatus = Number(row.verified_count) > 0 ? 'paid'
        : Number(row.pending_count) > 0 ? 'pending_verification' : 'failed';
      await client.query(
        'UPDATE orders SET payment_status=$1, updated_at=NOW() WHERE id=$2',
        [nextPaymentStatus, p.order_id]
      );
    }
    await client.query('COMMIT');
    res.json({
      ok: true,
      decision,
      message: decision === 'verified' ? 'پرداخت تأیید شد.' : 'پرداخت رد شد؛ سفارش خودکار لغو نشد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت نتیجه بررسی پرداخت ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.get('/api/admin/customers', requireAdmin, allowRoles('owner', 'manager', 'orders', 'support'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  try {
    const result = await pool.query(
      `SELECT c.id, c.full_name, c.phone, c.created_at,
              (SELECT COUNT(*)::integer FROM orders o WHERE o.customer_id = c.id) AS order_count,
              (SELECT COALESCE(SUM(o.total_toman), 0)::bigint FROM orders o
               WHERE o.customer_id = c.id AND o.status <> 'cancelled') AS total_purchase_toman,
              COALESCE(
                (SELECT json_agg(json_build_object(
                  'id', a.id, 'title', a.title, 'recipient_name', a.recipient_name,
                  'recipient_phone', a.recipient_phone, 'province', a.province,
                  'city', a.city, 'postal_code', a.postal_code,
                  'address', a.address, 'is_default', a.is_default
                ) ORDER BY a.is_default DESC, a.id DESC)
                 FROM customer_addresses a WHERE a.customer_id = c.id),
                '[]'::json
              ) AS addresses
       FROM customers c
       WHERE ($1 = '' OR c.phone ILIKE '%' || $1 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $1 || '%')
       ORDER BY c.created_at DESC
       LIMIT $2 OFFSET $3`,
      [search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت فهرست مشتریان ناموفق بود.' });
  }
});

app.patch('/api/admin/customers/:id', requireAdmin, allowRoles('owner', 'manager', 'support'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه مشتری معتبر نیست.' });
  const fullName = req.body && req.body.full_name;
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 160) {
    return res.status(400).json({ error: 'نام مشتری باید بین ۱ تا ۱۶۰ نویسه باشد.' });
  }
  try {
    const result = await pool.query(
      'UPDATE customers SET full_name=$1, updated_at=NOW() WHERE id=$2 RETURNING id, full_name, phone, updated_at',
      [fullName.trim(), req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'مشتری پیدا نشد.' });
    res.json({ item: result.rows[0] });
  } catch (_error) {
    res.status(500).json({ error: 'ویرایش اطلاعات مشتری ناموفق بود.' });
  }
});


app.patch('/api/admin/products/:id/reorder-point', requireAdmin, allowRoles('owner','manager','warehouse'), async (req,res)=>{
 if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
 const value=req.body&&req.body.reorder_point;
 if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>1000000))return res.status(400).json({error:'نقطه سفارش باید عدد صحیح بین صفر تا یک میلیون یا خالی باشد.'});
 try{
  const result=await pool.query('UPDATE products SET reorder_point=$1,updated_at=NOW() WHERE id=$2 AND is_active=TRUE RETURNING id,reorder_point',[value,req.params.id]);
  if(!result.rowCount)return res.status(404).json({error:'محصول فعال پیدا نشد.'});
  res.json({item:result.rows[0],message:value===null?'حد هشدار اختصاصی پاک شد و حد عمومی اعمال می‌شود.':'نقطه سفارش اختصاصی ذخیره شد.'});
 }catch(_error){res.status(503).json({error:'ذخیره نقطه سفارش ناموفق بود؛ migration مربوط باید اجرا شده باشد.'});}
});

app.get('/api/admin/inventory', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const lowStockOnly = req.query.low_stock === 'true';
  const thresholdRaw = Number.parseInt(req.query.threshold, 10);
  const threshold = Number.isSafeInteger(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 1000000 ? thresholdRaw : 5;
  try {
    const result = await pool.query(
      `SELECT p.id, p.sku, p.name, p.stock_quantity, p.reorder_point, p.is_active,
              c.name AS category_name,
              COALESCE(last_move.created_at, p.created_at) AS last_stock_activity
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN LATERAL (
         SELECT sm.created_at FROM stock_movements sm
         WHERE sm.product_id = p.id ORDER BY sm.created_at DESC LIMIT 1
       ) last_move ON TRUE
       WHERE ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR COALESCE(p.sku, '') ILIKE '%' || $1 || '%')
         AND (NOT $2 OR p.stock_quantity <= COALESCE(p.reorder_point,$5))
       ORDER BY p.stock_quantity ASC, p.name ASC
       LIMIT $3 OFFSET $4`,
      [search, lowStockOnly, limit, offset, threshold]
    );
    const summary = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE is_active=TRUE)::int AS active_products,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity=0)::int AS out_of_stock,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity>0 AND stock_quantity<=COALESCE(reorder_point,$1))::int AS low_stock
       FROM products`,
      [threshold]
    );
    res.json({ items: result.rows, summary: summary.rows[0], threshold, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت موجودی انبار ناموفق بود.' });
  }
});

app.get('/api/admin/inventory/:productId/history', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  try {
    const product = await pool.query(
      'SELECT id, sku, name, stock_quantity FROM products WHERE id=$1',
      [req.params.productId]
    );
    if (!product.rowCount) return res.status(404).json({ error: 'کالا پیدا نشد.' });
    const movements = await pool.query(
      `SELECT sm.id, sm.movement_type, sm.quantity_change, sm.note, sm.created_at,
              a.full_name AS admin_name
       FROM stock_movements sm
       LEFT JOIN admins a ON a.id = sm.admin_id
       WHERE sm.product_id=$1
       ORDER BY sm.created_at DESC LIMIT $2`,
      [req.params.productId, limit]
    );
    res.json({ product: product.rows[0], movements: movements.rows });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سابقه موجودی ناموفق بود.' });
  }
});

app.post('/api/admin/inventory/:productId/movements', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const change = req.body && req.body.quantity_change;
  const type = req.body && req.body.movement_type;
  const note = req.body && req.body.note;
  const allowedTypes = ['purchase', 'return', 'adjustment'];
  if (!Number.isSafeInteger(change) || change === 0 || Math.abs(change) > 1000000) {
    return res.status(400).json({ error: 'تعداد تغییر موجودی باید عدد صحیح و غیرصفر باشد.' });
  }
  if (!allowedTypes.includes(type)) return res.status(400).json({ error: 'نوع گردش انبار معتبر نیست.' });
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
    return res.status(400).json({ error: 'توضیحات نباید بیشتر از ۵۰۰ نویسه باشد.' });
  }
  if ((type === 'purchase' || type === 'return') && change < 0) {
    return res.status(400).json({ error: 'ورود کالا باید با تعداد مثبت ثبت شود.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const product = await client.query(
      'SELECT id, stock_quantity FROM products WHERE id=$1 FOR UPDATE',
      [req.params.productId]
    );
    if (!product.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'کالا پیدا نشد.' });
    }
    const nextStock = product.rows[0].stock_quantity + change;
    if (nextStock < 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'موجودی انبار نمی‌تواند منفی شود.' });
    }
    if (nextStock > 2147483647) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'موجودی از حد مجاز بیشتر می‌شود.' });
    }
    await client.query(
      'UPDATE products SET stock_quantity=$1, updated_at=NOW() WHERE id=$2',
      [nextStock, req.params.productId]
    );
    const movement = await client.query(
      `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, movement_type, quantity_change, note, created_at`,
      [req.params.productId, req.admin.sub, type, change, note ? note.trim() : null]
    );
    await client.query('COMMIT');
    res.status(201).json({
      item: movement.rows[0],
      stock_quantity: nextStock,
      message: 'تغییر موجودی و سابقه آن با موفقیت ثبت شد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت گردش انبار ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.use(createCatalogExtraRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createOperationsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createGrowthRouter({ pool, publicSiteUrl: process.env.PUBLIC_SITE_URL }));
app.use(createGrowthAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createVariantsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createProductDetailRouter({ pool, validPositiveId }));
app.use(createProductDetailAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId, uploadDir: productImageUploadDir }));
app.use(createSearchRouter({ pool }));
const customerOtpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد درخواست کد ورود از این اتصال بیش از حد مجاز است.' }
});
const customerOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد تلاش برای تأیید کد بیش از حد مجاز است.' }
});
app.use('/api/customer/otp/request', customerOtpRequestLimiter);
app.use('/api/customer/otp/verify', customerOtpVerifyLimiter);
app.use(createCustomerCommerceRouter({ pool }));
app.use(createShippingQuotesRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createAnalyticsAdminRouter({ pool, requireAdmin, allowRoles }));

app.use((_req, res) => res.status(404).json({ error: 'مسیر موردنظر پیدا نشد.' }));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Online store API listening on port ${port}`);
});
+values.length);}
  fields.push('updated_at=NOW()');
  values.push(req.params.id);
  const client=await pool.connect().catch(()=>null);
  if(!client) return res.status(503).json({error:'پایگاه داده موقتاً در دسترس نیست.'});
  try {
    await client.query('BEGIN');
    const updated=await client.query(
      'UPDATE notification_templates SET '+fields.join(',')+' WHERE id=

const orderStatuses = ['pending_review', 'awaiting_payment', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'];
const orderTransitions = {
  pending_review: ['awaiting_payment', 'paid', 'preparing', 'cancelled'],
  awaiting_payment: ['paid', 'preparing', 'cancelled'],
  paid: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: []
};

app.get('/api/admin/orders', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !orderStatuses.includes(status)) return res.status(400).json({ error: 'وضعیت سفارش معتبر نیست.' });
  try {
    const result = await pool.query(
      `SELECT o.id, o.order_number, o.status, o.checkout_type, o.payment_method, o.payment_status,
              o.subtotal_toman, o.shipping_fee_toman, o.discount_toman, o.total_toman,
              o.shipping_quote_status, o.shipping_quote_note,
              o.created_at, c.full_name AS customer_name, c.phone AS customer_phone,
              COALESCE(json_agg(json_build_object(
                'product_name', oi.product_name_snapshot,
                'quantity', oi.quantity,
                'unit_price_toman', oi.unit_price_toman,
                'line_total_toman', oi.line_total_toman
              )) FILTER (WHERE oi.id IS NOT NULL), '[]'::json) AS items
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE ($1 = '' OR o.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%' OR c.phone ILIKE '%' || $2 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       GROUP BY o.id, c.id
       ORDER BY o.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سفارش‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/orders/:id/status', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
  const nextStatus = req.body && req.body.status;
  if (typeof nextStatus !== 'string' || !orderStatuses.includes(nextStatus)) {
    return res.status(400).json({ error: 'وضعیت جدید سفارش معتبر نیست.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT id, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    }
    const previousStatus = current.rows[0].status;
    if (nextStatus !== 'cancelled' && current.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'ابتدا هزینه ارسال باید توسط مشتری تأیید شود.' });
    }
    if (previousStatus === nextStatus) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, message: 'وضعیت سفارش تغییری نکرد.', status: previousStatus });
    }
    if (!orderTransitions[previousStatus] || !orderTransitions[previousStatus].includes(nextStatus)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این تغییر وضعیت برای سفارش مجاز نیست.' });
    }
    const approved = previousStatus === 'pending_review' && nextStatus !== 'cancelled';
    const updated = await client.query(
      `UPDATE orders
       SET status=$1,
           approved_by=CASE WHEN $2 THEN $3 ELSE approved_by END,
           approved_at=CASE WHEN $2 THEN NOW() ELSE approved_at END,
           updated_at=NOW()
       WHERE id=$4
       RETURNING id, order_number, status, payment_status, updated_at`,
      [nextStatus, approved, req.admin.sub, req.params.id]
    );
    await client.query('INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,actor_type,note) VALUES($1,$2,$3,$4,\'admin\',$5)',[req.params.id,previousStatus,nextStatus,req.admin.sub,typeof req.body.note==='string'?req.body.note.trim().slice(0,500)||null:null]);
    await client.query('COMMIT');
    res.json({ ok: true, item: updated.rows[0] });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'تغییر وضعیت سفارش ناموفق بود.' });
  } finally {
    client.release();
  }
});



app.get('/api/admin/payments', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !['pending', 'verified', 'rejected', 'failed', 'refunded'].includes(status)) {
    return res.status(400).json({ error: 'وضعیت پرداخت معتبر نیست.' });
  }
  try {
    const result = await pool.query(
      `SELECT pr.id, pr.order_id, pr.method, pr.amount_toman, pr.status,
              pr.gateway_reference, pr.receipt_image_url, pr.created_at,
              pr.verified_at, o.order_number, o.total_toman, o.status AS order_status,
              o.payment_status, c.full_name AS customer_name, c.phone AS customer_phone
       FROM payment_records pr
       JOIN orders o ON o.id = pr.order_id
       JOIN customers c ON c.id = o.customer_id
       WHERE ($1 = '' OR pr.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%'
              OR c.phone ILIKE '%' || $2 || '%'
              OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       ORDER BY pr.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت پرداخت‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/payments/:id/review', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه پرداخت معتبر نیست.' });
  const decision = req.body && req.body.decision;
  if (!['verified', 'rejected'].includes(decision)) {
    return res.status(400).json({ error: 'تصمیم بررسی باید تأیید یا رد باشد.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const payment = await client.query(
      'SELECT id, order_id, method, amount_toman, status FROM payment_records WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );
    if (!payment.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'پرداخت پیدا نشد.' });
    }
    const p = payment.rows[0];
    if (p.method !== 'card_transfer') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'بررسی دستی فقط برای پرداخت کارت‌به‌کارت مجاز است.' });
    }
    if (p.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این پرداخت قبلاً بررسی شده یا در وضعیت قابل بررسی نیست.' });
    }
    const order = await client.query(
      'SELECT id, total_toman, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE',
      [p.order_id]
    );
    if (!order.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش مربوط به پرداخت پیدا نشد.' });
    }
    if (decision === 'verified' && order.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت تا زمان تأیید هزینه ارسال توسط مشتری قابل تأیید نیست.' });
    }
    if (decision === 'verified' && ['cancelled', 'returned'].includes(order.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت سفارش لغوشده یا مرجوع‌شده قابل تأیید نیست؛ ابتدا وضعیت مالی سفارش را جداگانه بررسی کنید.' });
    }
    if (decision === 'verified' && String(p.amount_toman) !== String(order.rows[0].total_toman)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'مبلغ پرداخت با مبلغ نهایی سفارش یکسان نیست؛ ابتدا مغایرت را بررسی کنید.' });
    }
    if (decision === 'verified') {
      const alreadyVerified = await client.query(
        'SELECT id FROM payment_records WHERE order_id=$1 AND status=\'verified\' LIMIT 1',
        [p.order_id]
      );
      if (alreadyVerified.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'برای این سفارش قبلاً یک پرداخت تأیید شده است؛ از ثبت پرداخت تکراری خودداری شد.' });
      }
    }
    await client.query(
      `UPDATE payment_records
       SET status=$1, verified_by=$2, verified_at=NOW()
       WHERE id=$3`,
      [decision, req.admin.sub, p.id]
    );
    if (decision === 'verified') {
      await client.query(
        `UPDATE orders
         SET payment_status='paid',
             status=CASE WHEN status='awaiting_payment' THEN 'paid' ELSE status END,
             updated_at=NOW()
         WHERE id=$1`,
        [p.order_id]
      );
    } else {
      const remaining = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE status='verified')::integer AS verified_count,
           COUNT(*) FILTER (WHERE status='pending')::integer AS pending_count
         FROM payment_records WHERE order_id=$1`,
        [p.order_id]
      );
      const row = remaining.rows[0];
      const nextPaymentStatus = Number(row.verified_count) > 0 ? 'paid'
        : Number(row.pending_count) > 0 ? 'pending_verification' : 'failed';
      await client.query(
        'UPDATE orders SET payment_status=$1, updated_at=NOW() WHERE id=$2',
        [nextPaymentStatus, p.order_id]
      );
    }
    await client.query('COMMIT');
    res.json({
      ok: true,
      decision,
      message: decision === 'verified' ? 'پرداخت تأیید شد.' : 'پرداخت رد شد؛ سفارش خودکار لغو نشد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت نتیجه بررسی پرداخت ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.get('/api/admin/customers', requireAdmin, allowRoles('owner', 'manager', 'orders', 'support'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  try {
    const result = await pool.query(
      `SELECT c.id, c.full_name, c.phone, c.created_at,
              (SELECT COUNT(*)::integer FROM orders o WHERE o.customer_id = c.id) AS order_count,
              (SELECT COALESCE(SUM(o.total_toman), 0)::bigint FROM orders o
               WHERE o.customer_id = c.id AND o.status <> 'cancelled') AS total_purchase_toman,
              COALESCE(
                (SELECT json_agg(json_build_object(
                  'id', a.id, 'title', a.title, 'recipient_name', a.recipient_name,
                  'recipient_phone', a.recipient_phone, 'province', a.province,
                  'city', a.city, 'postal_code', a.postal_code,
                  'address', a.address, 'is_default', a.is_default
                ) ORDER BY a.is_default DESC, a.id DESC)
                 FROM customer_addresses a WHERE a.customer_id = c.id),
                '[]'::json
              ) AS addresses
       FROM customers c
       WHERE ($1 = '' OR c.phone ILIKE '%' || $1 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $1 || '%')
       ORDER BY c.created_at DESC
       LIMIT $2 OFFSET $3`,
      [search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت فهرست مشتریان ناموفق بود.' });
  }
});

app.patch('/api/admin/customers/:id', requireAdmin, allowRoles('owner', 'manager', 'support'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه مشتری معتبر نیست.' });
  const fullName = req.body && req.body.full_name;
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 160) {
    return res.status(400).json({ error: 'نام مشتری باید بین ۱ تا ۱۶۰ نویسه باشد.' });
  }
  try {
    const result = await pool.query(
      'UPDATE customers SET full_name=$1, updated_at=NOW() WHERE id=$2 RETURNING id, full_name, phone, updated_at',
      [fullName.trim(), req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'مشتری پیدا نشد.' });
    res.json({ item: result.rows[0] });
  } catch (_error) {
    res.status(500).json({ error: 'ویرایش اطلاعات مشتری ناموفق بود.' });
  }
});


app.patch('/api/admin/products/:id/reorder-point', requireAdmin, allowRoles('owner','manager','warehouse'), async (req,res)=>{
 if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
 const value=req.body&&req.body.reorder_point;
 if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>1000000))return res.status(400).json({error:'نقطه سفارش باید عدد صحیح بین صفر تا یک میلیون یا خالی باشد.'});
 try{
  const result=await pool.query('UPDATE products SET reorder_point=$1,updated_at=NOW() WHERE id=$2 AND is_active=TRUE RETURNING id,reorder_point',[value,req.params.id]);
  if(!result.rowCount)return res.status(404).json({error:'محصول فعال پیدا نشد.'});
  res.json({item:result.rows[0],message:value===null?'حد هشدار اختصاصی پاک شد و حد عمومی اعمال می‌شود.':'نقطه سفارش اختصاصی ذخیره شد.'});
 }catch(_error){res.status(503).json({error:'ذخیره نقطه سفارش ناموفق بود؛ migration مربوط باید اجرا شده باشد.'});}
});

app.get('/api/admin/inventory', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const lowStockOnly = req.query.low_stock === 'true';
  const thresholdRaw = Number.parseInt(req.query.threshold, 10);
  const threshold = Number.isSafeInteger(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 1000000 ? thresholdRaw : 5;
  try {
    const result = await pool.query(
      `SELECT p.id, p.sku, p.name, p.stock_quantity, p.reorder_point, p.is_active,
              c.name AS category_name,
              COALESCE(last_move.created_at, p.created_at) AS last_stock_activity
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN LATERAL (
         SELECT sm.created_at FROM stock_movements sm
         WHERE sm.product_id = p.id ORDER BY sm.created_at DESC LIMIT 1
       ) last_move ON TRUE
       WHERE ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR COALESCE(p.sku, '') ILIKE '%' || $1 || '%')
         AND (NOT $2 OR p.stock_quantity <= COALESCE(p.reorder_point,$5))
       ORDER BY p.stock_quantity ASC, p.name ASC
       LIMIT $3 OFFSET $4`,
      [search, lowStockOnly, limit, offset, threshold]
    );
    const summary = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE is_active=TRUE)::int AS active_products,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity=0)::int AS out_of_stock,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity>0 AND stock_quantity<=COALESCE(reorder_point,$1))::int AS low_stock
       FROM products`,
      [threshold]
    );
    res.json({ items: result.rows, summary: summary.rows[0], threshold, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت موجودی انبار ناموفق بود.' });
  }
});

app.get('/api/admin/inventory/:productId/history', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  try {
    const product = await pool.query(
      'SELECT id, sku, name, stock_quantity FROM products WHERE id=$1',
      [req.params.productId]
    );
    if (!product.rowCount) return res.status(404).json({ error: 'کالا پیدا نشد.' });
    const movements = await pool.query(
      `SELECT sm.id, sm.movement_type, sm.quantity_change, sm.note, sm.created_at,
              a.full_name AS admin_name
       FROM stock_movements sm
       LEFT JOIN admins a ON a.id = sm.admin_id
       WHERE sm.product_id=$1
       ORDER BY sm.created_at DESC LIMIT $2`,
      [req.params.productId, limit]
    );
    res.json({ product: product.rows[0], movements: movements.rows });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سابقه موجودی ناموفق بود.' });
  }
});

app.post('/api/admin/inventory/:productId/movements', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const change = req.body && req.body.quantity_change;
  const type = req.body && req.body.movement_type;
  const note = req.body && req.body.note;
  const allowedTypes = ['purchase', 'return', 'adjustment'];
  if (!Number.isSafeInteger(change) || change === 0 || Math.abs(change) > 1000000) {
    return res.status(400).json({ error: 'تعداد تغییر موجودی باید عدد صحیح و غیرصفر باشد.' });
  }
  if (!allowedTypes.includes(type)) return res.status(400).json({ error: 'نوع گردش انبار معتبر نیست.' });
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
    return res.status(400).json({ error: 'توضیحات نباید بیشتر از ۵۰۰ نویسه باشد.' });
  }
  if ((type === 'purchase' || type === 'return') && change < 0) {
    return res.status(400).json({ error: 'ورود کالا باید با تعداد مثبت ثبت شود.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const product = await client.query(
      'SELECT id, stock_quantity FROM products WHERE id=$1 FOR UPDATE',
      [req.params.productId]
    );
    if (!product.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'کالا پیدا نشد.' });
    }
    const nextStock = product.rows[0].stock_quantity + change;
    if (nextStock < 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'موجودی انبار نمی‌تواند منفی شود.' });
    }
    if (nextStock > 2147483647) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'موجودی از حد مجاز بیشتر می‌شود.' });
    }
    await client.query(
      'UPDATE products SET stock_quantity=$1, updated_at=NOW() WHERE id=$2',
      [nextStock, req.params.productId]
    );
    const movement = await client.query(
      `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, movement_type, quantity_change, note, created_at`,
      [req.params.productId, req.admin.sub, type, change, note ? note.trim() : null]
    );
    await client.query('COMMIT');
    res.status(201).json({
      item: movement.rows[0],
      stock_quantity: nextStock,
      message: 'تغییر موجودی و سابقه آن با موفقیت ثبت شد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت گردش انبار ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.use(createCatalogExtraRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createOperationsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createGrowthRouter({ pool, publicSiteUrl: process.env.PUBLIC_SITE_URL }));
app.use(createGrowthAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createVariantsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createProductDetailRouter({ pool, validPositiveId }));
app.use(createProductDetailAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId, uploadDir: productImageUploadDir }));
app.use(createSearchRouter({ pool }));
const customerOtpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد درخواست کد ورود از این اتصال بیش از حد مجاز است.' }
});
const customerOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد تلاش برای تأیید کد بیش از حد مجاز است.' }
});
app.use('/api/customer/otp/request', customerOtpRequestLimiter);
app.use('/api/customer/otp/verify', customerOtpVerifyLimiter);
app.use(createCustomerCommerceRouter({ pool }));
app.use(createShippingQuotesRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createAnalyticsAdminRouter({ pool, requireAdmin, allowRoles }));

app.use((_req, res) => res.status(404).json({ error: 'مسیر موردنظر پیدا نشد.' }));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Online store API listening on port ${port}`);
});
+values.length+' RETURNING id,event_key,channel,subject,body,is_active,updated_at',
      values
    );
    if(!updated.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'قالب پیام پیدا نشد.'});}
    let cancelled=0;
    if(body.is_active===false){
      const stopped=await client.query("UPDATE notification_outbox SET status='cancelled',last_error='قالب پیام توسط مدیر غیرفعال شد' WHERE event_key=$1 AND channel=$2 AND status IN ('queued','failed') RETURNING id",[updated.rows[0].event_key,updated.rows[0].channel]);
      cancelled=stopped.rowCount;
    }
    await client.query('COMMIT');
    res.json({
      item:updated.rows[0],
      cancelled_pending:cancelled,
      message:body.is_active===false?'قالب پیام غیرفعال شد و پیام‌های در صف نیز متوقف شدند.':body.is_active===true?'قالب پیام فعال شد.':'تغییرات متن پیام ذخیره شد. پیام‌های جدید از متن ویرایش‌شده استفاده می‌کنند.'
    });
  } catch(_error){await client.query('ROLLBACK');res.status(503).json({error:'ذخیره تغییرات پیام ناموفق بود.'});}
  finally{client.release();}
});

const orderStatuses = ['pending_review', 'awaiting_payment', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled', 'returned'];
const orderTransitions = {
  pending_review: ['awaiting_payment', 'paid', 'preparing', 'cancelled'],
  awaiting_payment: ['paid', 'preparing', 'cancelled'],
  paid: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: []
};

app.get('/api/admin/orders', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !orderStatuses.includes(status)) return res.status(400).json({ error: 'وضعیت سفارش معتبر نیست.' });
  try {
    const result = await pool.query(
      `SELECT o.id, o.order_number, o.status, o.checkout_type, o.payment_method, o.payment_status,
              o.subtotal_toman, o.shipping_fee_toman, o.discount_toman, o.total_toman,
              o.shipping_quote_status, o.shipping_quote_note,
              o.created_at, c.full_name AS customer_name, c.phone AS customer_phone,
              COALESCE(json_agg(json_build_object(
                'product_name', oi.product_name_snapshot,
                'quantity', oi.quantity,
                'unit_price_toman', oi.unit_price_toman,
                'line_total_toman', oi.line_total_toman
              )) FILTER (WHERE oi.id IS NOT NULL), '[]'::json) AS items
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE ($1 = '' OR o.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%' OR c.phone ILIKE '%' || $2 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       GROUP BY o.id, c.id
       ORDER BY o.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سفارش‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/orders/:id/status', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
  const nextStatus = req.body && req.body.status;
  if (typeof nextStatus !== 'string' || !orderStatuses.includes(nextStatus)) {
    return res.status(400).json({ error: 'وضعیت جدید سفارش معتبر نیست.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT id, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش پیدا نشد.' });
    }
    const previousStatus = current.rows[0].status;
    if (nextStatus !== 'cancelled' && current.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'ابتدا هزینه ارسال باید توسط مشتری تأیید شود.' });
    }
    if (previousStatus === nextStatus) {
      await client.query('ROLLBACK');
      return res.json({ ok: true, message: 'وضعیت سفارش تغییری نکرد.', status: previousStatus });
    }
    if (!orderTransitions[previousStatus] || !orderTransitions[previousStatus].includes(nextStatus)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این تغییر وضعیت برای سفارش مجاز نیست.' });
    }
    const approved = previousStatus === 'pending_review' && nextStatus !== 'cancelled';
    const updated = await client.query(
      `UPDATE orders
       SET status=$1,
           approved_by=CASE WHEN $2 THEN $3 ELSE approved_by END,
           approved_at=CASE WHEN $2 THEN NOW() ELSE approved_at END,
           updated_at=NOW()
       WHERE id=$4
       RETURNING id, order_number, status, payment_status, updated_at`,
      [nextStatus, approved, req.admin.sub, req.params.id]
    );
    await client.query('INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,actor_type,note) VALUES($1,$2,$3,$4,\'admin\',$5)',[req.params.id,previousStatus,nextStatus,req.admin.sub,typeof req.body.note==='string'?req.body.note.trim().slice(0,500)||null:null]);
    await client.query('COMMIT');
    res.json({ ok: true, item: updated.rows[0] });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'تغییر وضعیت سفارش ناموفق بود.' });
  } finally {
    client.release();
  }
});



app.get('/api/admin/payments', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (status && !['pending', 'verified', 'rejected', 'failed', 'refunded'].includes(status)) {
    return res.status(400).json({ error: 'وضعیت پرداخت معتبر نیست.' });
  }
  try {
    const result = await pool.query(
      `SELECT pr.id, pr.order_id, pr.method, pr.amount_toman, pr.status,
              pr.gateway_reference, pr.receipt_image_url, pr.created_at,
              pr.verified_at, o.order_number, o.total_toman, o.status AS order_status,
              o.payment_status, c.full_name AS customer_name, c.phone AS customer_phone
       FROM payment_records pr
       JOIN orders o ON o.id = pr.order_id
       JOIN customers c ON c.id = o.customer_id
       WHERE ($1 = '' OR pr.status = $1)
         AND ($2 = '' OR o.order_number ILIKE '%' || $2 || '%'
              OR c.phone ILIKE '%' || $2 || '%'
              OR COALESCE(c.full_name, '') ILIKE '%' || $2 || '%')
       ORDER BY pr.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت پرداخت‌ها ناموفق بود.' });
  }
});

app.patch('/api/admin/payments/:id/review', requireAdmin, allowRoles('owner', 'manager', 'orders'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه پرداخت معتبر نیست.' });
  const decision = req.body && req.body.decision;
  if (!['verified', 'rejected'].includes(decision)) {
    return res.status(400).json({ error: 'تصمیم بررسی باید تأیید یا رد باشد.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const payment = await client.query(
      'SELECT id, order_id, method, amount_toman, status FROM payment_records WHERE id=$1 FOR UPDATE',
      [req.params.id]
    );
    if (!payment.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'پرداخت پیدا نشد.' });
    }
    const p = payment.rows[0];
    if (p.method !== 'card_transfer') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'بررسی دستی فقط برای پرداخت کارت‌به‌کارت مجاز است.' });
    }
    if (p.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'این پرداخت قبلاً بررسی شده یا در وضعیت قابل بررسی نیست.' });
    }
    const order = await client.query(
      'SELECT id, total_toman, status, shipping_quote_status FROM orders WHERE id=$1 FOR UPDATE',
      [p.order_id]
    );
    if (!order.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'سفارش مربوط به پرداخت پیدا نشد.' });
    }
    if (decision === 'verified' && order.rows[0].shipping_quote_status !== 'accepted') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت تا زمان تأیید هزینه ارسال توسط مشتری قابل تأیید نیست.' });
    }
    if (decision === 'verified' && ['cancelled', 'returned'].includes(order.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'پرداخت سفارش لغوشده یا مرجوع‌شده قابل تأیید نیست؛ ابتدا وضعیت مالی سفارش را جداگانه بررسی کنید.' });
    }
    if (decision === 'verified' && String(p.amount_toman) !== String(order.rows[0].total_toman)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'مبلغ پرداخت با مبلغ نهایی سفارش یکسان نیست؛ ابتدا مغایرت را بررسی کنید.' });
    }
    if (decision === 'verified') {
      const alreadyVerified = await client.query(
        'SELECT id FROM payment_records WHERE order_id=$1 AND status=\'verified\' LIMIT 1',
        [p.order_id]
      );
      if (alreadyVerified.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'برای این سفارش قبلاً یک پرداخت تأیید شده است؛ از ثبت پرداخت تکراری خودداری شد.' });
      }
    }
    await client.query(
      `UPDATE payment_records
       SET status=$1, verified_by=$2, verified_at=NOW()
       WHERE id=$3`,
      [decision, req.admin.sub, p.id]
    );
    if (decision === 'verified') {
      await client.query(
        `UPDATE orders
         SET payment_status='paid',
             status=CASE WHEN status='awaiting_payment' THEN 'paid' ELSE status END,
             updated_at=NOW()
         WHERE id=$1`,
        [p.order_id]
      );
    } else {
      const remaining = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE status='verified')::integer AS verified_count,
           COUNT(*) FILTER (WHERE status='pending')::integer AS pending_count
         FROM payment_records WHERE order_id=$1`,
        [p.order_id]
      );
      const row = remaining.rows[0];
      const nextPaymentStatus = Number(row.verified_count) > 0 ? 'paid'
        : Number(row.pending_count) > 0 ? 'pending_verification' : 'failed';
      await client.query(
        'UPDATE orders SET payment_status=$1, updated_at=NOW() WHERE id=$2',
        [nextPaymentStatus, p.order_id]
      );
    }
    await client.query('COMMIT');
    res.json({
      ok: true,
      decision,
      message: decision === 'verified' ? 'پرداخت تأیید شد.' : 'پرداخت رد شد؛ سفارش خودکار لغو نشد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت نتیجه بررسی پرداخت ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.get('/api/admin/customers', requireAdmin, allowRoles('owner', 'manager', 'orders', 'support'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  try {
    const result = await pool.query(
      `SELECT c.id, c.full_name, c.phone, c.created_at,
              (SELECT COUNT(*)::integer FROM orders o WHERE o.customer_id = c.id) AS order_count,
              (SELECT COALESCE(SUM(o.total_toman), 0)::bigint FROM orders o
               WHERE o.customer_id = c.id AND o.status <> 'cancelled') AS total_purchase_toman,
              COALESCE(
                (SELECT json_agg(json_build_object(
                  'id', a.id, 'title', a.title, 'recipient_name', a.recipient_name,
                  'recipient_phone', a.recipient_phone, 'province', a.province,
                  'city', a.city, 'postal_code', a.postal_code,
                  'address', a.address, 'is_default', a.is_default
                ) ORDER BY a.is_default DESC, a.id DESC)
                 FROM customer_addresses a WHERE a.customer_id = c.id),
                '[]'::json
              ) AS addresses
       FROM customers c
       WHERE ($1 = '' OR c.phone ILIKE '%' || $1 || '%' OR COALESCE(c.full_name, '') ILIKE '%' || $1 || '%')
       ORDER BY c.created_at DESC
       LIMIT $2 OFFSET $3`,
      [search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت فهرست مشتریان ناموفق بود.' });
  }
});

app.patch('/api/admin/customers/:id', requireAdmin, allowRoles('owner', 'manager', 'support'), async (req, res) => {
  if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه مشتری معتبر نیست.' });
  const fullName = req.body && req.body.full_name;
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 160) {
    return res.status(400).json({ error: 'نام مشتری باید بین ۱ تا ۱۶۰ نویسه باشد.' });
  }
  try {
    const result = await pool.query(
      'UPDATE customers SET full_name=$1, updated_at=NOW() WHERE id=$2 RETURNING id, full_name, phone, updated_at',
      [fullName.trim(), req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'مشتری پیدا نشد.' });
    res.json({ item: result.rows[0] });
  } catch (_error) {
    res.status(500).json({ error: 'ویرایش اطلاعات مشتری ناموفق بود.' });
  }
});


app.patch('/api/admin/products/:id/reorder-point', requireAdmin, allowRoles('owner','manager','warehouse'), async (req,res)=>{
 if(!validPositiveId(req.params.id))return res.status(400).json({error:'شناسه محصول معتبر نیست.'});
 const value=req.body&&req.body.reorder_point;
 if(value!==null&&(!Number.isSafeInteger(value)||value<0||value>1000000))return res.status(400).json({error:'نقطه سفارش باید عدد صحیح بین صفر تا یک میلیون یا خالی باشد.'});
 try{
  const result=await pool.query('UPDATE products SET reorder_point=$1,updated_at=NOW() WHERE id=$2 AND is_active=TRUE RETURNING id,reorder_point',[value,req.params.id]);
  if(!result.rowCount)return res.status(404).json({error:'محصول فعال پیدا نشد.'});
  res.json({item:result.rows[0],message:value===null?'حد هشدار اختصاصی پاک شد و حد عمومی اعمال می‌شود.':'نقطه سفارش اختصاصی ذخیره شد.'});
 }catch(_error){res.status(503).json({error:'ذخیره نقطه سفارش ناموفق بود؛ migration مربوط باید اجرا شده باشد.'});}
});

app.get('/api/admin/inventory', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const lowStockOnly = req.query.low_stock === 'true';
  const thresholdRaw = Number.parseInt(req.query.threshold, 10);
  const threshold = Number.isSafeInteger(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 1000000 ? thresholdRaw : 5;
  try {
    const result = await pool.query(
      `SELECT p.id, p.sku, p.name, p.stock_quantity, p.reorder_point, p.is_active,
              c.name AS category_name,
              COALESCE(last_move.created_at, p.created_at) AS last_stock_activity
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN LATERAL (
         SELECT sm.created_at FROM stock_movements sm
         WHERE sm.product_id = p.id ORDER BY sm.created_at DESC LIMIT 1
       ) last_move ON TRUE
       WHERE ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR COALESCE(p.sku, '') ILIKE '%' || $1 || '%')
         AND (NOT $2 OR p.stock_quantity <= COALESCE(p.reorder_point,$5))
       ORDER BY p.stock_quantity ASC, p.name ASC
       LIMIT $3 OFFSET $4`,
      [search, lowStockOnly, limit, offset, threshold]
    );
    const summary = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE is_active=TRUE)::int AS active_products,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity=0)::int AS out_of_stock,
              COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity>0 AND stock_quantity<=COALESCE(reorder_point,$1))::int AS low_stock
       FROM products`,
      [threshold]
    );
    res.json({ items: result.rows, summary: summary.rows[0], threshold, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت موجودی انبار ناموفق بود.' });
  }
});

app.get('/api/admin/inventory/:productId/history', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  try {
    const product = await pool.query(
      'SELECT id, sku, name, stock_quantity FROM products WHERE id=$1',
      [req.params.productId]
    );
    if (!product.rowCount) return res.status(404).json({ error: 'کالا پیدا نشد.' });
    const movements = await pool.query(
      `SELECT sm.id, sm.movement_type, sm.quantity_change, sm.note, sm.created_at,
              a.full_name AS admin_name
       FROM stock_movements sm
       LEFT JOIN admins a ON a.id = sm.admin_id
       WHERE sm.product_id=$1
       ORDER BY sm.created_at DESC LIMIT $2`,
      [req.params.productId, limit]
    );
    res.json({ product: product.rows[0], movements: movements.rows });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت سابقه موجودی ناموفق بود.' });
  }
});

app.post('/api/admin/inventory/:productId/movements', requireAdmin, allowRoles('owner', 'manager', 'warehouse'), async (req, res) => {
  if (!validPositiveId(req.params.productId)) return res.status(400).json({ error: 'شناسه کالا معتبر نیست.' });
  const change = req.body && req.body.quantity_change;
  const type = req.body && req.body.movement_type;
  const note = req.body && req.body.note;
  const allowedTypes = ['purchase', 'return', 'adjustment'];
  if (!Number.isSafeInteger(change) || change === 0 || Math.abs(change) > 1000000) {
    return res.status(400).json({ error: 'تعداد تغییر موجودی باید عدد صحیح و غیرصفر باشد.' });
  }
  if (!allowedTypes.includes(type)) return res.status(400).json({ error: 'نوع گردش انبار معتبر نیست.' });
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
    return res.status(400).json({ error: 'توضیحات نباید بیشتر از ۵۰۰ نویسه باشد.' });
  }
  if ((type === 'purchase' || type === 'return') && change < 0) {
    return res.status(400).json({ error: 'ورود کالا باید با تعداد مثبت ثبت شود.' });
  }
  let client;
  try {
    client = await pool.connect();
  } catch (_error) {
    return res.status(503).json({ error: 'اتصال به پایگاه داده موقتاً در دسترس نیست.' });
  }
  try {
    await client.query('BEGIN');
    const product = await client.query(
      'SELECT id, stock_quantity FROM products WHERE id=$1 FOR UPDATE',
      [req.params.productId]
    );
    if (!product.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'کالا پیدا نشد.' });
    }
    const nextStock = product.rows[0].stock_quantity + change;
    if (nextStock < 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'موجودی انبار نمی‌تواند منفی شود.' });
    }
    if (nextStock > 2147483647) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'موجودی از حد مجاز بیشتر می‌شود.' });
    }
    await client.query(
      'UPDATE products SET stock_quantity=$1, updated_at=NOW() WHERE id=$2',
      [nextStock, req.params.productId]
    );
    const movement = await client.query(
      `INSERT INTO stock_movements (product_id, admin_id, movement_type, quantity_change, note)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, movement_type, quantity_change, note, created_at`,
      [req.params.productId, req.admin.sub, type, change, note ? note.trim() : null]
    );
    await client.query('COMMIT');
    res.status(201).json({
      item: movement.rows[0],
      stock_quantity: nextStock,
      message: 'تغییر موجودی و سابقه آن با موفقیت ثبت شد.'
    });
  } catch (_error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'ثبت گردش انبار ناموفق بود.' });
  } finally {
    client.release();
  }
});

app.use(createCatalogExtraRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createOperationsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createGrowthRouter({ pool, publicSiteUrl: process.env.PUBLIC_SITE_URL }));
app.use(createGrowthAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createVariantsRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createProductDetailRouter({ pool, validPositiveId }));
app.use(createProductDetailAdminRouter({ pool, requireAdmin, allowRoles, validPositiveId, uploadDir: productImageUploadDir }));
app.use(createSearchRouter({ pool }));
const customerOtpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد درخواست کد ورود از این اتصال بیش از حد مجاز است.' }
});
const customerOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'تعداد تلاش برای تأیید کد بیش از حد مجاز است.' }
});
app.use('/api/customer/otp/request', customerOtpRequestLimiter);
app.use('/api/customer/otp/verify', customerOtpVerifyLimiter);
app.use(createCustomerCommerceRouter({ pool }));
app.use(createShippingQuotesRouter({ pool, requireAdmin, allowRoles, validPositiveId }));
app.use(createAnalyticsAdminRouter({ pool, requireAdmin, allowRoles }));

app.use((_req, res) => res.status(404).json({ error: 'مسیر موردنظر پیدا نشد.' }));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Online store API listening on port ${port}`);
});
