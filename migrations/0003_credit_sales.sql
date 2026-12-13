-- Credit ("udhar") sales: a bill can be left unpaid against a named customer and settled later.
--
-- payment_method keeps its original CHECK (cash / bank_transfer / other), which SQLite cannot loosen
-- without rebuilding the table. While a bill is unpaid, payment_method holds the placeholder 'other'
-- and payment_status = 'unpaid' is what the app reads. Settling sets the real method and paid_at.
ALTER TABLE bills ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'unpaid'));
ALTER TABLE bills ADD COLUMN customer_name TEXT;
ALTER TABLE bills ADD COLUMN customer_phone TEXT;
ALTER TABLE bills ADD COLUMN paid_at TEXT;

CREATE INDEX IF NOT EXISTS idx_bills_payment_status ON bills(payment_status);
