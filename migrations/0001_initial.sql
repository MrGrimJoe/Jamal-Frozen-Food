-- Jamal Frozen Food — Relational Database Schema (Cloudflare D1 / SQLite)
-- Migration: 0001_initial.sql
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);

CREATE TABLE IF NOT EXISTS business_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  business_name TEXT NOT NULL DEFAULT 'Jamal Frozen Food',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  receipt_footer TEXT NOT NULL DEFAULT 'Thank you for shopping at Jamal Frozen Food.',
  receipt_paper_size TEXT NOT NULL DEFAULT '80mm' CHECK (receipt_paper_size IN ('58mm', '80mm', 'a4')),
  currency TEXT NOT NULL DEFAULT 'PKR',
  default_display_mode TEXT NOT NULL DEFAULT 'grid' CHECK (default_display_mode IN ('row', 'grid')),
  default_low_stock_threshold REAL NOT NULL DEFAULT 5 CHECK (default_low_stock_threshold >= 0),
  allow_oversell INTEGER NOT NULL DEFAULT 0 CHECK (allow_oversell IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_categories_active ON categories(is_active, name);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  display_mode TEXT NOT NULL DEFAULT 'initials' CHECK (display_mode IN ('image', 'initials', 'icon')),
  icon_or_initials TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'pcs',
  purchase_cost_paisa INTEGER NOT NULL DEFAULT 0 CHECK (purchase_cost_paisa >= 0),
  selling_price_paisa INTEGER NOT NULL DEFAULT 0 CHECK (selling_price_paisa >= 0),
  current_qty REAL NOT NULL DEFAULT 0,
  low_stock_threshold REAL NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  opening_stock_qty REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode) WHERE barcode IS NOT NULL AND barcode != '';
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_active_name ON products(is_active, name);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  client_tx_id TEXT NOT NULL UNIQUE,
  subtotal_paisa INTEGER NOT NULL CHECK (subtotal_paisa >= 0),
  discount_type TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'fixed', 'percent')),
  discount_value REAL NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  discount_paisa INTEGER NOT NULL DEFAULT 0 CHECK (discount_paisa >= 0),
  total_paisa INTEGER NOT NULL CHECK (total_paisa >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer', 'other')),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'voided')),
  device_id TEXT NOT NULL DEFAULT 'server',
  created_at TEXT NOT NULL,
  voided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_bills_created_at ON bills(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bills_status ON bills(status);

CREATE TABLE IF NOT EXISTS bill_items (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name_snapshot TEXT NOT NULL,
  unit_snapshot TEXT NOT NULL,
  qty REAL NOT NULL CHECK (qty > 0),
  unit_price_paisa INTEGER NOT NULL CHECK (unit_price_paisa >= 0),
  unit_cost_paisa INTEGER NOT NULL CHECK (unit_cost_paisa >= 0),
  line_total_paisa INTEGER NOT NULL CHECK (line_total_paisa >= 0),
  line_cost_paisa INTEGER NOT NULL CHECK (line_cost_paisa >= 0)
);

CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items(bill_id);
CREATE INDEX IF NOT EXISTS idx_bill_items_product_id ON bill_items(product_id);

CREATE TABLE IF NOT EXISTS stock_receipts (
  id TEXT PRIMARY KEY,
  client_tx_id TEXT NOT NULL UNIQUE,
  receipt_ref TEXT NOT NULL,
  supplier_name TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  total_cost_paisa INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_paisa >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_receipts_received_at ON stock_receipts(received_at DESC);

CREATE TABLE IF NOT EXISTS stock_receipt_items (
  id TEXT PRIMARY KEY,
  stock_receipt_id TEXT NOT NULL REFERENCES stock_receipts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  qty REAL NOT NULL CHECK (qty > 0),
  unit_cost_paisa INTEGER NOT NULL CHECK (unit_cost_paisa >= 0),
  line_cost_paisa INTEGER NOT NULL CHECK (line_cost_paisa >= 0)
);

CREATE INDEX IF NOT EXISTS idx_stock_receipt_items_receipt_id ON stock_receipt_items(stock_receipt_id);
CREATE INDEX IF NOT EXISTS idx_stock_receipt_items_product_id ON stock_receipt_items(product_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  tx_id TEXT NOT NULL UNIQUE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  qty_change REAL NOT NULL,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN ('opening', 'sale', 'void_reversal', 'stock_receipt', 'correction', 'damaged', 'expired', 'adjustment')
  ),
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT 'server',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id ON stock_movements(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at ON stock_movements(created_at DESC);

CREATE TABLE IF NOT EXISTS void_records (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL UNIQUE REFERENCES bills(id) ON DELETE RESTRICT,
  tx_id TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL,
  voided_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS synchronization_records (
  id TEXT PRIMARY KEY,
  client_tx_id TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied', 'duplicate_ignored', 'conflict_flagged', 'failed')),
  payload_hash TEXT NOT NULL,
  conflict_detected INTEGER NOT NULL DEFAULT 0 CHECK (conflict_detected IN (0, 1)),
  conflict_details TEXT NOT NULL DEFAULT '',
  processed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_records_device ON synchronization_records(device_id, processed_at DESC);

CREATE TABLE IF NOT EXISTS backup_records (
  id TEXT PRIMARY KEY,
  backup_key TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('backblaze_b2', 'local_archive')),
  size_bytes INTEGER NOT NULL DEFAULT 0,
  checksum_sha256 TEXT NOT NULL,
  encrypted INTEGER NOT NULL DEFAULT 1 CHECK (encrypted IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'verified')),
  verified_at TEXT,
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_records_created ON backup_records(created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
