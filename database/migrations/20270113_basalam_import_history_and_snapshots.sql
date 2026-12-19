-- Durable Basalam import history and source snapshots. Additive only.
-- Existing products, stock, prices and previous import drafts are not modified.
CREATE TABLE IF NOT EXISTS basalam_import_runs (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, admin_id BIGINT NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
 booth_url TEXT NOT NULL, booth_identifier VARCHAR(100) NOT NULL, booth_name VARCHAR(160),
 booth_product_count INTEGER NOT NULL DEFAULT 0 CHECK (booth_product_count >= 0),
 status VARCHAR(20) NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','interrupted')),
 scanned_count INTEGER NOT NULL DEFAULT 0 CHECK (scanned_count >= 0), extracted_count INTEGER NOT NULL DEFAULT 0 CHECK (extracted_count >= 0),
 selected_count INTEGER NOT NULL DEFAULT 0 CHECK (selected_count >= 0), imported_count INTEGER NOT NULL DEFAULT 0 CHECK (imported_count >= 0),
 skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0), detail_failures INTEGER NOT NULL DEFAULT 0 CHECK (detail_failures >= 0),
 started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), completed_at TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_basalam_import_runs_admin_started ON basalam_import_runs(admin_id,started_at DESC);
CREATE TABLE IF NOT EXISTS basalam_import_run_pages (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, run_id BIGINT NOT NULL REFERENCES basalam_import_runs(id) ON DELETE CASCADE,
 page_offset INTEGER NOT NULL CHECK (page_offset >= 0), scanned_count INTEGER NOT NULL DEFAULT 0 CHECK (scanned_count >= 0),
 extracted_count INTEGER NOT NULL DEFAULT 0 CHECK (extracted_count >= 0), selected_count INTEGER NOT NULL DEFAULT 0 CHECK (selected_count >= 0),
 imported_count INTEGER NOT NULL DEFAULT 0 CHECK (imported_count >= 0), skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
 detail_failures INTEGER NOT NULL DEFAULT 0 CHECK (detail_failures >= 0),
 report JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(report)='object'),
 committed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(run_id,page_offset)
);
CREATE INDEX IF NOT EXISTS idx_basalam_import_run_pages_run ON basalam_import_run_pages(run_id,page_offset);
CREATE TABLE IF NOT EXISTS basalam_product_links (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, booth_identifier VARCHAR(100) NOT NULL,
 source_product_id VARCHAR(40) NOT NULL, product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
 source_name VARCHAR(240), source_price_toman BIGINT, source_description TEXT, source_image_url TEXT,
 last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(booth_identifier,source_product_id)
);
CREATE INDEX IF NOT EXISTS idx_basalam_product_links_product ON basalam_product_links(product_id);
