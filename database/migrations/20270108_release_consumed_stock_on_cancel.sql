-- Release stock for every cancellable order reservation, including reservations
-- marked consumed when an order entered preparation. Shipped/delivered orders
-- cannot transition to cancelled through the order state machine.
-- Replaces the function only; no existing rows are deleted or rewritten.

CREATE OR REPLACE FUNCTION release_cancelled_order_stock() RETURNS trigger AS $$
DECLARE
  reservation RECORD;
BEGIN
  IF NEW.status='cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    FOR reservation IN
      SELECT * FROM order_stock_reservations
      WHERE order_id=NEW.id AND status IN ('reserved','consumed')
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
