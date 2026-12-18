-- Online store database schema (PostgreSQL)
-- Safe initial schema: creates objects only; does not drop or erase existing data.
-- Apply only to a new, empty project database after reviewing this file.

CREATE TABLE IF NOT EXISTS admins (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name VARCHAR(160) NOT NULL,
  phone VARCHAR(20) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(30) NOT NULL DEFAULT 'manager'
    CHECK (role IN ('owner','manager','catalog','orders','warehouse','support')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id BIGINT REFERENCES categories(id) ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(160) NOT NULL UNIQUE,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id BIGINT REFERENCES categories(id) ON DELETE RESTRICT,
  sku VARCHAR(80) UNIQUE,
  name VARCHAR(240) NOT NULL,
  slug VARCHAR(260) NOT NULL UNIQUE,
  description TEXT,
  price_toman BIGINT NOT NULL CHECK (price_toman >= 0),
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  image_url TEXT,
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category_active
  ON products(category_id, is_active);
CREATE INDEX IF NOT EXISTS idx_products_name
  ON products(name);

CREATE TABLE IF NOT EXISTS customers (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone VARCHAR(20) NOT NULL UNIQUE,
  full_name VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_addresses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  title VARCHAR(80),
  recipient_name VARCHAR(160) NOT NULL,
  recipient_phone VARCHAR(20) NOT NULL,
  province VARCHAR(100) NOT NULL,
  city VARCHAR(100) NOT NULL,
  postal_code VARCHAR(20),
  address TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_addresses_customer
  ON customer_addresses(customer_id);

CREATE TABLE IF NOT EXISTS orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_number VARCHAR(40) NOT NULL UNIQUE,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  address_id BIGINT REFERENCES customer_addresses(id) ON DELETE RESTRICT,
  status VARCHAR(30) NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review','awaiting_payment','paid','preparing','shipped','delivered','cancelled','returned')),
  payment_method VARCHAR(30)
    CHECK (payment_method IN ('online','card_transfer','cash_on_delivery')),
  payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid','pending_verification','paid','failed','refunded')),
  subtotal_toman BIGINT NOT NULL CHECK (subtotal_toman >= 0),
  shipping_fee_toman BIGINT NOT NULL DEFAULT 0 CHECK (shipping_fee_toman >= 0),
  discount_toman BIGINT NOT NULL DEFAULT 0 CHECK (discount_toman >= 0),
  total_toman BIGINT NOT NULL CHECK (total_toman >= 0),
  customer_note TEXT,
  admin_note TEXT,
  approved_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_customer_created
  ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created
  ON orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  product_id BIGINT REFERENCES products(id) ON DELETE SET NULL,
  product_name_snapshot VARCHAR(240) NOT NULL,
  sku_snapshot VARCHAR(80),
  unit_price_toman BIGINT NOT NULL CHECK (unit_price_toman >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total_toman BIGINT NOT NULL CHECK (line_total_toman >= 0)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order
  ON order_items(order_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  admin_id BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  order_id BIGINT REFERENCES orders(id) ON DELETE RESTRICT,
  movement_type VARCHAR(24) NOT NULL
    CHECK (movement_type IN ('initial','purchase','sale','return','adjustment','reservation','release')),
  quantity_change INTEGER NOT NULL CHECK (quantity_change <> 0),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product_created
  ON stock_movements(product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_records (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  method VARCHAR(30) NOT NULL
    CHECK (method IN ('online','card_transfer','cash_on_delivery')),
  amount_toman BIGINT NOT NULL CHECK (amount_toman >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','rejected','failed','refunded')),
  gateway_reference VARCHAR(160),
  receipt_image_url TEXT,
  verified_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_records_order
  ON payment_records(order_id);

CREATE TABLE IF NOT EXISTS store_settings (
  setting_key VARCHAR(100) PRIMARY KEY,
  setting_value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Recommended first settings (shipping is decided by the store manager).
INSERT INTO store_settings (setting_key, setting_value)
VALUES
  ('shipping_mode', '"admin_quote"'::jsonb),
  ('order_requires_admin_approval', 'true'::jsonb),
  ('currency', '"IRR_TOMAN"'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;
