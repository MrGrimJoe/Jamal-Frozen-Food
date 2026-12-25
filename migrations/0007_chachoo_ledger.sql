-- The Chachoo tab's ledger, kept on the server so it is shared between phones and included in backups.
CREATE TABLE IF NOT EXISTS chachoo_ledger (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
