-- Store-managed shipping quotes and customer acceptance.
-- Existing orders keep their current total and are marked accepted for backward compatibility.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS shipping_quote_status VARCHAR(24) NOT NULL DEFAULT 'accepted';
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS shipping_quote_note TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname='orders_shipping_quote_status_check'
  ) THEN
    ALTER TABLE orders ADD CONSTRAINT orders_shipping_quote_status_check
      CHECK (shipping_quote_status IN ('accepted','awaiting_store_quote','pending_customer','rejected'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_orders_shipping_quote_status
  ON orders(shipping_quote_status, created_at DESC);
