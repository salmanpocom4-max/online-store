-- Persist the next Basalam booth offset so catalogs larger than one batch
-- are fully synchronized over successive scheduled runs.
ALTER TABLE supplier_sync_connections
  ADD COLUMN IF NOT EXISTS next_offset INTEGER NOT NULL DEFAULT 0;

ALTER TABLE supplier_sync_connections
  ADD CONSTRAINT supplier_sync_connections_next_offset_nonnegative
  CHECK (next_offset >= 0);
