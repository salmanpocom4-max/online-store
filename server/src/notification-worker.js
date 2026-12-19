require('dotenv').config();
const { pool } = require('./pool');

const POLL_MS = Math.max(Number(process.env.NOTIFICATION_POLL_MS) || 3000, 1000);
const MAX_ATTEMPTS = 8;

function providerFor(channel) {
  if (channel === 'sms') return { url: process.env.SMS_DELIVERY_URL, token: process.env.SMS_DELIVERY_TOKEN };
  if (channel === 'email') return { url: process.env.EMAIL_DELIVERY_URL, token: process.env.EMAIL_DELIVERY_TOKEN };
  return null;
}

async function claimOne() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id,channel,recipient,subject,body,attempts
       FROM notification_outbox n
       WHERE (NOT EXISTS (SELECT 1 FROM notification_templates t WHERE t.event_key=n.event_key AND t.channel=n.channel)
          OR EXISTS (SELECT 1 FROM notification_templates t WHERE t.event_key=n.event_key AND t.channel=n.channel AND t.is_active=TRUE))
         AND ((status IN ('queued','failed') AND next_attempt_at<=NOW())
          OR (status='processing' AND next_attempt_at<=NOW()))
         AND attempts<$1
       ORDER BY next_attempt_at,created_at,id
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
      [MAX_ATTEMPTS]
    );
    if (!result.rowCount) {
      await client.query('COMMIT');
      return null;
    }
    const item = result.rows[0];
    await client.query(
      "UPDATE notification_outbox SET status='processing',attempts=attempts+1,last_error=NULL,next_attempt_at=NOW()+INTERVAL '10 minutes' WHERE id=$1",
      [item.id]
    );
    await client.query('COMMIT');
    return { ...item, attempts: Number(item.attempts) + 1 };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function deliver(item) {
  const provider = providerFor(item.channel);
  if (!provider || !provider.url || !provider.token || !/^https:\/\//i.test(provider.url)) {
    throw new Error('Delivery provider is not configured for channel ' + item.channel);
  }
  const response = await fetch(provider.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + provider.token },
    body: JSON.stringify({ to: item.recipient, subject: item.subject || undefined, message: item.body }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('Provider returned HTTP ' + response.status);
  let payload = {};
  try { payload = await response.json(); } catch {}
  return typeof payload.message_id === 'string' ? payload.message_id.slice(0,180) : null;
}

async function markSent(item, providerMessageId) {
  await pool.query(
    "UPDATE notification_outbox SET status='sent',provider_message_id=$1,sent_at=NOW(),last_error=NULL WHERE id=$2 AND status='processing'",
    [providerMessageId,item.id]
  );
}

async function markFailed(item, error) {
  const safeError = String(error && error.message || 'Delivery failed').slice(0,1000);
  const delaySeconds = Math.min(3600, 30 * (2 ** Math.max(0,item.attempts - 1)));
  await pool.query(
    `UPDATE notification_outbox
     SET status='failed',last_error=$1,
         next_attempt_at=NOW()+($2::integer * INTERVAL '1 second')
     WHERE id=$3 AND status='processing'`,
    [safeError,delaySeconds,item.id]
  );
}

async function runOne() {
  const item = await claimOne();
  if (!item) return false;
  try {
    const messageId = await deliver(item);
    await markSent(item,messageId);
    process.stdout.write('Notification ' + item.id + ' delivered.\\n');
  } catch (error) {
    await markFailed(item,error);
    process.stderr.write('Notification ' + item.id + ' failed: ' + String(error.message || error) + '\\n');
  }
  return true;
}

let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

async function main() {
  process.stdout.write('Notification worker started.\\n');
  while (!stopping) {
    try {
      const processed = await runOne();
      if (!processed) await new Promise(resolve => setTimeout(resolve,POLL_MS));
    } catch (error) {
      process.stderr.write('Notification worker error: ' + String(error.message || error) + '\\n');
      await new Promise(resolve => setTimeout(resolve,POLL_MS));
    }
  }
  await pool.end();
}

main().catch(error => {
  process.stderr.write(String(error.stack || error) + '\\n');
  process.exitCode = 1;
});
