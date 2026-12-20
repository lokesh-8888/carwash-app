-- Prevent concurrent double-reversals for the same payment row.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_reverses
  ON payments(owner_slug, reverses_payment_id)
  WHERE reverses_payment_id != '';
