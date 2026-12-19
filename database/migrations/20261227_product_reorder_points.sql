-- Per-product reorder point. NULL inherits the manager's default threshold.
ALTER TABLE products ADD COLUMN IF NOT EXISTS reorder_point INTEGER;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='products_reorder_point_nonnegative') THEN
  ALTER TABLE products ADD CONSTRAINT products_reorder_point_nonnegative CHECK (reorder_point IS NULL OR reorder_point BETWEEN 0 AND 1000000);
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS products_active_reorder_point_idx
 ON products (stock_quantity, reorder_point) WHERE is_active=TRUE;
