-- Immutable receiving records for supplier purchase orders.
-- Additive only: existing suppliers, purchase orders and inventory are preserved.
CREATE TABLE IF NOT EXISTS purchase_order_receipts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purchase_order_id BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES warehouse_locations(id) ON DELETE RESTRICT,
  received_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  supplier_delivery_note VARCHAR(120),
  note VARCHAR(1000),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_order_receipt_items (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_id BIGINT NOT NULL REFERENCES purchase_order_receipts(id) ON DELETE RESTRICT,
  purchase_order_item_id BIGINT NOT NULL REFERENCES purchase_order_items(id) ON DELETE RESTRICT,
  quantity_received INTEGER NOT NULL CHECK (quantity_received > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_order_receipts_order
  ON purchase_order_receipts(purchase_order_id, received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_order_receipt_items_line
  ON purchase_order_receipt_items(purchase_order_item_id, receipt_id);
