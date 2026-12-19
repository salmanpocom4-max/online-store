-- Internal purchase-cost snapshots. These fields are never part of customer-facing API responses.
ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price_toman BIGINT;
ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS cost_price_toman BIGINT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS cost_unit_price_snapshot_toman BIGINT;
ALTER TABLE products ADD CONSTRAINT products_cost_price_nonnegative CHECK (cost_price_toman IS NULL OR cost_price_toman >= 0);
ALTER TABLE product_variants ADD CONSTRAINT product_variants_cost_price_nonnegative CHECK (cost_price_toman IS NULL OR cost_price_toman >= 0);
ALTER TABLE order_items ADD CONSTRAINT order_items_cost_snapshot_nonnegative CHECK (cost_unit_price_snapshot_toman IS NULL OR cost_unit_price_snapshot_toman >= 0);
