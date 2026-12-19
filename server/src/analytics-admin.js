const express = require('express');

module.exports = function createAnalyticsAdminRouter({ pool, requireAdmin, allowRoles }) {
  const router = express.Router();
  const managers = allowRoles('owner', 'manager');

  function validDate(value) {
    if (typeof value !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00.000Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function range(req, res) {
    const from = req.query.from;
    const to = req.query.to;
    if (!validDate(from) || !validDate(to) || to < from) {
      res.status(400).json({ error: 'بازه تاریخ معتبر نیست؛ تاریخ‌ها را به شکل YYYY-MM-DD وارد کنید.' });
      return null;
    }
    const days = (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000 + 1;
    if (days > 366) {
      res.status(400).json({ error: 'بازه گزارش حداکثر می‌تواند ۳۶۶ روز باشد.' });
      return null;
    }
    return { from, to, endExclusive: new Date(Date.parse(to + 'T00:00:00Z') + 86400000).toISOString() };
  }

  router.get('/api/admin/reports/sales', requireAdmin, managers, async (req, res) => {
    const dates = range(req, res);
    if (!dates) return;
    try {
      const [summary, daily, topProducts, paymentMethods] = await Promise.all([
        pool.query(
          `SELECT COUNT(*)::integer AS paid_orders,
                  COALESCE(SUM(total_toman),0)::text AS paid_revenue_toman,
                  COALESCE(SUM(subtotal_toman),0)::text AS items_revenue_toman,
                  COALESCE(SUM(shipping_fee_toman),0)::text AS shipping_revenue_toman,
                  COALESCE(SUM(discount_toman),0)::text AS discounts_toman
           FROM orders
           WHERE payment_status='paid' AND created_at >= $1::date AND created_at < $2::timestamptz`,
          [dates.from, dates.endExclusive]
        ),
        pool.query(
          `SELECT TO_CHAR(day::date,'YYYY-MM-DD') AS day,
                  COALESCE(SUM(o.total_toman),0)::text AS revenue_toman,
                  COUNT(o.id)::integer AS orders
           FROM generate_series($1::date, ($2::date - INTERVAL '1 day'), INTERVAL '1 day') day
           LEFT JOIN orders o ON o.created_at >= day AND o.created_at < day + INTERVAL '1 day'
             AND o.payment_status='paid'
           GROUP BY day ORDER BY day`,
          [dates.from, dates.endExclusive]
        ),
        pool.query(
          `SELECT oi.product_id, oi.product_name_snapshot AS product_name,
                  COALESCE(SUM(oi.quantity),0)::integer AS units_sold,
                  COALESCE(SUM(oi.line_total_toman),0)::text AS revenue_toman
           FROM order_items oi JOIN orders o ON o.id=oi.order_id
           WHERE o.payment_status='paid' AND o.created_at >= $1::date AND o.created_at < $2::timestamptz
           GROUP BY oi.product_id, oi.product_name_snapshot
           ORDER BY SUM(oi.quantity) DESC, SUM(oi.line_total_toman) DESC
           LIMIT 10`,
          [dates.from, dates.endExclusive]
        ),
        pool.query(
          `SELECT payment_method, COUNT(*)::integer AS orders,
                  COALESCE(SUM(total_toman),0)::text AS revenue_toman
           FROM orders
           WHERE payment_status='paid' AND created_at >= $1::date AND created_at < $2::timestamptz
           GROUP BY payment_method ORDER BY SUM(total_toman) DESC`,
          [dates.from, dates.endExclusive]
        )
      ]);
      res.json({
        from: dates.from, to: dates.to,
        summary: summary.rows[0],
        daily: daily.rows,
        top_products: topProducts.rows,
        payment_methods: paymentMethods.rows,
        currency: 'toman',
        revenue_basis: 'فقط سفارش‌های پرداخت‌شده؛ مبلغ سود محاسبه نمی‌شود.'
      });
    } catch (_error) {
      res.status(503).json({ error: 'گزارش فروش فعلاً در دسترس نیست.' });
    }
  });

  router.get('/api/admin/reports/inventory', requireAdmin, managers, async (_req, res) => {
    try {
      const [summary, lowStock, topStock] = await Promise.all([
        pool.query(
          `SELECT COUNT(*) FILTER (WHERE is_active=TRUE)::integer AS active_products,
                  COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity=0)::integer AS out_of_stock,
                  COUNT(*) FILTER (WHERE is_active=TRUE AND stock_quantity BETWEEN 1 AND 5)::integer AS low_stock_at_five,
                  COALESCE(SUM(stock_quantity) FILTER (WHERE is_active=TRUE),0)::text AS total_units,
                  COALESCE(SUM(stock_quantity::numeric * price_toman) FILTER (WHERE is_active=TRUE),0)::text AS retail_value_toman
           FROM products`
        ),
        pool.query(
          `SELECT id,name,sku,stock_quantity,price_toman
           FROM products WHERE is_active=TRUE AND stock_quantity BETWEEN 0 AND 5
           ORDER BY stock_quantity ASC,name ASC LIMIT 100`
        ),
        pool.query(
          `SELECT id,name,sku,stock_quantity,price_toman
           FROM products WHERE is_active=TRUE AND stock_quantity>0
           ORDER BY stock_quantity DESC,name ASC LIMIT 10`
        )
      ]);
      res.json({
        summary: summary.rows[0], low_stock: lowStock.rows, highest_stock: topStock.rows,
        currency: 'toman',
        retail_value_note: 'ارزش موجودی بر اساس قیمت فروش فعلی است، نه بهای تمام‌شده و نه سود.'
      });
    } catch (_error) {
      res.status(503).json({ error: 'گزارش انبار فعلاً در دسترس نیست.' });
    }
  });

  return router;
};
