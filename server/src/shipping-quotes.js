const express = require('express');
const { enqueueOrderNotification } = require('./notification-queue');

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

  router.patch('/api/admin/orders/:id/shipment', requireAdmin,
    allowRoles('owner','manager','orders'), async (req,res) => {
      if (!validPositiveId(req.params.id)) return res.status(400).json({error:'شناسه سفارش معتبر نیست.'});
      const body=req.body||{};
      const carrier=typeof body.carrier==='string'?body.carrier.trim():'';
      const tracking=typeof body.tracking_number==='string'?body.tracking_number.trim():'';
      const trackingUrl=typeof body.tracking_url==='string'?body.tracking_url.trim():'';
      if(carrier.length>100||tracking.length>100||trackingUrl.length>500||(trackingUrl&&!/^https:\/\//i.test(trackingUrl))||/[<>\u0000-\u001f]/.test(carrier+tracking)) return res.status(400).json({error:'اطلاعات رهگیری معتبر نیست.'});
      if(!carrier&&!tracking&&!trackingUrl) return res.status(400).json({error:'حداقل یکی از اطلاعات ارسال را وارد کن.'});
      let client;
      try{client=await pool.connect();}catch(_error){return res.status(503).json({error:'پایگاه داده موقتاً در دسترس نیست.'});}
      try{
        await client.query('BEGIN');
        const current=await client.query('SELECT id,order_number,status,shipping_carrier,tracking_number,tracking_url FROM orders WHERE id=$1 FOR UPDATE',[req.params.id]);
        if(!current.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'سفارش پیدا نشد.'});}
        if(['cancelled','returned'].includes(current.rows[0].status)){await client.query('ROLLBACK');return res.status(409).json({error:'سفارش لغوشده یا مرجوع‌شده قابل ارسال نیست.'});}
        const previous=current.rows[0];
        const changed=(previous.shipping_carrier||null)!==(carrier||null)||(previous.tracking_number||null)!==(tracking||null)||(previous.tracking_url||null)!==(trackingUrl||null);
        const updated=await client.query(
          'UPDATE orders SET shipping_carrier=$1,tracking_number=$2,tracking_url=$3,shipped_at=COALESCE(shipped_at,NOW()),updated_at=NOW() WHERE id=$4 RETURNING id,order_number,status,shipping_carrier,tracking_number,tracking_url,shipped_at',
          [carrier||null,tracking||null,trackingUrl||null,req.params.id]
        );
        let notificationQueued=false;
        if(changed) {
          const shipmentEvent = await client.query(
            'INSERT INTO admin_audit_logs (admin_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8) RETURNING id',
            [req.admin.sub,'order.shipment_update','order',String(req.params.id),
              JSON.stringify({shipping_carrier:previous.shipping_carrier,tracking_number:previous.tracking_number,tracking_url:previous.tracking_url}),
              JSON.stringify({shipping_carrier:updated.rows[0].shipping_carrier,tracking_number:updated.rows[0].tracking_number,tracking_url:updated.rows[0].tracking_url,shipped_at:updated.rows[0].shipped_at}),
              req.ip||null,typeof req.get('user-agent')==='string'?req.get('user-agent').slice(0,1000):null]
          );
          notificationQueued=await enqueueOrderNotification(client,req.params.id,'order.tracking_updated',{
            tracking_number:tracking,carrier,tracking_url:trackingUrl,status:updated.rows[0].status
          },Number(shipmentEvent.rows[0].id));
        }
        await client.query('COMMIT');
        res.json({item:updated.rows[0],notification_queued:notificationQueued,message:'اطلاعات ارسال سفارش ثبت شد.'});
      }catch(_error){await client.query('ROLLBACK');res.status(503).json({error:'ثبت اطلاعات ارسال ناموفق بود.'});}
      finally{client.release();}
    });

  return router;
};
