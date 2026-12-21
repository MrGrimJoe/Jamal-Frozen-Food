-- Phone alerts (Web Push). One row per subscribed phone or browser, with its own alert choices.
-- The VAPID key pair is created by the server the first time it is needed, so nothing has to be configured by hand.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  device_label TEXT NOT NULL DEFAULT '',
  sale_alerts INTEGER NOT NULL DEFAULT 1 CHECK (sale_alerts IN (0, 1)),
  daily_summary INTEGER NOT NULL DEFAULT 1 CHECK (daily_summary IN (0, 1)),
  own_sales INTEGER NOT NULL DEFAULT 0 CHECK (own_sales IN (0, 1)),
  created_at TEXT NOT NULL,
  last_success_at TEXT,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS push_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  vapid_public TEXT NOT NULL,
  vapid_private_jwk TEXT NOT NULL,
  site_origin TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
