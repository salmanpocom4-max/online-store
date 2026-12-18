-- Search improvements: fuzzy matching, country of origin and supporting indexes.
-- Additive only; does not delete or rewrite existing products.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS country_of_origin VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_products_name_trgm
  ON products USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_sku_trgm
  ON products USING GIN (sku gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_country_active
  ON products(country_of_origin, is_active);
CREATE INDEX IF NOT EXISTS idx_products_price_active
  ON products(price_toman, is_active);
