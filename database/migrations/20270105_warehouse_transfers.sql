-- Warehouse-to-warehouse transfers with per-location stock balances.
-- Additive only; global product/variant stock remains unchanged by internal transfers.
CREATE TABLE IF NOT EXISTS warehouse_location_stock (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  location_id BIGINT NOT NULL REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((product_id IS NOT NULL)::int + (variant_id IS NOT NULL)::int = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_location_stock_product
  ON warehouse_location_stock(location_id,product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_location_stock_variant
  ON warehouse_location_stock(location_id,variant_id) WHERE variant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_warehouse_location_stock_product_lookup
  ON warehouse_location_stock(product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_warehouse_location_stock_variant_lookup
  ON warehouse_location_stock(variant_id) WHERE variant_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS warehouse_transfers (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_location_id BIGINT NOT NULL REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  destination_location_id BIGINT NOT NULL REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed','cancelled')),
  note VARCHAR(500) NOT NULL,
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  completed_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CHECK (source_location_id <> destination_location_id),
  CHECK ((status='completed' AND completed_at IS NOT NULL AND completed_by IS NOT NULL) OR status<>'completed')
);
CREATE INDEX IF NOT EXISTS idx_warehouse_transfers_status_created
  ON warehouse_transfers(status,created_at DESC);
CREATE TABLE IF NOT EXISTS warehouse_transfer_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transfer_id BIGINT NOT NULL REFERENCES warehouse_transfers(id) ON DELETE RESTRICT,
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  CHECK ((product_id IS NOT NULL)::int + (variant_id IS NOT NULL)::int = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_transfer_items_product
  ON warehouse_transfer_items(transfer_id,product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_transfer_items_variant
  ON warehouse_transfer_items(transfer_id,variant_id) WHERE variant_id IS NOT NULL;
ALTER TABLE stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('initial','purchase','sale','return','adjustment','reservation','release','transfer_in','transfer_out'));
ALTER TABLE variant_stock_movements
  DROP CONSTRAINT IF EXISTS variant_stock_movements_movement_type_check;
ALTER TABLE variant_stock_movements
  ADD CONSTRAINT variant_stock_movements_movement_type_check
  CHECK (movement_type IN ('initial','purchase','sale','return','adjustment','reservation','release','transfer_in','transfer_out'));
ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS transfer_id BIGINT REFERENCES warehouse_transfers(id) ON DELETE RESTRICT;
ALTER TABLE variant_stock_movements
  ADD COLUMN IF NOT EXISTS transfer_id BIGINT REFERENCES warehouse_transfers(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_stock_movements_transfer ON stock_movements(transfer_id) WHERE transfer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_variant_stock_movements_transfer ON variant_stock_movements(transfer_id) WHERE transfer_id IS NOT NULL;
