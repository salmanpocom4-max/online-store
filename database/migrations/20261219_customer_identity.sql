-- Customer verification foundation. Additive only; no existing customer/order data is changed.
-- SMS delivery is disabled until a provider endpoint and token are configured privately.

CREATE TABLE IF NOT EXISTS customer_otp_challenges (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone VARCHAR(20) NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_otp_phone_created
  ON customer_otp_challenges(phone, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_otp_expiry
  ON customer_otp_challenges(expires_at);

CREATE TABLE IF NOT EXISTS customer_order_requests (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(100) NOT NULL,
  order_id BIGINT REFERENCES orders(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(customer_id, idempotency_key)
);
