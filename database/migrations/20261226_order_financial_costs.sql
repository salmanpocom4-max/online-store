-- Per-order fulfillment and payment costs, plus cost credit for sellable returned goods.
-- Additive only; existing order and return records are preserved.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS shipping_cost_toman BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_fee_toman BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_cost_toman BIGINT NOT NULL DEFAULT 0;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_shipping_cost_nonnegative') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_shipping_cost_nonnegative CHECK (shipping_cost_toman >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_gateway_fee_nonnegative') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_gateway_fee_nonnegative CHECK (gateway_fee_toman >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='orders_tax_cost_nonnegative') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_tax_cost_nonnegative CHECK (tax_cost_toman >= 0);
  END IF;
END;
$$;
ALTER TABLE return_request_items
  ADD COLUMN IF NOT EXISTS restocked_cost_credit_toman BIGINT NOT NULL DEFAULT 0;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='return_items_restocked_cost_credit_nonnegative') THEN
    ALTER TABLE return_request_items ADD CONSTRAINT return_items_restocked_cost_credit_nonnegative CHECK (restocked_cost_credit_toman >= 0);
  END IF;
END;
$$;
