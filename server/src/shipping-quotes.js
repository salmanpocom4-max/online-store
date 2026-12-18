const express = require('express');

module.exports = function createShippingQuotesRouter({ pool, requireAdmin, allowRoles, validPositiveId }) {
  const router = express.Router();

  router.patch('/api/admin/orders/:id/shipping-quote', requireAdmin,
    allowRoles('owner','manager','orders'), async (req,res) => {
      if (!validPositiveId(req.params.id)) return res.status(400).json({ error: 'شناسه سفارش معتبر نیست.' });
      const fee = req.body && req.body.shipping_fee_toman;
      const note = req.body && req.body.note;
      if (!Number.isSafeInteger(fee) || fee < 0 || fee > 1000000000000 ||
          (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 1000))) {
        return res.status(400).json({ error: 'هزینه ارسال یا توضیحات معتبر نیست.' });
      }
      let client;
      try { client = await pool.connect(); }
      catch (_error) { return res.status(503).json({ error: 'پایگاه داده موقتاً در دسترس نیست.' }); }
      try {
        await client.query('BEGIN');
        const current = await client.query(
          'SELECT id,status,subtotal_toman,discount_toman FROM orders WHERE id=$1 FOR UPDATE',
          [req.params.id]
        );
        if (!current.rowCount) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'سفارش پیدا نشد.' });
        }
        const order = current.rows[0];
        if (['cancelled','returned'].includes(order.status)) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'برای سفارش لغوشده یا مرجوع‌شده نمی‌توان هزینه ارسال تعیین کرد.' });
        }
        const total = Number(order.subtotal_toman) - Number(order.discount_toman) + fee;
        if (!Number.isSafeInteger(total) || total < 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'مبلغ نهایی سفارش معتبر نیست.' });
        }
        const updated = await client.query(
          `UPDATE orders SET shipping_fee_toman=$1,total_toman=$2,
             shipping_quote_status='pending_customer',shipping_quote_note=$3,updated_at=NOW()
           WHERE id=$4
           RETURNING id,order_number,status,subtotal_toman,shipping_fee_toman,discount_toman,total_toman,shipping_quote_status,shipping_quote_note`,
          [fee,total,note ? note.trim() : null,req.params.id]
        );
        await client.query(
          `INSERT INTO admin_audit_logs(admin_id,action,entity_type,entity_id,after_data,ip_address,user_agent)
           VALUES($1,'order.shipping_quote','order',$2,$3::jsonb,$4,$5)`,
          [req.admin.sub,String(req.params.id),JSON.stringify(updated.rows[0]),req.ip||null,
            typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
        );
        await client.query('COMMIT');
        res.json({ item: updated.rows[0], message: 'هزینه ارسال برای تأیید مشتری ثبت شد.' });
      } catch (_error) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: 'ثبت هزینه ارسال ناموفق بود.' });
      } finally { client.release(); }
    });

  return router;
};
