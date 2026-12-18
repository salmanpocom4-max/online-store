-- Product detail page foundation. Additive only; preserves existing catalog and orders.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS original_price_toman BIGINT
    CHECK (original_price_toman IS NULL OR original_price_toman >= 0),
  ADD COLUMN IF NOT EXISTS technical_code VARCHAR(100);

CREATE TABLE IF NOT EXISTS product_images (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  image_url TEXT NOT NULL,
  alt_text VARCHAR(240),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_product_images_product_sort ON product_images(product_id,sort_order,id);

CREATE TABLE IF NOT EXISTS product_motorcycle_compatibility (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  motorcycle_make VARCHAR(120) NOT NULL,
  motorcycle_model VARCHAR(160) NOT NULL,
  model_year_from SMALLINT,
  model_year_to SMALLINT,
  notes VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (model_year_from IS NULL OR model_year_to IS NULL OR model_year_from<=model_year_to),
  UNIQUE(product_id,motorcycle_make,motorcycle_model,model_year_from,model_year_to)
);
CREATE INDEX IF NOT EXISTS idx_product_motorcycle_compatibility_product ON product_motorcycle_compatibility(product_id);

CREATE TABLE IF NOT EXISTS product_relations (
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  related_product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  relation_type VARCHAR(20) NOT NULL CHECK (relation_type IN ('similar','complementary')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(product_id,related_product_id,relation_type),
  CHECK(product_id<>related_product_id)
);
CREATE INDEX IF NOT EXISTS idx_product_relations_product_type ON product_relations(product_id,relation_type,sort_order);

CREATE TABLE IF NOT EXISTS product_detail_reviews (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  order_item_id BIGINT NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title VARCHAR(180),
  body TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(order_item_id)
);
CREATE INDEX IF NOT EXISTS idx_product_detail_reviews_public ON product_detail_reviews(product_id,status,created_at DESC);
