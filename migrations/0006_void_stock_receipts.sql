-- Cancelled stock receipts stay in history, marked as cancelled.
ALTER TABLE stock_receipts ADD COLUMN voided_at TEXT;
ALTER TABLE stock_receipts ADD COLUMN void_reason TEXT NOT NULL DEFAULT '';
