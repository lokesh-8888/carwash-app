-- Parity with the Apps Script sheet schema + idempotency + lookup indexes.

-- Columns the Owner app writes that 0001 did not create.
ALTER TABLE customers ADD COLUMN notes TEXT DEFAULT '';
ALTER TABLE followups ADD COLUMN invoice_ref TEXT DEFAULT '';
ALTER TABLE settings ADD COLUMN logo_url TEXT DEFAULT '';

-- requestId idempotency (replaces Apps Script CacheService idemp_* keys; rows older than 1 day are pruned by cron).
CREATE TABLE IF NOT EXISTS idempotency (
  owner_slug TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY (owner_slug, idem_key)
);

CREATE INDEX IF NOT EXISTS idx_washes_photo ON washes(owner_slug, photo_file_id);
CREATE INDEX IF NOT EXISTS idx_washes_cust ON washes(owner_slug, customer_id, washed_at);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit(owner_slug, action, target);
CREATE INDEX IF NOT EXISTS idx_payments_utr ON payments(owner_slug, utr);
