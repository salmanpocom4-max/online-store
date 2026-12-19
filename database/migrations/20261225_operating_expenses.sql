-- Internal operating expenses for manager-only profitability reports.
-- Additive migration; no existing rows are deleted or rewritten.
CREATE TABLE IF NOT EXISTS operating_expenses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  expense_date DATE NOT NULL,
  category VARCHAR(40) NOT NULL,
  description VARCHAR(500) NOT NULL,
  amount_toman BIGINT NOT NULL CHECK (amount_toman > 0),
  created_by BIGINT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_operating_expenses_date ON operating_expenses(expense_date);
