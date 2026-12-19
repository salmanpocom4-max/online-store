-- Notification templates, delivery queue, and customer channel preferences.
-- Additive migration: creates notification objects only; does not delete or rewrite existing store data.

CREATE TABLE IF NOT EXISTS notification_templates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key VARCHAR(100) NOT NULL,
  channel VARCHAR(10) NOT NULL CHECK (channel IN ('sms','email')),
  subject VARCHAR(200),
  body TEXT NOT NULL CHECK (length(btrim(body)) > 0),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_key, channel)
);

CREATE TABLE IF NOT EXISTS notification_outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  channel VARCHAR(10) NOT NULL CHECK (channel IN ('sms','email')),
  event_key VARCHAR(100) NOT NULL,
  recipient VARCHAR(254) NOT NULL CHECK (length(btrim(recipient)) > 0),
  subject VARCHAR(200),
  body TEXT NOT NULL CHECK (length(btrim(body)) > 0),
  status VARCHAR(16) NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','failed','sent','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error VARCHAR(1000),
  provider_message_id VARCHAR(180),
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_ready
  ON notification_outbox(status, next_attempt_at, created_at, id);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_event_channel
  ON notification_outbox(event_key, channel, status);

CREATE TABLE IF NOT EXISTS notification_preferences (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  channel VARCHAR(10) NOT NULL CHECK (channel IN ('sms','email')),
  transactional_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (customer_id, channel)
);

-- Keep the first transactional SMS template disabled until the store configures
-- a delivery provider and explicitly enables it from the admin panel.
INSERT INTO notification_templates(event_key,channel,subject,body,is_active)
VALUES (
  'order.created',
  'sms',
  NULL,
  'سفارش شما با شماره {{order_number}} ثبت شد. مبلغ سفارش: {{total_toman}} تومان.',
  FALSE
)
ON CONFLICT (event_key,channel) DO NOTHING;
