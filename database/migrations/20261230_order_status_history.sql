CREATE TABLE IF NOT EXISTS order_status_history (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  from_status VARCHAR(32),
  to_status VARCHAR(32) NOT NULL,
  changed_by BIGINT,
  actor_type VARCHAR(16) NOT NULL DEFAULT 'system'
    CHECK (actor_type IN ('admin','customer','system')),
  note VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_status IS NULL OR from_status IN
    ('pending_review','awaiting_payment','paid','preparing','shipped','delivered','cancelled','returned')),
  CHECK (to_status IN
    ('pending_review','awaiting_payment','paid','preparing','shipped','delivered','cancelled','returned'))
);

CREATE INDEX IF NOT EXISTS order_status_history_order_created_idx
  ON order_status_history(order_id, created_at, id);
