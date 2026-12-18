require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { pool } = require('./pool');

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map(v => v.trim()) : false
}));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, service: 'online-store-api', database: 'connected' });
  } catch (_error) {
    res.status(503).json({ ok: false, service: 'online-store-api', database: 'unavailable' });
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

app.get('/api/products', async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 24, 1), 100);
  const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
  const categoryId = req.query.category ? Number.parseInt(req.query.category, 10) : null;
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';

  if (categoryId !== null && (!Number.isInteger(categoryId) || categoryId < 1)) {
    return res.status(400).json({ error: 'شناسه دسته‌بندی معتبر نیست.' });
  }

  try {
    const result = await pool.query(
      `SELECT p.id, p.sku, p.name, p.slug, p.description, p.price_toman,
              p.stock_quantity, p.image_url, c.name AS category_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.is_active = TRUE
         AND ($1::bigint IS NULL OR p.category_id = $1)
         AND ($2 = '' OR p.name ILIKE '%' || $2 || '%' OR COALESCE(p.sku, '') ILIKE '%' || $2 || '%')
       ORDER BY p.created_at DESC
       LIMIT $3 OFFSET $4`,
      [categoryId, search, limit, offset]
    );
    res.json({ items: result.rows, limit, offset });
  } catch (_error) {
    res.status(500).json({ error: 'دریافت محصولات با خطا روبه‌رو شد.' });
  }
});

app.use((_req, res) => res.status(404).json({ error: 'مسیر موردنظر پیدا نشد.' }));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Online store API listening on port ${port}`);
});
