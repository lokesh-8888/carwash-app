/**
 * Local dev server: runs the real Worker fetch() handler on Node's http module,
 * backed by node:sqlite (D1-compatible adapter), seeded with a ZZTEST owner.
 *
 * Seed mirrors apps-script/Seed.gs (owner PIN 654321; workers Ramesh/1111, Venkat/2222, Srinu/3333).
 *
 * Usage:
 *   node worker-api/scripts/local-server.mjs            # port 8787, in-memory DB
 *   PORT=9000 DB_FILE=./local.db node worker-api/scripts/local-server.mjs
 *
 * Prints the env vars needed to run scripts/api-tests-*.js against it.
 * Never use these test secrets in production.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';
import { deriveReportToken, hashSecret } from '../src/crypto.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createD1FromSqlite(db) {
  function wrapStmt(sql, params = []) {
    return {
      bind(...args) { return wrapStmt(sql, args); },
      async all() { return { results: db.prepare(sql).all(...params) }; },
      async first() { return db.prepare(sql).get(...params) || null; },
      async run() {
        const info = db.prepare(sql).run(...params);
        return { meta: { changes: Number(info.changes) } };
      },
      _execRaw() { return db.prepare(sql).run(...params); }
    };
  }
  return {
    prepare(sql) { return wrapStmt(sql, []); },
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const out = stmts.map((s) => ({ meta: { changes: Number(s._execRaw().changes) } }));
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
  };
}

export async function createLocalEnv({ dbFile = ':memory:', slug = 'test1' } = {}) {
  const sqlite = new DatabaseSync(dbFile);
  const migDir = path.resolve(here, '../migrations');
  for (const f of fs.readdirSync(migDir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
  }
  const env = {
    DB: createD1FromSqlite(sqlite),
    SALT: 'local-salt',
    SIGNING_SECRET: 'local-signer'
  };
  // Mirrors apps-script/Seed.gs seedTestData() so scripts/api-tests-*.js run unchanged.
  const pins = { owner: '654321', worker: '1111' };
  const tokens = {};
  const customerIds = ['CW001', 'CW002', 'CW003', 'CW004', 'CW005', 'CW006'];
  const already = sqlite.prepare('SELECT owner_slug FROM settings WHERE owner_slug = ?').get(slug);
  if (!already) {
    sqlite.prepare(`INSERT INTO settings (owner_slug, business_name, owner_name, owner_pin_hash, owner_vpa, invoice_prefix, billing_day, first_billing_month, worker_language, env)
      VALUES (?, 'ZZTEST Car Wash', 'ZZTEST Owner', ?, 'test2@example', 'CW', 1, '', 'te', 'test')`).run(slug, await hashSecret(env.SALT, 'owner', pins.owner));
    const plan = sqlite.prepare('INSERT INTO plans (owner_slug, plan_code, label, price, active) VALUES (?, ?, ?, ?, ?)');
    plan.run(slug, 'CAR', '1 Car', 400, 'Y');
    plan.run(slug, 'CAR_BIKE', '1 Car + 1 Bike', 500, 'Y');
    plan.run(slug, 'BIKE', '1 Bike', 0, 'N');
    const wk = sqlite.prepare('INSERT INTO workers (owner_slug, worker_id, name, phone, pin_hash, active, pin_changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const [wid, name, pin] of [['W1', 'Ramesh', '1111'], ['W2', 'Venkat', '2222'], ['W3', 'Srinu', '3333']]) {
      wk.run(slug, wid, name, '', await hashSecret(env.SALT, `worker:${wid}`, pin), 'Y', '');
    }
    const cust = sqlite.prepare('INSERT INTO customers (owner_slug, customer_id, name, phone, flat_or_address, plan_code, custom_price, active, start_date, end_date, report_token_hash, token_version, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const seedCustomers = [
      ['CW001', 'Ravi Kumar', '9000000001', 'A-101 Sunrise Apts', 'CAR', '', '2026-11-01', '', 'Y'],
      ['CW002', 'Lakshmi Devi', '9000000002', 'A-204 Sunrise Apts', 'CAR_BIKE', '', '2026-11-01', '', 'Y'],
      ['CW003', 'Suresh Reddy', '9000000003', 'B-305 Sunrise Apts', 'CAR', '350', '2026-11-01', '', 'Y'],
      ['CW004', 'Priya Sharma', '9000000004', 'B-102 Sunrise Apts', 'CAR', '', '2026-11-16', '', 'Y'],
      ['CW005', 'Kiran Rao', '9000000005', 'C-401 Sunrise Apts', 'CAR', '', '2026-11-01', '', 'Y'],
      ['CW006', 'Anitha Naidu', '9000000006', 'C-210 Sunrise Apts', 'CAR_BIKE', '', '2026-10-01', '2026-11-30', 'N']
    ];
    for (const [cid, name, phone, flat, planCode, custom, start, end, active] of seedCustomers) {
      const tok = await deriveReportToken(env.SIGNING_SECRET, cid, 1);
      cust.run(slug, cid, name, phone, flat, planCode, custom, active, start, end, await hashSecret(env.SALT, 'customer', tok), 1, 'TEST');
    }
    const veh = sqlite.prepare('INSERT INTO vehicles (owner_slug, vehicle_id, customer_id, number_plate, type, model, colour, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const v of [
      ['V001', 'CW001', 'car', 'TS09EA4521', 'Swift', 'White'], ['V002', 'CW002', 'car', 'TS08FB1190', 'Creta', 'Grey'],
      ['V003', 'CW002', 'bike', 'TS08GC7734', 'Activa', 'Black'], ['V004', 'CW003', 'car', 'AP39CD2208', 'i20', 'Red'],
      ['V005', 'CW004', 'car', 'TS07HJ6612', 'Nexon', 'Blue'], ['V006', 'CW005', 'car', 'TS10KK3301', 'Innova', 'Silver'],
      ['V007', 'CW005', 'car', 'TS10KL3302', 'Baleno', 'White'], ['V008', 'CW006', 'car', 'TS09MN8890', 'City', 'Black'],
      ['V009', 'CW006', 'bike', 'TS09MP8891', 'Pulsar', 'Blue']
    ]) veh.run(slug, v[0], v[1], v[3], v[2], v[4], v[5], 'Y');
    const wash = sqlite.prepare('INSERT INTO washes (owner_slug, wash_id, vehicle_id, customer_id, worker_id, washed_at, photo_file_id, photo_deleted, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    wash.run(slug, 'TEST_WASH_1', 'V001', 'CW001', 'W1', '2026-10-01T08:00:00+05:30', 'TEST_PHOTO_CW001', 'N', 'app');
    wash.run(slug, 'TEST_WASH_2', 'V002', 'CW002', 'W1', '2026-10-01T08:05:00+05:30', 'TEST_PHOTO_CW002', 'N', 'manual');
  }
  for (const cid of customerIds) {
    tokens[cid] = await deriveReportToken(env.SIGNING_SECRET, cid, 1);
  }
  return { sqlite, env, pins, tokens, slug };
}

async function main() {
  const port = Number(process.env.PORT || 8787);
  const { env, pins, tokens } = await createLocalEnv({ dbFile: process.env.DB_FILE || ':memory:' });
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const request = new Request(`http://localhost:${port}${req.url}`, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : body
    });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(port, () => {
    console.log(`Local Worker API on http://localhost:${port}`);
    console.log(`export API_URL=http://localhost:${port}/?o=test1 OWNER_PIN=${pins.owner} WORKER_NAME=Ramesh WORKER_PIN=${pins.worker} CUSTOMER_TOKEN_1=${tokens.CW001} CUSTOMER_TOKEN_2=${tokens.CW002}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
