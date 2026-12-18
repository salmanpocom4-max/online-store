-- Growth features foundation: wholesale pricing, notification queue and FX snapshots.
-- Additive only: creates tables/indexes; does not delete or rewrite existing data.
-- Apply after schema.sql and 20261218_expand_store_features.sql.

CREATE TABLE IF NOT EXISTS customer_groups (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  group_type VARCHAR(20) NOT NULL DEFAULT 'wholesale'
    CHECK (group_type IN ('retail','wholesale','partner')),
  requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_group_memberships (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  group_id BIGINT NOT NULL REFERENCES customer_groups(id) ON DELETE RESTRICT,
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','suspended')),
  business_name VARCHAR(180),
  business_registration VARCHAR(100),
  approved_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(customer_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_customer_group_memberships_status
  ON customer_group_memberships(group_id, status);

CREATE TABLE IF NOT EXISTS wholesale_price_lists (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name VARCHAR(140) NOT NULL,
  group_id BIGINT NOT NULL REFERENCES customer_groups(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE TABLE IF NOT EXISTS wholesale_price_list_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  price_list_id BIGINT NOT NULL REFERENCES wholesale_price_lists(id) ON DELETE RESTRICT,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  unit_price_toman BIGINT NOT NULL CHECK (unit_price_toman >= 0),
  minimum_quantity INTEGER NOT NULL DEFAULT 1 CHECK (minimum_quantity > 0),
  pack_quantity INTEGER NOT NULL DEFAULT 1 CHECK (pack_quantity > 0),
  UNIQUE(price_list_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_wholesale_price_list_items_product
  ON wholesale_price_list_items(product_id, price_list_id);

CREATE TABLE IF NOT EXISTS notification_templates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key VARCHAR(100) NOT NULL,
  channel VARCHAR(12) NOT NULL CHECK (channel IN ('sms','email')),
  subject VARCHAR(200),
  body TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(event_key, channel)
);
CREATE TABLE IF NOT EXISTS notification_preferences (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  channel VARCHAR(12) NOT NULL CHECK (channel IN ('sms','email')),
  transactional_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  marketing_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(customer_id, channel)
);
CREATE TABLE IF NOT EXISTS notification_outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  channel VARCHAR(12) NOT NULL CHECK (channel IN ('sms','email')),
  event_key VARCHAR(100) NOT NULL,
  recipient VARCHAR(254) NOT NULL,
  subject VARCHAR(200),
  body TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','sent','failed','cancelled')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  provider_message_id VARCHAR(180),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_notification_outbox_queue
  ON notification_outbox(status, next_attempt_at, created_at);

CREATE TABLE IF NOT EXISTS exchange_rate_snapshots (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  base_currency CHAR(3) NOT NULL DEFAULT 'IRR',
  quote_currency CHAR(3) NOT NULL,
  rate NUMERIC(24,10) NOT NULL CHECK (rate > 0),
  source VARCHAR(120) NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(base_currency, quote_currency, source, observed_at)
);
CREATE INDEX IF NOT EXISTS idx_exchange_rates_latest
  ON exchange_rate_snapshots(base_currency, quote_currency, observed_at DESC);
