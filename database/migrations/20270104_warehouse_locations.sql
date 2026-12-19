-- Physical warehouse locations and default storage assignment. Additive only.
CREATE TABLE IF NOT EXISTS warehouse_locations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id BIGINT REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  location_type VARCHAR(20) NOT NULL CHECK (location_type IN ('warehouse','zone','aisle','shelf','bin')),
  description VARCHAR(500),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((location_type='warehouse' AND parent_id IS NULL) OR (location_type<>'warehouse' AND parent_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_warehouse_locations_parent_active
  ON warehouse_locations(parent_id,is_active,name);
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS default_location_id BIGINT REFERENCES warehouse_locations(id) ON DELETE RESTRICT;
ALTER TABLE product_variants
  ADD COLUMN IF NOT EXISTS default_location_id BIGINT REFERENCES warehouse_locations(id) ON DELETE RESTRICT;
ALTER TABLE inventory_count_sessions
  ADD COLUMN IF NOT EXISTS location_id BIGINT REFERENCES warehouse_locations(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_products_default_location
  ON products(default_location_id);
CREATE INDEX IF NOT EXISTS idx_product_variants_default_location
  ON product_variants(default_location_id);
CREATE INDEX IF NOT EXISTS idx_inventory_count_sessions_location
  ON inventory_count_sessions(location_id,created_at DESC);
