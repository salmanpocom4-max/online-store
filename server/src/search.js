const express = require('express');

function normalizeQuery(value) {
  return String(value || '').trim().slice(0, 100)
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

module.exports = function createSearchRouter({ pool }) {
  const router = express.Router();

  router.get('/api/search/suggestions', async (req, res) => {
    const q = normalizeQuery(req.query.q);
    if (q.length < 2) return res.json({ products: [], categories: [], brands: [] });
    try {
      const [products, categories, brands] = await Promise.all([
        pool.query(
          `SELECT p.id,p.name,p.slug,p.sku,p.price_toman,p.image_url,
                  b.name AS brand_name,
                  GREATEST(similarity(lower(p.name),lower($1)),
                    similarity(lower(COALESCE(p.sku,'')),lower($1)),
                    similarity(lower(COALESCE(b.name,'')),lower($1))) AS score
           FROM products p
           LEFT JOIN brands b ON b.id=p.brand_id
           WHERE p.is_active=TRUE AND (
             p.name ILIKE '%'||$1||'%' OR COALESCE(p.sku,'') ILIKE '%'||$1||'%'
             OR COALESCE(b.name,'') ILIKE '%'||$1||'%'
             OR similarity(lower(p.name),lower($1)) > 0.16
             OR similarity(lower(COALESCE(p.sku,'')),lower($1)) > 0.22
             OR EXISTS (SELECT 1 FROM product_attribute_values pav
                        WHERE pav.product_id=p.id AND
                        (pav.value ILIKE '%'||$1||'%' OR similarity(lower(pav.value),lower($1)) > 0.20))
             OR EXISTS (SELECT 1 FROM product_variants pv
                        WHERE pv.product_id=p.id AND pv.is_active=TRUE
                        AND (COALESCE(pv.sku,'') ILIKE '%'||$1||'%' OR
                             similarity(lower(COALESCE(pv.sku,'')),lower($1)) > 0.22))
           )
           ORDER BY score DESC,p.created_at DESC LIMIT 7`,
          [q]
        ),
        pool.query(
          `SELECT id,name,slug FROM categories
           WHERE is_active=TRUE AND (name ILIKE '%'||$1||'%' OR similarity(lower(name),lower($1))>0.18)
           ORDER BY similarity(lower(name),lower($1)) DESC,name LIMIT 4`, [q]
        ),
        pool.query(
          `SELECT id,name,slug FROM brands
           WHERE is_active=TRUE AND (name ILIKE '%'||$1||'%' OR similarity(lower(name),lower($1))>0.18)
           ORDER BY similarity(lower(name),lower($1)) DESC,name LIMIT 4`, [q]
        )
      ]);
      res.json({ products: products.rows, categories: categories.rows, brands: brands.rows });
    } catch (_error) {
      res.status(503).json({ error: 'پیشنهاد جست‌وجو فعلاً در دسترس نیست.' });
    }
  });

  return router;
};
