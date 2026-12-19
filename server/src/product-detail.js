const express = require('express');

module.exports = function createProductDetailRouter({ pool, validPositiveId }) {
  const router = express.Router();
  router.get('/api/products/:id/detail', async (req, res) => {
    if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه محصول معتبر نیست.' });
    try {
      const productResult = await pool.query(
        `SELECT p.id,p.sku,p.technical_code,p.name,p.slug,p.description,p.price_toman,
                p.original_price_toman,p.stock_quantity,p.image_url,p.country_of_origin,
                b.name AS brand_name,c.name AS category_name
         FROM products p LEFT JOIN brands b ON b.id=p.brand_id
         LEFT JOIN categories c ON c.id=p.category_id
         WHERE p.id=$1 AND p.is_active=TRUE`, [req.params.id]);
      if (!productResult.rowCount) return res.status(404).json({ error: 'محصول پیدا نشد.' });
      const [images, attributes, compatibility, relations, reviews, rating] = await Promise.all([
        pool.query('SELECT id,image_url,alt_text,sort_order,is_primary FROM product_images WHERE product_id=$1 AND is_active=TRUE ORDER BY is_primary DESC,sort_order,id',[req.params.id]),
        pool.query('SELECT pa.name,pa.unit,pav.value FROM product_attribute_values pav JOIN product_attributes pa ON pa.id=pav.attribute_id WHERE pav.product_id=$1 AND pa.is_active=TRUE ORDER BY pa.sort_order,pa.name',[req.params.id]),
        pool.query('SELECT motorcycle_make,motorcycle_model,model_year_from,model_year_to,notes FROM product_motorcycle_compatibility WHERE product_id=$1 ORDER BY motorcycle_make,motorcycle_model',[req.params.id]),
        pool.query(`SELECT r.relation_type,p.id,p.name,p.slug,p.price_toman,p.image_url
          FROM product_relations r JOIN products p ON p.id=r.related_product_id
          WHERE r.product_id=$1 AND p.is_active=TRUE ORDER BY r.relation_type,r.sort_order LIMIT 24`,[req.params.id]),
        pool.query(`SELECT r.id,r.rating,r.title,r.body,r.created_at,c.full_name
          FROM product_reviews r JOIN customers c ON c.id=r.customer_id
          WHERE r.product_id=$1 AND r.status='approved' ORDER BY r.created_at DESC LIMIT 30`,[req.params.id]),
        pool.query("SELECT COALESCE(ROUND(AVG(rating)::numeric,1),0) AS average,COUNT(*)::integer AS count FROM product_reviews WHERE product_id=$1 AND status='approved'",[req.params.id])
      ]);
      res.json({
        item: productResult.rows[0], images: images.rows, specifications: attributes.rows,
        compatibility: compatibility.rows,
        similar_products: relations.rows.filter(x => x.relation_type === 'similar'),
        complementary_products: relations.rows.filter(x => x.relation_type === 'complementary'),
        reviews: reviews.rows, rating: rating.rows[0]
      });
    } catch (error) {
      console.error('Product detail failed:', error.message);
      res.status(503).json({ error: 'اطلاعات صفحه محصول فعلاً در دسترس نیست.' });
    }
  });
  return router;
};
