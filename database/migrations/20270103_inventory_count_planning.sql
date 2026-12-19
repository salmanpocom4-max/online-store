-- Planning and assignment metadata for physical inventory counts. Additive only.
ALTER TABLE inventory_count_sessions
  ADD COLUMN IF NOT EXISTS scope_category_id BIGINT REFERENCES categories(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS scope_brand_id BIGINT REFERENCES brands(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS assigned_to BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS location_label VARCHAR(120);

CREATE INDEX IF NOT EXISTS idx_inventory_count_sessions_assigned
  ON inventory_count_sessions(assigned_to, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_count_sessions_category
  ON inventory_count_sessions(scope_category_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_count_sessions_brand
  ON inventory_count_sessions(scope_brand_id, created_at DESC);
