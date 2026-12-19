-- Checkout, gateway-neutral payment attempts, and controlled return lifecycle.
-- Additive only: does not delete or rewrite existing customer, order, or payment rows.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS checkout_type VARCHAR(16) NOT NULL DEFAULT 'account';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_checkout_type_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_checkout_type_check
      CHECK (checkout_type IN ('account','guest'));
  END IF;
END;
$$;

ALTER TABLE return_request_items
  ADD COLUMN IF NOT EXISTS received_quantity INTEGER NOT NULL DEFAULT 0;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='return_items_received_quantity_check') THEN
    ALTER TABLE return_request_items ADD CONSTRAINT return_items_received_quantity_check
      CHECK (received_quantity >= 0 AND received_quantity <= quantity);
  END IF;
END;
$$;

ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS received_by BIGINT REFERENCES admins(id) ON DELETE SET NULL;
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS restocked_at TIMESTAMPTZ;
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS refund_amount_toman BIGINT NOT NULL DEFAULT 0;
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS refund_reference VARCHAR(160);
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS refunded_by BIGINT REFERENCES admins(id) ON DELETE SET NULL;
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='return_requests_refund_amount_check') THEN
    ALTER TABLE return_requests ADD CONSTRAINT return_requests_refund_amount_check
      CHECK (refund_amount_toman >= 0);
  END IF;
END;
$$;

-- Provider-neutral payment attempts. Credentials are NEVER stored in these tables.
CREATE TABLE IF NOT EXISTS gateway_payment_attempts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  provider VARCHAR(40) NOT NULL,
  amount_toman BIGINT NOT NULL CHECK (amount_toman > 0),
  amount_rial BIGINT NOT NULL CHECK (amount_rial > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'created'
    CHECK (status IN ('created','redirected','verified','failed','cancelled')),
  authority VARCHAR(160),
  reference_id VARCHAR(160),
  gateway_message TEXT,
  expires_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gateway_attempt_provider_authority
  ON gateway_payment_attempts(provider,authority) WHERE authority IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_gateway_attempt_provider_reference
  ON gateway_payment_attempts(provider,reference_id) WHERE reference_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gateway_attempt_order_created
  ON gateway_payment_attempts(order_id,created_at DESC);

ALTER TABLE payment_records
  ADD COLUMN IF NOT EXISTS gateway_attempt_id BIGINT REFERENCES gateway_payment_attempts(id) ON DELETE RESTRICT;

-- Public gateway settings contain only non-secret preferences; merchant credentials belong in environment secrets.
INSERT INTO store_settings(setting_key,setting_value)
VALUES ('payment_gateway_provider','"disabled"'::jsonb)
ON CONFLICT(setting_key) DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS idx_return_requests_refund_reference_unique
  ON return_requests(refund_reference) WHERE refund_reference IS NOT NULL;

ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS resolution_reference VARCHAR(160);
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS closed_by BIGINT REFERENCES admins(id) ON DELETE SET NULL;
ALTER TABLE return_requests
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
