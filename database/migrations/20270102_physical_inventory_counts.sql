-- Physical inventory counts. Additive tables only; no existing stock or history is modified.
CREATE TABLE IF NOT EXISTS inventory_count_sessions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  status VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','finalized')),
  note VARCHAR(500),
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  finalized_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finalized_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_inventory_count_sessions_created
  ON inventory_count_sessions(created_at DESC);

CREATE TABLE IF NOT EXISTS inventory_count_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id BIGINT NOT NULL REFERENCES inventory_count_sessions(id) ON DELETE RESTRICT,
  item_type VARCHAR(12) NOT NULL CHECK (item_type IN ('product','variant')),
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT,
  system_quantity INTEGER NOT NULL CHECK (system_quantity >= 0),
  counted_quantity INTEGER CHECK (counted_quantity >= 0),
  note VARCHAR(500),
  counted_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  counted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (item_type='product' AND product_id IS NOT NULL AND variant_id IS NULL) OR
    (item_type='variant' AND variant_id IS NOT NULL AND product_id IS NULL)
  ),
  UNIQUE(session_id, product_id),
  UNIQUE(session_id, variant_id)
);
CREATE INDEX IF NOT EXISTS idx_inventory_count_items_session
  ON inventory_count_items(session_id, id);
