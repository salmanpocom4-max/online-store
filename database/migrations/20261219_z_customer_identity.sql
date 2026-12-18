-- Customer verification foundation. Additive only; no existing customer/order data is changed.
-- SMS delivery is disabled until a provider endpoint and token are configured privately.

CREATE TABLE IF NOT EXISTS customer_otp_challenges (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone VARCHAR(20) NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_otp_phone_created
  ON customer_otp_challenges(phone, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_otp_expiry
  ON customer_otp_challenges(expires_at);

CREATE TABLE IF NOT EXISTS customer_order_requests (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(100) NOT NULL,
  order_id BIGINT REFERENCES orders(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(customer_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS order_stock_reservations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  product_id BIGINT REFERENCES products(id) ON DELETE RESTRICT,
  variant_id BIGINT REFERENCES product_variants(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status VARCHAR(12) NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved','consumed','released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(product_id,variant_id)=1)
);
CREATE INDEX IF NOT EXISTS idx_order_stock_reservations_order_status
  ON order_stock_reservations(order_id,status);

CREATE OR REPLACE FUNCTION release_cancelled_order_stock() RETURNS trigger AS $$
DECLARE
  reservation RECORD;
BEGIN
  IF NEW.status='cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    FOR reservation IN
      SELECT * FROM order_stock_reservations
      WHERE order_id=NEW.id AND status='reserved'
      FOR UPDATE
    LOOP
      IF reservation.variant_id IS NOT NULL THEN
        UPDATE product_variants
          SET stock_quantity=stock_quantity+reservation.quantity,updated_at=NOW()
          WHERE id=reservation.variant_id;
        INSERT INTO variant_stock_movements(variant_id,movement_type,quantity_change,note)
          VALUES(reservation.variant_id,'release',reservation.quantity,'آزادسازی موجودی سفارش لغوشده');
      ELSE
        UPDATE products
          SET stock_quantity=stock_quantity+reservation.quantity,updated_at=NOW()
          WHERE id=reservation.product_id;
        INSERT INTO stock_movements(product_id,order_id,movement_type,quantity_change,note)
          VALUES(reservation.product_id,NEW.id,'release',reservation.quantity,'آزادسازی موجودی سفارش لغوشده');
      END IF;
      UPDATE order_stock_reservations SET status='released',updated_at=NOW()
        WHERE id=reservation.id;
    END LOOP;
  ELSIF NEW.status IN ('preparing','shipped','delivered') AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE order_stock_reservations SET status='consumed',updated_at=NOW()
      WHERE order_id=NEW.id AND status='reserved';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='trg_order_stock_reservation_status') THEN
    CREATE TRIGGER trg_order_stock_reservation_status
    AFTER UPDATE OF status ON orders
    FOR EACH ROW EXECUTE FUNCTION release_cancelled_order_stock();
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_product_reviews_one_per_order_item
  ON product_reviews(order_item_id) WHERE order_item_id IS NOT NULL;
