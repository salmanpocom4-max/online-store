-- Additive storage for administrator product-import drafts.
-- Existing products and other business data are not modified or removed.
CREATE TABLE IF NOT EXISTS product_import_drafts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id BIGINT NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
  source VARCHAR(30) NOT NULL
    CHECK (source IN ('basalam','digikala','telegram','rubika','snappshop')),
  items JSONB NOT NULL
    CHECK (jsonb_typeof(items) = 'array'),
  draft_items JSONB NOT NULL
    CHECK (jsonb_typeof(draft_items) = 'array'),
  selected_rows JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(selected_rows) = 'array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days')
);

CREATE INDEX IF NOT EXISTS idx_product_import_drafts_admin_updated
  ON product_import_drafts(admin_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_product_import_drafts_expiry
  ON product_import_drafts(expires_at);
