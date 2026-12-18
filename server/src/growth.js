const express = require('express');

module.exports = function createGrowthRouter({ pool, publicSiteUrl }) {
  const router = express.Router();

  function validId(value) {
    return typeof value === 'string' && /^[1-9]\\d*$/.test(value) && Number.isSafeInteger(Number(value));
  }

  function xmlEscape(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
    })[ch]);
  }

  router.get('/api/products/:id/related', async (req, res) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 8, 1), 12);
    try {
      const result = await pool.query(
        `WITH target AS (
           SELECT id, category_id, brand_id FROM products
           WHERE id=$1 AND is_active=TRUE
         )
         SELECT p.id,p.name,p.slug,p.price_toman,p.image_url,p.stock_quantity,
                c.name AS category_name,b.name AS brand_name,
                (CASE WHEN p.category_id=t.category_id AND p.category_id IS NOT NULL THEN 3 ELSE 0 END
                 + CASE WHEN p.brand_id=t.brand_id AND p.brand_id IS NOT NULL THEN 2 ELSE 0 END
                 + COALESCE(attrs.shared_count,0))::integer AS relevance_score
         FROM target t
         JOIN products p ON p.id<>t.id AND p.is_active=TRUE
         LEFT JOIN categories c ON c.id=p.category_id
         LEFT JOIN brands b ON b.id=p.brand_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::integer AS shared_count
           FROM product_attribute_values a
           JOIN product_attribute_values other_a
             ON other_a.attribute_id=a.attribute_id AND other_a.value=a.value
           WHERE a.product_id=t.id AND other_a.product_id=p.id
         ) attrs ON TRUE
         WHERE (p.category_id=t.category_id AND p.category_id IS NOT NULL)
            OR (p.brand_id=t.brand_id AND p.brand_id IS NOT NULL)
            OR COALESCE(attrs.shared_count,0)>0
         ORDER BY relevance_score DESC,p.created_at DESC,p.id DESC
         LIMIT $2`,
        [req.params.id, limit]
      );
      res.json({ items: result.rows, strategy: 'category_brand_attributes' });
    } catch (_error) {
      res.status(503).json({ error: 'پیشنهاد محصولات فعلاً در دسترس نیست.' });
    }
  });

  router.get('/api/products/:id/reviews', async (req, res) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 50);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    try {
      const summary = await pool.query(
        `SELECT COUNT(*)::integer AS review_count,
                COALESCE(ROUND(AVG(rating)::numeric,1),0) AS average_rating
         FROM product_reviews WHERE product_id=$1 AND status='approved'`,
        [req.params.id]
      );
      const reviews = await pool.query(
        `SELECT r.id,r.rating,r.title,r.body,r.created_at,
                COALESCE(NULLIF(c.full_name,''),'خریدار') AS customer_name
         FROM product_reviews r JOIN customers c ON c.id=r.customer_id
         WHERE r.product_id=$1 AND r.status='approved'
         ORDER BY r.created_at DESC,r.id DESC LIMIT $2 OFFSET $3`,
        [req.params.id, limit, offset]
      );
      res.json({ summary: summary.rows[0], items: reviews.rows, limit, offset });
    } catch (_error) {
      res.status(503).json({ error: 'نظرات محصول فعلاً در دسترس نیست.' });
    }
  });

  router.get('/sitemap.xml', async (_req, res) => {
    if (!publicSiteUrl) return res.status(503).type('text/plain').send('PUBLIC_SITE_URL is not configured');
    try {
      const [products, categories] = await Promise.all([
        pool.query('SELECT slug,updated_at FROM products WHERE is_active=TRUE ORDER BY id'),
        pool.query('SELECT slug,updated_at FROM categories WHERE is_active=TRUE ORDER BY sort_order,id')
      ]);
      const base = publicSiteUrl.replace(/\\/+$/, '');
      const urls = [{ loc: base + '/', date: null }];
      for (const row of categories.rows) urls.push({ loc: base + '/category/' + encodeURIComponent(row.slug), date: row.updated_at });
      for (const row of products.rows) urls.push({ loc: base + '/product/' + encodeURIComponent(row.slug), date: row.updated_at });
      const body = '<?xml version="1.0" encoding="UTF-8"?>' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        urls.map(item => '<url><loc>' + xmlEscape(item.loc) + '</loc>' +
          (item.date ? '<lastmod>' + new Date(item.date).toISOString() + '</lastmod>' : '') + '</url>').join('') +
        '</urlset>';
      res.type('application/xml').send(body);
    } catch (_error) {
      res.status(503).type('text/plain').send('Sitemap is temporarily unavailable');
    }
  });

  router.get('/robots.txt', (_req, res) => {
    const sitemap = publicSiteUrl ? publicSiteUrl.replace(/\\/+$/, '') + '/sitemap.xml' : '';
    res.type('text/plain').send('User-agent: *\\nAllow: /\\nDisallow: /admin\\n' + (sitemap ? 'Sitemap: ' + sitemap + '\\n' : ''));
  });

  return router;
};
