-- Reversible product-relation management. Existing links remain active and are never deleted.
ALTER TABLE product_relations
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_product_relations_active_gallery
  ON product_relations(product_id,is_active,relation_type,sort_order);
