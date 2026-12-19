-- Scheduled supplier catalog synchronization. Additive only; existing catalog rows are preserved.
CREATE TABLE IF NOT EXISTS supplier_sync_connections (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source VARCHAR(20) NOT NULL DEFAULT 'basalam' CHECK (source IN ('basalam')),
  booth_url TEXT NOT NULL,
  booth_identifier VARCHAR(100) NOT NULL,
  booth_name VARCHAR(160),
  markup_percent NUMERIC(5,2) NOT NULL DEFAULT 15 CHECK (markup_percent >= 0 AND markup_percent <= 200),
  interval_minutes INTEGER NOT NULL DEFAULT 360 CHECK (interval_minutes IN (60,360,720,1440)),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_synced_at TIMESTAMPTZ,
  next_sync_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (last_status IN ('pending','success','failed')),
  last_error TEXT,
  last_product_count INTEGER NOT NULL DEFAULT 0 CHECK (last_product_count >= 0),
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source, booth_identifier)
);

CREATE INDEX IF NOT EXISTS idx_supplier_sync_due
  ON supplier_sync_connections(is_active,next_sync_at);

CREATE TABLE IF NOT EXISTS supplier_sync_products (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id BIGINT NOT NULL REFERENCES supplier_sync_connections(id) ON DELETE CASCADE,
  source_product_id VARCHAR(40) NOT NULL,
  product_id BIGINT NOT NULL UNIQUE REFERENCES products(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id,source_product_id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_sync_products_product
  ON supplier_sync_products(product_id);
