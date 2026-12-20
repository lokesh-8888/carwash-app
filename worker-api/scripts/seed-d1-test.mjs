/**
 * Generates D1 SQL to seed a fake test owner ('test1') using SALT from environment.
 * Usage:
 *   $env:SALT="<your-salt>"; node worker-api/scripts/seed-d1-test.mjs > seed.sql
 *   cd worker-api; npx wrangler d1 execute carwash-db --remote --file=../seed.sql; Remove-Item ../seed.sql
 */

import crypto from 'node:crypto';

const salt = process.env.SALT;
if (!salt) {
  console.error('Error: set SALT environment variable to match your Worker secret SALT.');
  process.exit(1);
}

const sha = (scope, val) => crypto.createHash('sha256').update(`${salt}:${scope}:${val}`, 'utf8').digest('hex');

const ownerPinHash = sha('owner', '654321');
const workerPinHash = sha('worker', '2468');
const testVpa = String(process.env.TEST_VPA || '').trim();
const sql = `
INSERT OR REPLACE INTO settings (owner_slug, business_name, owner_name, whatsapp_number, owner_pin_hash, owner_vpa, invoice_prefix, billing_day, first_billing_month, worker_language, env)
VALUES ('test1', 'ZZTEST Car Wash', 'ZZTEST Owner', '9876543210', '${ownerPinHash}', '${testVpa}', 'CW', 1, '2026-11', 'te', 'test');

INSERT OR REPLACE INTO plans (owner_slug, plan_code, label, price, active) VALUES
('test1', 'CAR', 'Car Only', 400, 'Y'),
('test1', 'BIKE', 'Bike Only', 150, 'Y'),
('test1', 'CAR_BIKE', 'Car + Bike', 500, 'Y');

INSERT OR REPLACE INTO workers (owner_slug, worker_id, name, phone, pin_hash, active, pin_changed_at) VALUES
('test1', 'W1', 'ZZTEST-Ramesh', '9876543211', '${workerPinHash}', 'Y', '2026-11-01T00:00:00+05:30');
`;
process.stdout.write(sql.trim() + '\n');
