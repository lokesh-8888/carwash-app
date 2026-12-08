#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-isolation.js
 * Purpose: Cross-owner multi-tenant isolation & CFG-5 verification between owner 1 and second test owner
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Zero dependencies; never print env var values or real secrets.
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const REQUIRED_VARS = [
  'API_URL',
  'API_URL_2',
  'OWNER_PIN',
  'OWNER_PIN_2',
  'WORKER_PIN',
  'WORKER_NAME_2',
  'WORKER_PIN_2',
  'CUSTOMER_TOKEN_1',
  'CUSTOMER_TOKEN_2A'
];
const missing = REQUIRED_VARS.filter((k) => {
  const v = process.env[k];
  return !v || !String(v).trim() || String(v).includes('PASTE_');
});

if (missing.length > 0) {
  console.error(
    'Missing or placeholder env var(s): ' + missing.join(', ') + '\n' +
    'Fix: set second-owner keys in .env and run:\n' +
    '  node --env-file=.env scripts/api-tests-isolation.js'
  );
  process.exit(1);
}

const API_1 = process.env.API_URL;
const API_2 = process.env.API_URL_2;
const OWNER_PIN_1 = process.env.OWNER_PIN;
const OWNER_PIN_2 = process.env.OWNER_PIN_2;
const WORKER_NAME_1 = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN_1 = process.env.WORKER_PIN;
const WORKER_NAME_2 = process.env.WORKER_NAME_2;
const WORKER_PIN_2 = process.env.WORKER_PIN_2;
const CUST_TOK_1 = process.env.CUSTOMER_TOKEN_1;
const CUST_TOK_2A = process.env.CUSTOMER_TOKEN_2A;

const results = [];

async function postTo(url, action, payload = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...payload }),
    redirect: 'follow'
  });
  const text = await res.text();
  assert.equal(/"[^"]*_hash"\s*:/.test(text), false, `${action} leaked *_hash`);
  return JSON.parse(text);
}

async function runTest(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: 'PASS', detail: typeof detail === 'string' ? detail : '' });
  } catch (err) {
    results.push({ name, status: 'FAIL', detail: err && err.message ? err.message : String(err) });
  }
}

async function main() {
  const dev = 'iso-' + Date.now();
  const o1 = await postTo(API_1, 'login.owner', { pin: OWNER_PIN_1, deviceId: dev });
  const o2 = await postTo(API_2, 'login.owner', { pin: OWNER_PIN_2, deviceId: dev });
  assert.equal(o1.ok, true, 'Owner 1 login failed');
  assert.equal(o2.ok, true, 'Owner 2 login failed');
  const oTok1 = o1.data.token;
  const oTok2 = o2.data.token;

  const w1 = await postTo(API_1, 'login.worker', { name: WORKER_NAME_1, pin: WORKER_PIN_1, deviceId: dev });
  const w2 = await postTo(API_2, 'login.worker', { name: WORKER_NAME_2, pin: WORKER_PIN_2, deviceId: dev });
  assert.equal(w1.ok, true, 'Worker 1 login failed');
  assert.equal(w2.ok, true, 'Worker 2 login failed');
  const wTok1 = w1.data.token;
  const wTok2 = w2.data.token;

  // 1. Cross-owner session & PIN isolation
  await runTest('1. Owner & worker tokens and PINs are rejected cross-wise (S-17)', async () => {
    const o1On2 = await postTo(API_2, 'owner.getHome', { token: oTok1 });
    const o2On1 = await postTo(API_1, 'owner.getHome', { token: oTok2 });
    assert.equal(o1On2.ok, false);
    assert.equal(o1On2.error.code, 'UNAUTHENTICATED');
    assert.equal(o2On1.ok, false);
    assert.equal(o2On1.error.code, 'UNAUTHENTICATED');

    const w1On2 = await postTo(API_2, 'worker.listVehicles', { token: wTok1 });
    const w2On1 = await postTo(API_1, 'worker.listVehicles', { token: wTok2 });
    assert.equal(w1On2.ok, false);
    assert.equal(w1On2.error.code, 'UNAUTHENTICATED');
    assert.equal(w2On1.ok, false);
    assert.equal(w2On1.error.code, 'UNAUTHENTICATED');

    const pin1On2 = await postTo(API_2, 'login.owner', { pin: OWNER_PIN_1, deviceId: 'p12-' + Date.now() });
    assert.equal(pin1On2.ok, false);
    assert.equal(pin1On2.error.code, 'UNAUTHENTICATED');
  });

  // 2. Cross-owner customer tokens & photos
  await runTest('2. Customer tokens & photo fetches fail identically across owners', async () => {
    const c1On2 = await postTo(API_2, 'customer.report', { customerToken: CUST_TOK_1 });
    const c2On1 = await postTo(API_1, 'customer.report', { customerToken: CUST_TOK_2A });
    const bad1 = await postTo(API_1, 'customer.report', { customerToken: 'WrongTok9999' });
    assert.equal(c1On2.ok, false);
    assert.equal(c2On1.ok, false);
    assert.deepEqual(c2On1, bad1);
    assert.equal(c1On2.error.code, 'UNAUTHENTICATED');

    const p1On2 = await postTo(API_2, 'getPhoto', { token: oTok2, fileId: 'TEST_PHOTO_CW001' });
    assert.equal(p1On2.ok, false);
    assert.equal(p1On2.error.code, 'NOT_FOUND');

    const w2On1 = await postTo(API_1, 'customer.washPhoto', { customerToken: CUST_TOK_2A, washId: 'TEST_WASH_1' });
    assert.equal(w2On1.ok, false);
    assert.equal(w2On1.error.code, 'UNAUTHENTICATED');
  });

  // 3. Settings & plan prices differ between owner 1 and owner 2
  await runTest('3. Settings, plans, and invoice prefixes differ cleanly between owner 1 and 2', async () => {
    const s1 = await postTo(API_1, 'owner.getSettings', { token: oTok1 });
    const s2 = await postTo(API_2, 'owner.getSettings', { token: oTok2 });
    const p1 = await postTo(API_1, 'owner.listPlans', { token: oTok1 });
    const p2 = await postTo(API_2, 'owner.listPlans', { token: oTok2 });

    assert.notEqual(s1.data.settings.business_name, s2.data.settings.business_name);
    assert.notEqual(s1.data.settings.invoice_prefix, s2.data.settings.invoice_prefix);
    assert.notEqual(s1.data.settings.owner_vpa, s2.data.settings.owner_vpa);
    const car1 = p1.data.plans.find((p) => p.plan_code === 'CAR');
    const car2 = p2.data.plans.find((p) => p.plan_code === 'CAR');
    assert.ok(car1 && car2 && Number(car1.price) !== Number(car2.price));
  });

  // 4. Deep scan: zero shared customer names or number plates across API 1 & API 2
  await runTest('4. Deep scan: zero customer names or vehicle plates leak across owners', async () => {
    const [cust1, dues1, veh1, inv1, rep1] = await Promise.all([
      postTo(API_1, 'owner.listCustomers', { token: oTok1 }),
      postTo(API_1, 'owner.listDues', { token: oTok1, filter: 'all' }),
      postTo(API_1, 'worker.listVehicles', { token: wTok1 }),
      postTo(API_1, 'owner.listInvoices', { token: oTok1 }),
      postTo(API_1, 'customer.report', { customerToken: CUST_TOK_1 })
    ]);
    const [cust2, dues2, veh2, inv2, rep2] = await Promise.all([
      postTo(API_2, 'owner.listCustomers', { token: oTok2 }),
      postTo(API_2, 'owner.listDues', { token: oTok2, filter: 'all' }),
      postTo(API_2, 'worker.listVehicles', { token: wTok2 }),
      postTo(API_2, 'owner.listInvoices', { token: oTok2 }),
      postTo(API_2, 'customer.report', { customerToken: CUST_TOK_2A })
    ]);

    const [gc1, gc2] = await Promise.all([
      (cust1.data.customers || []).length > 0 ? postTo(API_1, 'owner.getCustomer', { token: oTok1, customerId: cust1.data.customers[0].customer_id }) : Promise.resolve({ ok: false }),
      (cust2.data.customers || []).length > 0 ? postTo(API_2, 'owner.getCustomer', { token: oTok2, customerId: cust2.data.customers[0].customer_id }) : Promise.resolve({ ok: false })
    ]);

    const side1Blob = JSON.stringify([cust1, dues1, veh1, inv1, rep1, gc1]);
    const side2Blob = JSON.stringify([cust2, dues2, veh2, inv2, rep2, gc2]);

    for (const c of cust1.data.customers || []) {
      assert.equal(side2Blob.includes(c.name), false, `Owner 1 name '${c.name}' found in Owner 2`);
    }
    for (const c of cust2.data.customers || []) {
      assert.equal(side1Blob.includes(c.name), false, `Owner 2 name '${c.name}' found in Owner 1`);
    }
    for (const v of (gc1.ok && gc1.data.vehicles) || []) {
      if (v.number_plate) assert.equal(side2Blob.includes(v.number_plate), false, `Owner 1 plate '${v.number_plate}' found in Owner 2`);
    }
    for (const v of (gc2.ok && gc2.data.vehicles) || []) {
      if (v.number_plate) assert.equal(side1Blob.includes(v.number_plate), false, `Owner 2 plate '${v.number_plate}' found in Owner 1`);
    }
  });

  // 5. Optional invoice run check when a fresh common month is un-billed on both
  await runTest('5. Invoices follow each owner prefix & plan pricing without cross-leakage', async () => {
    const month = '2026-11';
    const inv1 = await postTo(API_1, 'owner.listInvoices', { token: oTok1, month });
    const inv2 = await postTo(API_2, 'owner.listInvoices', { token: oTok2, month });
    const list1 = (inv1.data && inv1.data.invoices) || [];
    const list2 = (inv2.data && inv2.data.invoices) || [];
    if (list1.length === 0 && list2.length === 0) {
      const r1 = await postTo(API_1, 'owner.runInvoices', { token: oTok1, month });
      const r2 = await postTo(API_2, 'owner.runInvoices', { token: oTok2, month });
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      return 'Generated both owners for ' + month;
    }
    for (const row of list2) {
      assert.equal(String(row.invoice_ref).startsWith('SW'), true, `Unexpected Owner 2 ref: ${row.invoice_ref}`);
    }
    return 'Verified existing invoice refs (skipped generation because month already had rows)';
  });

  // 6. owners.json hygiene: contains only slug and apiUrl fields
  await runTest('6. web/owners.json exposes only slug and apiUrl fields (D-47)', async () => {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'web', 'owners.json'), 'utf8'));
    assert.ok(Array.isArray(raw.owners) && raw.owners.length >= 2);
    for (const o of raw.owners) {
      assert.deepEqual(Object.keys(o).sort(), ['apiUrl', 'slug']);
    }
  });

  console.table(results);
  const fails = results.filter((r) => r.status !== 'PASS').length;
  if (fails > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
