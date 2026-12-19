-- Extend supplier purchases to product variants and record supplier payments.
-- Additive: existing purchase order lines remain product lines; no rows are deleted.
ALTER TABLE purchase_order_items
  ALTER COLUMN product_id DROP NOT NULL;
ALTER TABLE purchase_order_items
  ADD COLUMN IF NOT EXISTS variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT;
DO $
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='purchase_order_items_product_or_variant_check'
      AND conrelid='purchase_order_items'::regclass
  ) THEN
    ALTER TABLE purchase_order_items
      ADD CONSTRAINT purchase_order_items_product_or_variant_check
      CHECK ((product_id IS NOT NULL)::int + (variant_id IS NOT NULL)::int = 1);
  END IF;
END $;

CREATE INDEX IF NOT EXISTS idx_purchase_order_items_variant
  ON purchase_order_items(variant_id) WHERE variant_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS purchase_order_payments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purchase_order_id BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  amount_toman BIGINT NOT NULL CHECK (amount_toman > 0),
  payment_method VARCHAR(24) NOT NULL DEFAULT 'bank_transfer'
    CHECK (payment_method IN ('cash','bank_transfer','card','other')),
  reference VARCHAR(120),
  note VARCHAR(500),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_purchase_order_payments_order
  ON purchase_order_payments(purchase_order_id,paid_at DESC,id DESC);
