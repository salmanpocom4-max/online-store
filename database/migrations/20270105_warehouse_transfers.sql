-- Warehouse-to-warehouse transfers with per-location stock balances.
-- Additive only; global product/variant stock remains unchanged by internal transfers.
CREATE TABLE IF NOT EXISTS warehouse_location_stock (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  location_id BIGINT NOT NULL REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((product_id IS NOT NULL)::int + (variant_id IS NOT NULL)::int = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_location_stock_product
  ON warehouse_location_stock(location_id,product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_location_stock_variant
  ON warehouse_location_stock(location_id,variant_id) WHERE variant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_warehouse_location_stock_product_lookup
  ON warehouse_location_stock(product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_warehouse_location_stock_variant_lookup
  ON warehouse_location_stock(variant_id) WHERE variant_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS warehouse_transfers (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_location_id BIGINT NOT NULL REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  destination_location_id BIGINT NOT NULL REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed','cancelled')),
  note VARCHAR(500) NOT NULL,
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  completed_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CHECK (source_location_id <> destination_location_id),
  CHECK ((status='completed' AND completed_at IS NOT NULL AND completed_by IS NOT NULL) OR status<>'completed')
);
CREATE INDEX IF NOT EXISTS idx_warehouse_transfers_status_created
  ON warehouse_transfers(status,created_at DESC);
CREATE TABLE IF NOT EXISTS warehouse_transfer_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transfer_id BIGINT NOT NULL REFERENCES warehouse_transfers(id) ON DELETE RESTRICT,
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  CHECK ((product_id IS NOT NULL)::int + (variant_id IS NOT NULL)::int = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_transfer_items_product
  ON warehouse_transfer_items(transfer_id,product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_transfer_items_variant
  ON warehouse_transfer_items(transfer_id,variant_id) WHERE variant_id IS NOT NULL;
ALTER TABLE stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('initial','purchase','sale','return','adjustment','reservation','release','transfer_in','transfer_out'));
ALTER TABLE variant_stock_movements
  DROP CONSTRAINT IF EXISTS variant_stock_movements_movement_type_check;
ALTER TABLE variant_stock_movements
  ADD CONSTRAINT variant_stock_movements_movement_type_check
  CHECK (movement_type IN ('initial','purchase','sale','return','adjustment','reservation','release','transfer_in','transfer_out'));
ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS transfer_id BIGINT REFERENCES warehouse_transfers(id) ON DELETE RESTRICT;
ALTER TABLE variant_stock_movements
  ADD COLUMN IF NOT EXISTS transfer_id BIGINT REFERENCES warehouse_transfers(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_stock_movements_transfer ON stock_movements(transfer_id) WHERE transfer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_variant_stock_movements_transfer ON variant_stock_movements(transfer_id) WHERE transfer_id IS NOT NULL;

-- Keep location balances synchronized with ordinary stock changes after the first location transfer.
CREATE OR REPLACE FUNCTION sync_product_location_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delta INTEGER;
  target_location BIGINT;
  available INTEGER;
  has_balances BOOLEAN;
BEGIN
  delta := NEW.stock_quantity - OLD.stock_quantity;
  IF delta = 0 OR current_setting('app.skip_location_stock_sync', true) = 'on' THEN RETURN NEW; END IF;
  SELECT EXISTS(SELECT 1 FROM warehouse_location_stock WHERE product_id=NEW.id) INTO has_balances;
  IF NOT has_balances THEN RETURN NEW; END IF;
  target_location := NEW.default_location_id;
  IF target_location IS NOT NULL THEN
    SELECT quantity INTO available FROM warehouse_location_stock
      WHERE product_id=NEW.id AND location_id=target_location FOR UPDATE;
  ELSE
    available := NULL;
  END IF;
  IF delta < 0 AND COALESCE(available,0) < -delta THEN
    SELECT location_id,quantity INTO target_location,available
      FROM warehouse_location_stock
      WHERE product_id=NEW.id AND quantity >= -delta
      ORDER BY quantity DESC,location_id LIMIT 1 FOR UPDATE;
    IF target_location IS NULL THEN RAISE EXCEPTION 'insufficient location stock for product %', NEW.id USING ERRCODE='23514'; END IF;
  ELSIF target_location IS NULL THEN
    SELECT location_id,quantity INTO target_location,available
      FROM warehouse_location_stock WHERE product_id=NEW.id
      ORDER BY quantity DESC,location_id LIMIT 1 FOR UPDATE;
  END IF;
  IF target_location IS NULL THEN RAISE EXCEPTION 'no warehouse location balance for product %', NEW.id USING ERRCODE='23514'; END IF;
  INSERT INTO warehouse_location_stock(location_id,product_id,quantity)
    VALUES(target_location,NEW.id,GREATEST(delta,0))
    ON CONFLICT (location_id,product_id) WHERE product_id IS NOT NULL
    DO UPDATE SET quantity=warehouse_location_stock.quantity+EXCLUDED.quantity,updated_at=NOW();
  IF delta < 0 THEN
    UPDATE warehouse_location_stock SET quantity=quantity+delta,updated_at=NOW()
      WHERE product_id=NEW.id AND location_id=target_location AND quantity+delta>=0;
    IF NOT FOUND THEN RAISE EXCEPTION 'insufficient warehouse location balance for product %', NEW.id USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION sync_variant_location_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delta INTEGER;
  target_location BIGINT;
  available INTEGER;
  has_balances BOOLEAN;
BEGIN
  delta := NEW.stock_quantity - OLD.stock_quantity;
  IF delta = 0 OR current_setting('app.skip_location_stock_sync', true) = 'on' THEN RETURN NEW; END IF;
  SELECT EXISTS(SELECT 1 FROM warehouse_location_stock WHERE variant_id=NEW.id) INTO has_balances;
  IF NOT has_balances THEN RETURN NEW; END IF;
  target_location := NEW.default_location_id;
  IF target_location IS NOT NULL THEN
    SELECT quantity INTO available FROM warehouse_location_stock
      WHERE variant_id=NEW.id AND location_id=target_location FOR UPDATE;
  ELSE
    available := NULL;
  END IF;
  IF delta < 0 AND COALESCE(available,0) < -delta THEN
    SELECT location_id,quantity INTO target_location,available
      FROM warehouse_location_stock
      WHERE variant_id=NEW.id AND quantity >= -delta
      ORDER BY quantity DESC,location_id LIMIT 1 FOR UPDATE;
    IF target_location IS NULL THEN RAISE EXCEPTION 'insufficient location stock for variant %', NEW.id USING ERRCODE='23514'; END IF;
  ELSIF target_location IS NULL THEN
    SELECT location_id,quantity INTO target_location,available
      FROM warehouse_location_stock WHERE variant_id=NEW.id
      ORDER BY quantity DESC,location_id LIMIT 1 FOR UPDATE;
  END IF;
  IF target_location IS NULL THEN RAISE EXCEPTION 'no warehouse location balance for variant %', NEW.id USING ERRCODE='23514'; END IF;
  INSERT INTO warehouse_location_stock(location_id,variant_id,quantity)
    VALUES(target_location,NEW.id,GREATEST(delta,0))
    ON CONFLICT (location_id,variant_id) WHERE variant_id IS NOT NULL
    DO UPDATE SET quantity=warehouse_location_stock.quantity+EXCLUDED.quantity,updated_at=NOW();
  IF delta < 0 THEN
    UPDATE warehouse_location_stock SET quantity=quantity+delta,updated_at=NOW()
      WHERE variant_id=NEW.id AND location_id=target_location AND quantity+delta>=0;
    IF NOT FOUND THEN RAISE EXCEPTION 'insufficient warehouse location balance for variant %', NEW.id USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sync_product_location_stock ON products;
CREATE TRIGGER trg_sync_product_location_stock
AFTER UPDATE OF stock_quantity ON products
FOR EACH ROW EXECUTE FUNCTION sync_product_location_stock();
DROP TRIGGER IF EXISTS trg_sync_variant_location_stock ON product_variants;
CREATE TRIGGER trg_sync_variant_location_stock
AFTER UPDATE OF stock_quantity ON product_variants
FOR EACH ROW EXECUTE FUNCTION sync_variant_location_stock();
