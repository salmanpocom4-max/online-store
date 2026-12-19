-- Additive image-library controls. Existing images are retained and start as active with unverified rights.
ALTER TABLE product_images
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS source_url TEXT,
  ADD COLUMN IF NOT EXISTS rights_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (rights_status IN ('unverified','permission_granted','own_photo','licensed')),
  ADD COLUMN IF NOT EXISTS rights_note VARCHAR(500);

CREATE INDEX IF NOT EXISTS idx_product_images_active_gallery
  ON product_images(product_id,is_active,is_primary DESC,sort_order,id);
