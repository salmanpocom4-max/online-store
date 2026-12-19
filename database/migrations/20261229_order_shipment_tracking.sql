ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS shipping_carrier VARCHAR(100),
  ADD COLUMN IF NOT EXISTS tracking_number VARCHAR(100),
  ADD COLUMN IF NOT EXISTS tracking_url TEXT,
  ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_tracking_url_https') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_tracking_url_https
      CHECK (tracking_url IS NULL OR tracking_url ~* '^https://');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS orders_tracking_number_idx
  ON orders (tracking_number)
  WHERE tracking_number IS NOT NULL;
