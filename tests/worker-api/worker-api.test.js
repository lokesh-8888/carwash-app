/**
 * End-to-end integration tests for worker-api (Cloudflare Worker + D1 SQLite + R2)
 * Uses Node's built-in node:sqlite DatabaseSync wrapped in a D1-compatible adapter.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import worker from '../../worker-api/src/index.js';
import { hashSecret } from '../../worker-api/src/crypto.js';

function createD1FromSqlite(db) {
  function wrapStmt(sql, params = []) {
    return {
      bind(...args) { return wrapStmt(sql, args); },
      async all() {
        const stmt = db.prepare(sql);
        const results = stmt.all(...params);
        return { results };
      },
      async first() {
        const stmt = db.prepare(sql);
        const row = stmt.get(...params);
        return row || null;
      },
      async run() {
        const stmt = db.prepare(sql);
        const info = stmt.run(...params);
        return { meta: { changes: info.changes } };
      },
      _execRaw() {
        return db.prepare(sql).run(...params);
      }
    };
  }
  return {
    prepare(sql) { return wrapStmt(sql, []); },
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) {
          const info = s._execRaw();
          out.push({ meta: { changes: info.changes } });
        }
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
  };
}

function createR2Mock() {
  const store = new Map();
  return {
    async put(key, bytes, opts) {
      store.set(key, { bytes: new Uint8Array(bytes), httpMetadata: (opts && opts.httpMetadata) || {} });
    },
    async get(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        httpMetadata: item.httpMetadata,
        async arrayBuffer() { return item.bytes.buffer.slice(item.bytes.byteOffset, item.bytes.byteOffset + item.bytes.byteLength); }
      };
    },
    async delete(key) { store.delete(key); },
    _size() { return store.size; }
  };
}

async function setupTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  const migrationSql = fs.readFileSync(path.resolve('worker-api/migrations/0001_init.sql'), 'utf8');
  const photosSql = fs.readFileSync(path.resolve('worker-api/migrations/0002_photos.sql'), 'utf8');
  sqlite.exec(migrationSql);
  sqlite.exec(photosSql);
  const DB = createD1FromSqlite(sqlite);
  const env = {
    DB,
    SALT: 'test-salt-zzv2',
    SIGNING_SECRET: 'test-signing-secret-zzv2',
    DEFAULT_OWNER_SLUG: 'test1'
  };

  const ownerPinHash = await hashSecret(env.SALT, 'owner', '654321');
  await DB.prepare(
    'INSERT INTO settings (owner_slug, business_name, owner_name, owner_pin_hash, owner_vpa, invoice_prefix, first_billing_month, worker_language) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind('test1', 'ZZTEST Wash', 'ZZTEST Owner', ownerPinHash, 'owner@upi', 'CW', '2026-11', 'te').run();

  return env;
}

async function callApi(env, body) {
  const req = new Request('https://api.example.com/?o=test1', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(body)
  });
  const res = await worker.fetch(req, env);
  assert.equal(res.status, 200);
  return res.json();
}

test('Cloudflare Worker + D1 + R2 full end-to-end flow', async () => {
  const env = await setupTestEnv();

  // 1. Ping
  const ping = await callApi(env, { action: 'ping' });
  assert.equal(ping.ok, true);
  assert.equal(ping.data.backend, 'cloudflare-workers-d1-r2');

  // 2. Owner login & lockout
  const badOwner = await callApi(env, { action: 'login.owner', pin: '000000', deviceId: 'dev_1' });
  assert.equal(badOwner.ok, false);
  assert.equal(badOwner.error.code, 'UNAUTHENTICATED');

  const ownerLogin = await callApi(env, { action: 'login.owner', pin: '654321', deviceId: 'dev_1' });
  assert.equal(ownerLogin.ok, true);
  const ownerTok = ownerLogin.data.token;

  // 3. Create Plan + Customer + Worker
  const pRes = await callApi(env, { action: 'owner.createPlan', token: ownerTok, plan_code: 'CAR', label: 'Car Wash', price: 400, active: 'Y' });
  assert.equal(pRes.ok, true);

  const cRes = await callApi(env, {
    action: 'owner.createCustomer',
    token: ownerTok,
    name: 'ZZTEST-Ravi',
    phone: '9876543210',
    flat_or_address: 'Flat 101',
    plan_code: 'CAR',
    start_date: '2026-11-01',
    vehicles: [{ number_plate: 'TS09ZZ1234', type: 'car', model: 'Swift', colour: 'White' }]
  });
  assert.equal(cRes.ok, true);
  const cid = cRes.data.customer.customer_id;
  const vid = cRes.data.vehicles[0].vehicle_id;
  const custTok = cRes.data.report_token;

  const wCreate = await callApi(env, { action: 'owner.createWorker', token: ownerTok, name: 'ZZTEST-Ramesh', phone: '9876543211', pin: '2468' });
  assert.equal(wCreate.ok, true);

  // 4. Worker login + listToday + logWash (R2 photo) + getPhoto
  const wLogin = await callApi(env, { action: 'login.worker', name: 'ZZTEST-Ramesh', pin: '2468', deviceId: 'dev_w1' });
  assert.equal(wLogin.ok, true);
  const workerTok = wLogin.data.token;

  const listRes = await callApi(env, { action: 'worker.listToday', token: workerTok });
  assert.equal(listRes.ok, true);
  assert.equal(listRes.data.vehicles.length, 1);

  const dummyJpgB64 = Buffer.from('FFD8FFE000104A464946', 'hex').toString('base64');
  const washRes = await callApi(env, {
    action: 'worker.logWash',
    token: workerTok,
    washId: 'wash_test_00000001',
    vehicleId: vid,
    photoBase64: dummyJpgB64,
    capturedAt: new Date().toISOString(),
    day: 'today'
  });
  assert.equal(washRes.ok, true);
  assert.equal(washRes.data.my_count, 1);

  const photoRes = await callApi(env, { action: 'getPhoto', token: ownerTok, fileId: washRes.data.wash.photo_file_id });
  assert.equal(photoRes.ok, true);
  assert.equal(photoRes.data.base64, dummyJpgB64);

  // 5. Invoices + Payment + Reversal + Re-record same UTR
  const runInv = await callApi(env, { action: 'owner.runInvoices', token: ownerTok, month: '2026-11' });
  assert.equal(runInv.ok, true);
  assert.equal(runInv.data.summary.created, 1);

  const listInv = await callApi(env, { action: 'owner.listInvoices', token: ownerTok, month: '2026-11' });
  const inv = listInv.data.invoices[0];

  const pay1 = await callApi(env, {
    action: 'owner.recordPayment',
    token: ownerTok,
    customerId: cid,
    invoiceRef: inv.invoice_ref,
    amount: inv.amount_due,
    mode: 'UPI',
    utr: 'UTR123456',
    requestId: 'req_pay_000001'
  });
  assert.equal(pay1.ok, true);
  assert.equal(pay1.data.invoices[0].status, 'Paid');

  const rev1 = await callApi(env, {
    action: 'owner.reversePayment',
    token: ownerTok,
    paymentId: pay1.data.payment.payment_id,
    reason: 'Wrong customer'
  });
  assert.equal(rev1.ok, true);
  assert.equal(rev1.data.invoices[0].status, 'Unpaid');

  // Re-record same UTR after reversal must succeed
  const pay2 = await callApi(env, {
    action: 'owner.recordPayment',
    token: ownerTok,
    customerId: cid,
    invoiceRef: inv.invoice_ref,
    amount: inv.amount_due,
    mode: 'UPI',
    utr: 'UTR123456',
    requestId: 'req_pay_000002'
  });
  assert.equal(pay2.ok, true);
  assert.equal(pay2.data.invoices[0].status, 'Paid');

  // 6. Customer report + role denial checks (S-10)
  const rep = await callApi(env, { action: 'customer.report', customerToken: custTok, month: '2026-11' });
  assert.equal(rep.ok, true);
  assert.equal(rep.data.customer.name, 'ZZTEST-Ravi');

  const deniedCustOnOwner = await callApi(env, { action: 'owner.getHome', customerToken: custTok });
  assert.equal(deniedCustOnOwner.ok, false);
  assert.equal(deniedCustOnOwner.error.code, 'NOT_ALLOWED');

  const deniedWorkerOnOwner = await callApi(env, { action: 'owner.getHome', token: workerTok });
  assert.equal(deniedWorkerOnOwner.ok, false);
  assert.equal(deniedWorkerOnOwner.error.code, 'NOT_ALLOWED');

  // 7. Export CSV & Home KPIs (collected_this_month + washes_today)
  const homeRes = await callApi(env, { action: 'owner.getHome', token: ownerTok });
  assert.equal(homeRes.ok, true);
  assert.equal(homeRes.data.washes_today, 1);
  assert.ok(homeRes.data.collected_this_month > 0, 'Expected collected_this_month > 0, got ' + homeRes.data.collected_this_month);

  const duesUnpaid = await callApi(env, { action: 'owner.listDues', token: ownerTok, filter: 'unpaid' });
  assert.equal(duesUnpaid.ok, true);
  assert.equal(duesUnpaid.data.rows.length, 0);

  const duesPaid = await callApi(env, { action: 'owner.listDues', token: ownerTok, filter: 'paid' });
  assert.equal(duesPaid.ok, true);
  assert.equal(duesPaid.data.rows.length, 1);
  assert.equal(duesPaid.data.rows[0].plan_label, 'Car Wash');

  const bundleRes = await callApi(env, { action: 'owner.getCustomerBundle', token: ownerTok, customerId: cid });
  assert.equal(bundleRes.ok, true);
  assert.equal(bundleRes.data.customer.customer.customer_id, cid);
  assert.equal(bundleRes.data.customer.plan_label, 'Car Wash');

  const invsWithLines = await callApi(env, { action: 'owner.listInvoices', token: ownerTok, month: '2026-11' });
  assert.equal(invsWithLines.ok, true);
  assert.ok(invsWithLines.data.invoices[0].line_items && invsWithLines.data.invoices[0].line_items.lines.length > 0);

  const wCounts = await callApi(env, { action: 'owner.workerWashCounts', token: ownerTok });
  assert.equal(wCounts.ok, true);
  assert.equal(wCounts.data.rows.length, 1);

  const exp = await callApi(env, { action: 'owner.exportCsv', token: ownerTok, month: '2026-11', type: 'invoices' });
  assert.equal(exp.ok, true);
  assert.ok(exp.data.csv.includes(inv.invoice_ref));

  // 8. Regression assertions for the 19-bug fix pass
  assert.ok(Array.isArray(bundleRes.data.notes), 'getCustomerBundle.notes must be an array');

  const expMonth = await callApi(env, { action: 'owner.exportMonth', token: ownerTok, month: '2026-11' });
  assert.equal(expMonth.ok, true);
  assert.ok(expMonth.data.filenameBase && expMonth.data.invoicesCsv.includes(inv.invoice_ref) && typeof expMonth.data.paymentsCsv === 'string');

  const dupWash = await callApi(env, {
    action: 'worker.logWash',
    token: workerTok,
    washId: 'wash_test_dup_0002',
    vehicleId: vid,
    photoBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    capturedAt: new Date().toISOString(),
    day: 'today'
  });
  assert.equal(dupWash.ok, false);
  assert.equal(dupWash.error.code, 'ALREADY_WASHED');

  const welcomeRes = await callApi(env, { action: 'owner.buildWelcome', token: ownerTok, customerId: cid, origin: 'https://example.test' });
  assert.equal(welcomeRes.ok, true);
  assert.equal(welcomeRes.data.name, 'ZZTEST-Ravi');
  assert.equal(welcomeRes.data.default_country_code, '91');

  const vpaRes = await callApi(env, { action: 'owner.changeVpa', token: ownerTok, pin: '654321', newVpa: 'newtest@upi' });
  assert.equal(vpaRes.ok, true);
  assert.ok(vpaRes.data.oldMasked && vpaRes.data.newMasked && vpaRes.data.alertMessage);

  const regenRes = await callApi(env, { action: 'owner.regenerateCustomerToken', token: ownerTok, customerId: cid });
  assert.equal(regenRes.ok, true);

  const nestedPlan = await callApi(env, {
    action: 'owner.createPlan',
    token: ownerTok,
    fields: { plan_code: 'SUV', label: 'SUV Wash', price: 600, active: 'Y' }
  });
  assert.equal(nestedPlan.ok, true);
  assert.equal(nestedPlan.data.plan.plan_code, 'SUV');

  const nestedPlanUpd = await callApi(env, {
    action: 'owner.updatePlan',
    token: ownerTok,
    planCode: 'SUV',
    patch: { label: 'SUV Plus', price: 650, active: 'Y' }
  });
  assert.equal(nestedPlanUpd.ok, true);
  assert.equal(nestedPlanUpd.data.plan.price, 650);

  const nestedWorker = await callApi(env, {
    action: 'owner.createWorker',
    token: ownerTok,
    fields: { name: 'ZZTEST-AutoPin', phone: '9876543222' }
  });
  assert.equal(nestedWorker.ok, true);
  assert.match(nestedWorker.data.pin, /^\d{4}$/);

  const startDateBlocked = await callApi(env, {
    action: 'owner.updateCustomer',
    token: ownerTok,
    customerId: cid,
    patch: { start_date: '2026-11-15' }
  });
  assert.equal(startDateBlocked.ok, false);
  assert.equal(startDateBlocked.error.code, 'BAD_REQUEST');

  const uploadCompat = await callApi(env, {
    action: 'uploadPhoto',
    token: ownerTok,
    base64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    contentType: 'image/jpeg'
  });
  assert.equal(uploadCompat.ok, true);
  const compatPhotoRes = await callApi(env, { action: 'getPhoto', token: ownerTok, fileId: uploadCompat.data.fileId });
  assert.equal(compatPhotoRes.ok, true);
  assert.ok(compatPhotoRes.data.dataUrl.startsWith('data:image/jpeg;base64,'));
});
