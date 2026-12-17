-- Part payments and bill editing. paid_paisa only matters while payment_status = 'unpaid'.
-- payments_json is the dated history: [{id, amount_paisa, method, paid_at}], negative amounts are refunds.
ALTER TABLE bills ADD COLUMN paid_paisa INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bills ADD COLUMN payments_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE bills ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bills ADD COLUMN last_edit_id TEXT;
