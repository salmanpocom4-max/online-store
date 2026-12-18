-- Product variants: independent price, stock, SKU and optional image per exact option combination.
-- Additive only. Existing products, stock, orders and history are preserved.
-- Apply after schema.sql and the existing feature migrations.

CREATE TABLE IF NOT EXISTS product_variants (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  sku VARCHAR(80),
  option_values JSONB NOT NULL,
  option_signature TEXT NOT NULL,
  price_toman BIGINT NOT NULL CHECK (price_toman >= 0),
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  image_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (jsonb_typeof(option_values) = 'object' AND option_values <> '{}'::jsonb),
  UNIQUE(product_id, option_signature)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_product_variants_sku_unique
  ON product_variants(sku) WHERE sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_product_variants_product_active
  ON product_variants(product_id, is_active);

CREATE TABLE IF NOT EXISTS variant_stock_movements (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  variant_id BIGINT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  admin_id BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  movement_type VARCHAR(24) NOT NULL
    CHECK (movement_type IN ('initial','purchase','sale','return','adjustment','reservation','release')),
  quantity_change INTEGER NOT NULL CHECK (quantity_change <> 0),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_variant_stock_movements_variant_created
  ON variant_stock_movements(variant_id, created_at DESC);

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS variant_id BIGINT REFERENCES product_variants(id) ON DELETE SET NULL;
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS variant_label_snapshot VARCHAR(500);
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS variant_sku_snapshot VARCHAR(80);
CREATE INDEX IF NOT EXISTS idx_order_items_variant
  ON order_items(variant_id);
