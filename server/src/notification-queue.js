const crypto = require('node:crypto');

const STATUS_LABELS = {
  pending_review: 'در انتظار بررسی فروشگاه',
  awaiting_payment: 'در انتظار پرداخت',
  paid: 'پرداخت تأیید شد',
  preparing: 'در حال آماده‌سازی',
  shipped: 'تحویل به شرکت حمل‌ونقل شد',
  delivered: 'تحویل مشتری شد',
  cancelled: 'لغو شد',
  returned: 'مرجوع شد'
};

async function enqueueOrderNotification(client, orderId, eventKey, variables = {}, occurrenceId) {
  if (!Number.isSafeInteger(Number(occurrenceId)) || Number(occurrenceId) <= 0) {
    throw new TypeError('A persisted positive event occurrence ID is required for notification deduplication.');
  }
  const result = await client.query(
    `SELECT o.id,o.order_number,o.total_toman,c.phone,nt.subject,nt.body
     FROM orders o
     JOIN customers c ON c.id=o.customer_id
     JOIN notification_templates nt ON nt.event_key=$2 AND nt.channel='sms' AND nt.is_active=TRUE
     LEFT JOIN notification_preferences np ON np.customer_id=c.id AND np.channel='sms'
     WHERE o.id=$1 AND COALESCE(np.transactional_enabled,TRUE)=TRUE
     LIMIT 1`,
    [orderId,eventKey]
  );
  if (!result.rowCount) return false;
  const row=result.rows[0];
  const values={
    order_number:String(row.order_number),
    total_toman:String(row.total_toman),
    status_label:STATUS_LABELS[variables.status] || '',
    tracking_number:String(variables.tracking_number || ''),
    carrier:String(variables.carrier || ''),
    tracking_url:String(variables.tracking_url || ''),
    ...variables
  };
  let message=String(row.body);
  let subject=row.subject || null;
  for(const [key,value] of Object.entries(values)){
    const safe=String(value ?? '');
    message=message.replace(new RegExp('\\{\\{'+key+'\\}\\}','g'),safe);
    if(subject)subject=subject.replace(new RegExp('\\{\\{'+key+'\\}\\}','g'),safe);
  }
  const dedupe=crypto.createHash('sha256').update(JSON.stringify([orderId,eventKey,Number(occurrenceId),values])).digest('hex');
  await client.query(
    `INSERT INTO notification_outbox(customer_id,channel,event_key,recipient,subject,body,dedupe_key)
     SELECT customer_id,'sms',$2,phone,$3,$4,$5 FROM orders WHERE id=$1
     ON CONFLICT(dedupe_key) DO NOTHING`,
    [orderId,eventKey,subject,message,dedupe]
  );
  return true;
}

module.exports={enqueueOrderNotification};
