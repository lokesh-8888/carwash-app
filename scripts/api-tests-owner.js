#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-owner.js
 * Purpose: Read-only + validation integration tests for Phase 4a owner dashboard
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Zero dependencies; never disturb golden data; never print env var values.
 */

const assert = require('node:assert/strict');

const REQUIRED_VARS = ['API_URL', 'OWNER_PIN', 'WORKER_PIN', 'CUSTOMER_TOKEN_1'];
const missingOrPlaceholder = REQUIRED_VARS.filter((key) => {
  const val = process.env[key];
  return !val || !String(val).trim() || String(val).includes('PASTE_');
});

if (missingOrPlaceholder.length > 0) {
  console.error(
    'Missing or placeholder env var(s): ' + missingOrPlaceholder.join(', ') + '\n' +
    'Fix: copy .env.example to .env, fill in the test values, and run:\n' +
    '  node --env-file=.env scripts/api-tests-owner.js'
  );
  process.exit(1);
}

const API_URL = process.env.API_URL;
const OWNER_PIN = process.env.OWNER_PIN;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const CUSTOMER_TOKEN_1 = process.env.CUSTOMER_TOKEN_1;

const results = [];

async function postAction(action, payload = {}) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...payload }),
    redirect: 'follow'
  });
  const text = await res.text();
  assert.equal(/"[^"]*_hash"\s*:/.test(text), false, `Response for ${action} leaked a *_hash field`);
  return JSON.parse(text);
}

async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, status: 'PASS', detail: '' });
  } catch (err) {
    results.push({ name, status: 'FAIL', detail: err && err.message ? err.message : String(err) });
  }
}

async function main() {
  const deviceId = 'ownertest-' + Date.now();

  const oLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId });
  assert.equal(oLogin.ok, true, 'Owner login failed');
  const ownerToken = oLogin.data.token;

  const wLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId });
  assert.equal(wLogin.ok, true, 'Worker login failed');
  const workerToken = wLogin.data.token;

  // 1. owner.getHome returns 5 numbers, drive info, and total_due matches sum of positive balances
  await runTest('1. owner.getHome matches sum of positive invoice balances', async () => {
    const home = await postAction('owner.getHome', { token: ownerToken });
    assert.equal(home.ok, true, JSON.stringify(home));
    assert.equal(typeof home.data.total_due_paise, 'number');
    assert.equal(typeof home.data.collected_this_month_paise, 'number');
    assert.equal(typeof home.data.unpaid_customers, 'number');
    assert.equal(typeof home.data.partial_customers, 'number');
    assert.equal(typeof home.data.washes_today, 'number');
    assert.ok(home.data.drive && typeof home.data.drive.available === 'boolean');

    const invs = await postAction('owner.listInvoices', { token: ownerToken });
    assert.equal(invs.ok, true);
    let sumPaise = 0;
    for (const inv of invs.data.invoices) {
      const b = Math.round(Number(inv.balance || 0) * 100);
      if (b > 0) sumPaise += b;
    }
    assert.equal(home.data.total_due_paise, sumPaise);
  });

  // 2. owner.listDues filters & sort order
  await runTest('2. owner.listDues filters and days_overdue descending sort', async () => {
    const allRes = await postAction('owner.listDues', { token: ownerToken, filter: 'all' });
    assert.equal(allRes.ok, true);
    const rows = allRes.data.rows;
    for (let i = 1; i < rows.length; i++) {
      assert.ok(rows[i - 1].days_overdue >= rows[i].days_overdue, 'Not sorted by days_overdue desc');
    }

    const unpaidRes = await postAction('owner.listDues', { token: ownerToken, filter: 'unpaid' });
    const partialRes = await postAction('owner.listDues', { token: ownerToken, filter: 'partial' });
    const paidRes = await postAction('owner.listDues', { token: ownerToken, filter: 'paid' });
    assert.equal(unpaidRes.data.rows.every((r) => r.customer_status === 'unpaid'), true);
    assert.equal(partialRes.data.rows.every((r) => r.customer_status === 'partial'), true);
    assert.equal(paidRes.data.rows.every((r) => r.total_due_paise === 0), true);
  });

  // 3. owner.getCustomer {CW005} <=30 washes, isolated
  await runTest('3. owner.getCustomer CW005 isolated and <=30 washes', async () => {
    const r = await postAction('owner.getCustomer', { token: ownerToken, customerId: 'CW005' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.data.customer.customer_id, 'CW005');
    assert.ok(r.data.washes.length <= 30);
    const raw = JSON.stringify(r);
    assert.equal(raw.includes('Ravi Kumar'), false);
    assert.equal(raw.includes('Lakshmi Devi'), false);
  });

  // 4. *_hash check verified on every postAction
  await runTest('4. No response contains a *_hash field', async () => {
    const r = await postAction('owner.getCustomer', { token: ownerToken, customerId: 'CW001' });
    assert.equal(r.ok, true);
    assert.equal(/"[^"]*_hash"\s*:/.test(JSON.stringify(r)), false);
  });

  // 5. Role checks on new actions
  await runTest('5. Worker/customer blocked (NOT_ALLOWED); no token returns UNAUTHENTICATED', async () => {
    for (const act of ['owner.getHome', 'owner.listDues', 'owner.getCustomer']) {
      const rw = await postAction(act, { token: workerToken });
      assert.equal(rw.error.code, 'NOT_ALLOWED');
      const rc = await postAction(act, { customerToken: CUSTOMER_TOKEN_1 });
      assert.equal(rc.error.code, 'NOT_ALLOWED');
      const rn = await postAction(act, {});
      assert.equal(rn.error.code, 'UNAUTHENTICATED');
    }
  });

  // 6. Invented actions -> NOT_ALLOWED
  await runTest('6. Invented actions return NOT_ALLOWED', async () => {
    for (const bad of ['updatePayment', 'deletePayment', 'setStatus', 'markPaid', 'deleteInvoice']) {
      const r = await postAction(bad, { token: ownerToken });
      assert.equal(r.error.code, 'NOT_ALLOWED');
    }
  });

  // 7. Invalid UTR format -> BAD_REQUEST
  await runTest('7. recordPayment with invalid UTR format returns BAD_REQUEST', async () => {
    const r = await postAction('owner.recordPayment', {
      token: ownerToken, customerId: 'CW001', amount: 100, mode: 'UPI', utr: 'bad_utr!'
    });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'BAD_REQUEST');
  });

  console.table(results);
  const failed = results.filter((r) => r.status === 'FAIL').length;
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
