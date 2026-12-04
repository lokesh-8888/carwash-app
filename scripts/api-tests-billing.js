#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-billing.js
 * Purpose: Black-box golden-set integration tests for Phase 2 billing engine
 * Owning phase: Phase 2 (v0.0.3)
 * Rule: Zero dependencies; never print env var values; run after resetBillingTestData().
 */

const assert = require('node:assert/strict');

const REQUIRED_VARS = ['API_URL', 'WORKER_PIN', 'OWNER_PIN', 'CUSTOMER_TOKEN_1'];
const missingOrPlaceholder = REQUIRED_VARS.filter((key) => {
  const val = process.env[key];
  return !val || !String(val).trim() || String(val).includes('PASTE_');
});

if (missingOrPlaceholder.length > 0) {
  console.error(
    'Missing or placeholder env var(s): ' + missingOrPlaceholder.join(', ') + '\n' +
    'Fix: copy .env.example to .env, fill in the test values, and run:\n' +
    '  node --env-file=.env scripts/api-tests-billing.js'
  );
  process.exit(1);
}

const API_URL = process.env.API_URL;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const OWNER_PIN = process.env.OWNER_PIN;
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
  const deviceId = 'billingtest-' + Date.now();
  const runTs = String(Date.now());

  const ownerLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId });
  assert.equal(ownerLogin.ok, true, 'Owner login failed');
  const ownerToken = ownerLogin.data.token;

  const workerLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId });
  assert.equal(workerLogin.ok, true, 'Worker login failed');
  const workerToken = workerLogin.data.token;

  // Pre-check: remind if Invoices is not empty
  const preList = await postAction('owner.listInvoices', { token: ownerToken });
  assert.equal(preList.ok, true, 'owner.listInvoices failed (did you deploy a New version?): ' + JSON.stringify(preList));
  if (preList.data.invoices.length > 0) {
    console.error('Invoices tab is not empty. Run resetBillingTestData() in the Apps Script editor before running api-tests-billing.js.');
    process.exit(1);
  }

  let novInvoicesByCust = {};

  // 1. Run 2026-11 invoices -> created=6, CW001-1126..CW006-1126, whole rupees 400,500,350,200,800,500, paise 1..99
  await runTest('1. owner.runInvoices 2026-11 creates 6 golden invoices with unique paise', async () => {
    const custRes = await postAction('owner.listCustomers', { token: ownerToken });
    const r = await postAction('owner.runInvoices', { token: ownerToken, month: '2026-11' });
    assert.equal(r.ok, true, JSON.stringify(r));
    if (r.data.summary.created !== 6) {
      throw new Error('created=' + r.data.summary.created + ', customers=' + (custRes.data ? custRes.data.customers.length : '?') + ', summary=' + JSON.stringify(r.data.summary));
    }

    const listed = await postAction('owner.listInvoices', { token: ownerToken, month: '2026-11' });
    assert.equal(listed.ok, true);
    assert.equal(listed.data.invoices.length, 6);

    const expected = {
      CW001: { ref: 'CW001-1126', base: 400 },
      CW002: { ref: 'CW002-1126', base: 500 },
      CW003: { ref: 'CW003-1126', base: 350 },
      CW004: { ref: 'CW004-1126', base: 200 },
      CW005: { ref: 'CW005-1126', base: 800 },
      CW006: { ref: 'CW006-1126', base: 500 }
    };
    for (const inv of listed.data.invoices) {
      novInvoicesByCust[inv.customer_id] = inv;
      const exp = expected[inv.customer_id];
      assert.ok(exp, 'Unexpected customer ' + inv.customer_id);
      assert.equal(inv.invoice_ref, exp.ref);
      assert.equal(Math.floor(inv.amount_due), exp.base);
      const p = Math.round((inv.amount_due - exp.base) * 100);
      assert.ok(p >= 1 && p <= 99, 'Paise out of 1..99: ' + p);
    }
  });

  // 2. Re-run 2026-11 -> created=0, skipped_existing=6
  await runTest('2. owner.runInvoices 2026-11 again is idempotent', async () => {
    const r = await postAction('owner.runInvoices', { token: ownerToken, month: '2026-11' });
    assert.equal(r.ok, true);
    assert.equal(r.data.summary.created, 0);
    assert.equal(r.data.summary.skipped_existing, 6);
  });

  // 3. Record golden payments
  let p1Id = 'REQ1_' + runTs;
  await runTest('3. Golden payments set Paid, Partial, Paid, Overpaid; CW003/CW006 stay Unpaid', async () => {
    const p1 = await postAction('owner.recordPayment', {
      token: ownerToken, customerId: 'CW001', amount: novInvoicesByCust.CW001.amount_due,
      mode: 'UPI', utr: 'UTR1' + runTs, invoiceRef: 'CW001-1126', requestId: p1Id
    });
    assert.equal(p1.ok, true, JSON.stringify(p1));
    assert.equal(p1.data.invoices[0].status, 'Paid');

    const p2 = await postAction('owner.recordPayment', {
      token: ownerToken, customerId: 'CW002', amount: 250,
      mode: 'UPI', utr: 'UTR2' + runTs, invoiceRef: 'CW002-1126'
    });
    assert.equal(p2.ok, true, JSON.stringify(p2));
    assert.equal(p2.data.invoices[0].status, 'Partial');
    const expectedBal = Number((novInvoicesByCust.CW002.amount_due - 250).toFixed(2));
    assert.equal(p2.data.invoices[0].balance, expectedBal);

    const p4 = await postAction('owner.recordPayment', {
      token: ownerToken, customerId: 'CW004', amount: novInvoicesByCust.CW004.amount_due,
      mode: 'cash', invoiceRef: 'CW004-1126'
    });
    assert.equal(p4.ok, true, JSON.stringify(p4));
    assert.equal(p4.data.invoices[0].status, 'Paid');

    const p5 = await postAction('owner.recordPayment', {
      token: ownerToken, customerId: 'CW005', amount: 900,
      mode: 'UPI', utr: 'UTR5' + runTs, invoiceRef: 'CW005-1126'
    });
    assert.equal(p5.ok, true, JSON.stringify(p5));
    assert.equal(p5.data.invoices[0].status, 'Overpaid');

    const listed = await postAction('owner.listInvoices', { token: ownerToken, month: '2026-11' });
    const cw3 = listed.data.invoices.find((i) => i.customer_id === 'CW003');
    const cw6 = listed.data.invoices.find((i) => i.customer_id === 'CW006');
    assert.equal(cw3.status, 'Unpaid');
    assert.equal(cw6.status, 'Unpaid');
  });

  // 4. Duplicate UTR -> BAD_REQUEST; same requestId twice -> duplicate:true
  await runTest('4. Duplicate UTR rejected (S-4) and duplicate requestId is idempotent', async () => {
    const dupUtr = await postAction('owner.recordPayment', {
      token: ownerToken, customerId: 'CW003', amount: 100, mode: 'UPI', utr: 'utr2' + runTs
    });
    assert.equal(dupUtr.ok, false);
    assert.equal(dupUtr.error.code, 'BAD_REQUEST');

    const dupReq = await postAction('owner.recordPayment', {
      token: ownerToken, customerId: 'CW001', amount: novInvoicesByCust.CW001.amount_due,
      mode: 'UPI', utr: 'UTR1' + runTs, invoiceRef: 'CW001-1126', requestId: p1Id
    });
    assert.equal(dupReq.ok, true, JSON.stringify(dupReq));
    assert.equal(dupReq.data.duplicate, true);
  });

  // 5. Reverse CW001 payment -> back to Unpaid; reversing again -> BAD_REQUEST; original untouched
  await runTest('5. Reverse CW001 payment restores Unpaid and cannot reverse twice', async () => {
    const rev = await postAction('owner.reversePayment', {
      token: ownerToken, paymentId: p1Id, reason: 'Wrong customer'
    });
    assert.equal(rev.ok, true);
    assert.equal(rev.data.invoices[0].status, 'Unpaid');

    const revAgain = await postAction('owner.reversePayment', {
      token: ownerToken, paymentId: p1Id, reason: 'Duplicate reversal'
    });
    assert.equal(revAgain.ok, false);
    assert.equal(revAgain.error.code, 'BAD_REQUEST');

    const pays = await postAction('owner.listPayments', { token: ownerToken, customerId: 'CW001' });
    const orig = pays.data.payments.find((p) => p.payment_id === p1Id);
    assert.equal(orig.amount, novInvoicesByCust.CW001.amount_due);
  });

  // 6. Run 2026-12 (only if 2026-12 is already a past month; otherwise verify current-month guard)
  await runTest('6. 2026-12 skips stopped CW006 and absorbs CW005 credit (or blocked if 2026-12 is current)', async () => {
    const now = new Date();
    const curMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    const dec = await postAction('owner.runInvoices', { token: ownerToken, month: '2026-12' });
    if (curMonth <= '2026-12') {
      assert.equal(dec.ok, false);
      assert.equal(dec.error.code, 'BAD_REQUEST');
    } else {
      assert.equal(dec.ok, true);
      const decList = await postAction('owner.listInvoices', { token: ownerToken, month: '2026-12' });
      assert.equal(decList.data.invoices.some((i) => i.customer_id === 'CW006'), false);
      const kiranAll = await postAction('owner.listInvoices', { token: ownerToken, customerId: 'CW005' });
      const kNov = kiranAll.data.invoices.find((i) => i.month === '2026-11');
      const kDec = kiranAll.data.invoices.find((i) => i.month === '2026-12');
      assert.equal(kNov.status, 'Paid');
      assert.equal(kDec.status, 'Partial');
    }
  });

  // 7. Current or future month -> BAD_REQUEST
  await runTest('7. Current or future month rejected with BAD_REQUEST', async () => {
    const now = new Date();
    const curMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    const r = await postAction('owner.runInvoices', { token: ownerToken, month: curMonth });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'BAD_REQUEST');
  });

  // 8. updateInvoiceAmount & markInvoiceSent rules
  await runTest('8. updateInvoiceAmount works on unsent/unpaid CW003, fails after send and on paid CW004', async () => {
    const upd = await postAction('owner.updateInvoiceAmount', {
      token: ownerToken, invoiceRef: 'CW003-1126', amount: 360.55, reason: 'Manual adjustment'
    });
    assert.equal(upd.ok, true);
    assert.equal(upd.data.amount_due, 360.55);

    const s1 = await postAction('owner.markInvoiceSent', { token: ownerToken, invoiceRef: 'CW003-1126' });
    assert.equal(s1.ok, true);
    const s2 = await postAction('owner.markInvoiceSent', { token: ownerToken, invoiceRef: 'CW003-1126' });
    assert.equal(s2.ok, true);
    assert.equal(s2.data.sent_at, s1.data.sent_at);

    const updSent = await postAction('owner.updateInvoiceAmount', {
      token: ownerToken, invoiceRef: 'CW003-1126', amount: 370.55, reason: 'After sent'
    });
    assert.equal(updSent.ok, false);
    assert.equal(updSent.error.code, 'BAD_REQUEST');

    const updPaid = await postAction('owner.updateInvoiceAmount', {
      token: ownerToken, invoiceRef: 'CW004-1126', amount: 210.55, reason: 'After paid'
    });
    assert.equal(updPaid.ok, false);
    assert.equal(updPaid.error.code, 'BAD_REQUEST');
  });

  // 9. Role checks & forbidden actions
  await runTest('9. Worker/customer blocked from billing actions; invented actions return NOT_ALLOWED', async () => {
    const billingActions = [
      'owner.runInvoices', 'owner.listInvoices', 'owner.getInvoice',
      'owner.updateInvoiceAmount', 'owner.markInvoiceSent',
      'owner.recordPayment', 'owner.reversePayment', 'owner.listPayments'
    ];
    for (const act of billingActions) {
      const rw = await postAction(act, { token: workerToken });
      assert.equal(rw.error.code, 'NOT_ALLOWED', 'Worker allowed on ' + act);
      const rc = await postAction(act, { customerToken: CUSTOMER_TOKEN_1 });
      assert.equal(rc.error.code, 'NOT_ALLOWED', 'Customer allowed on ' + act);
    }
    for (const bad of ['updatePayment', 'deletePayment', 'setStatus', 'markPaid']) {
      const r = await postAction(bad, { token: ownerToken });
      assert.equal(r.error.code, 'NOT_ALLOWED', 'Invented action allowed: ' + bad);
    }
  });

  // 10. *_hash check verified on every postAction call
  await runTest('10. No response contains a *_hash field', async () => {
    const r = await postAction('owner.listInvoices', { token: ownerToken });
    assert.equal(r.ok, true);
    assert.equal(/"[^"]*_hash"\s*:/.test(JSON.stringify(r)), false);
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
