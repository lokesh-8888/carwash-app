-- Car Wash App v2 (Cloudflare D1 / SQLite Schema)
-- Multi-owner ready via owner_slug on every table.

CREATE TABLE IF NOT EXISTS settings (
  owner_slug TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_pin_hash TEXT NOT NULL,
  owner_vpa TEXT DEFAULT '',
  whatsapp_number TEXT DEFAULT '',
  invoice_prefix TEXT NOT NULL DEFAULT 'CW',
  billing_day INTEGER NOT NULL DEFAULT 1,
  reminder_days TEXT NOT NULL DEFAULT '5,10,20',
  reminder_template TEXT DEFAULT '',
  welcome_template TEXT DEFAULT '',
  worker_language TEXT NOT NULL DEFAULT 'te',
  default_country_code TEXT NOT NULL DEFAULT '91',
  photo_retention_days INTEGER NOT NULL DEFAULT 90,
  first_billing_month TEXT DEFAULT '',
  logging_started_on TEXT DEFAULT '',
  last_backup_at TEXT DEFAULT '',
  last_cleanup_at TEXT DEFAULT '',
  env TEXT NOT NULL DEFAULT 'prod',
  owner_pin_changed_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS plans (
  owner_slug TEXT NOT NULL,
  plan_code TEXT NOT NULL,
  label TEXT NOT NULL,
  price REAL NOT NULL,
  active TEXT NOT NULL DEFAULT 'Y',
  PRIMARY KEY (owner_slug, plan_code)
);

CREATE TABLE IF NOT EXISTS customers (
  owner_slug TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  flat_or_address TEXT DEFAULT '',
  plan_code TEXT NOT NULL,
  custom_price TEXT DEFAULT '',
  active TEXT NOT NULL DEFAULT 'Y',
  start_date TEXT NOT NULL,
  end_date TEXT DEFAULT '',
  report_token_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (owner_slug, customer_id)
);
CREATE INDEX IF NOT EXISTS idx_customers_token ON customers(owner_slug, report_token_hash);

CREATE TABLE IF NOT EXISTS vehicles (
  owner_slug TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  number_plate TEXT NOT NULL,
  type TEXT NOT NULL,
  model TEXT DEFAULT '',
  colour TEXT DEFAULT '',
  active TEXT NOT NULL DEFAULT 'Y',
  PRIMARY KEY (owner_slug, vehicle_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_plate ON vehicles(owner_slug, number_plate);
CREATE INDEX IF NOT EXISTS idx_vehicles_cust ON vehicles(owner_slug, customer_id);

CREATE TABLE IF NOT EXISTS workers (
  owner_slug TEXT NOT NULL,
  worker_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  pin_hash TEXT NOT NULL,
  active TEXT NOT NULL DEFAULT 'Y',
  pin_changed_at TEXT DEFAULT '',
  PRIMARY KEY (owner_slug, worker_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_name ON workers(owner_slug, LOWER(name));

CREATE TABLE IF NOT EXISTS washes (
  owner_slug TEXT NOT NULL,
  wash_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  worker_id TEXT NOT NULL,
  washed_at TEXT NOT NULL,
  photo_file_id TEXT DEFAULT '',
  photo_deleted TEXT NOT NULL DEFAULT 'N',
  source TEXT NOT NULL DEFAULT 'app',
  PRIMARY KEY (owner_slug, wash_id)
);
CREATE INDEX IF NOT EXISTS idx_washes_date ON washes(owner_slug, washed_at);
CREATE INDEX IF NOT EXISTS idx_washes_veh ON washes(owner_slug, vehicle_id, washed_at);

CREATE TABLE IF NOT EXISTS invoices (
  owner_slug TEXT NOT NULL,
  invoice_ref TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  month TEXT NOT NULL,
  line_items_json TEXT NOT NULL,
  amount_due REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'Unpaid',
  amount_received REAL NOT NULL DEFAULT 0,
  balance REAL NOT NULL,
  days_overdue INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT DEFAULT '',
  PRIMARY KEY (owner_slug, invoice_ref)
);
CREATE INDEX IF NOT EXISTS idx_invoices_cust ON invoices(owner_slug, customer_id, month);

CREATE TABLE IF NOT EXISTS payments (
  owner_slug TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  invoice_ref TEXT DEFAULT '',
  amount REAL NOT NULL,
  paid_on TEXT NOT NULL,
  mode TEXT NOT NULL,
  utr TEXT DEFAULT '',
  screenshot_file_id TEXT DEFAULT '',
  marked_by TEXT NOT NULL,
  marked_at TEXT NOT NULL,
  reason TEXT DEFAULT '',
  reverses_payment_id TEXT DEFAULT '',
  PRIMARY KEY (owner_slug, payment_id)
);
CREATE INDEX IF NOT EXISTS idx_payments_cust ON payments(owner_slug, customer_id, marked_at);

CREATE TABLE IF NOT EXISTS followups (
  owner_slug TEXT NOT NULL,
  followup_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  note TEXT DEFAULT '',
  next_followup_date TEXT DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_slug, followup_id)
);
CREATE INDEX IF NOT EXISTS idx_followups_cust ON followups(owner_slug, customer_id, created_at);

CREATE TABLE IF NOT EXISTS audit (
  owner_slug TEXT NOT NULL,
  audit_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT DEFAULT '',
  detail TEXT DEFAULT '',
  device_id TEXT DEFAULT '',
  PRIMARY KEY (owner_slug, audit_id)
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(owner_slug, ts);

CREATE TABLE IF NOT EXISTS auth_locks (
  lock_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start_ms INTEGER NOT NULL,
  locked_until_ms INTEGER
);
