-- Preserve source pagination details with saved import drafts.
-- Additive only: existing draft and product data remain unchanged.
ALTER TABLE product_import_drafts
  ADD COLUMN IF NOT EXISTS source_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE product_import_drafts
  ADD CONSTRAINT product_import_drafts_source_metadata_object
  CHECK (jsonb_typeof(source_metadata) = 'object');
