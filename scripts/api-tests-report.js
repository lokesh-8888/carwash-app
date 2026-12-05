#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-report.js
 * Purpose: Black-box integration tests for Phase 5 customer report (/r/) & washPhoto endpoints
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: Zero dependencies; never print env var values; never delete Sheet rows.
 */

const assert = require('node:assert/strict');

const REQUIRED_VARS = ['API_URL', 'OWNER_PIN', 'WORKER_PIN', 'CUSTOMER_TOKEN_1', 'CUSTOMER_TOKEN_2'];
const missingOrPlaceholder = REQUIRED_VARS.filter((key) => {
  const val = process.env[key];
  return !val || !String(val).trim() || String(val).includes('PASTE_');
});

if (missingOrPlaceholder.length > 0) {
  console.error(
    'Missing or placeholder env var(s): ' + missingOrPlaceholder.join(', ') + '\n' +
    'Fix: copy .env.example to .env, fill in the test values, and run:\n' +
    '  node --env-file=.env scripts/api-tests-report.js'
  );
  process.exit(1);
}

const API_URL = process.env.API_URL;
const OWNER_PIN = process.env.OWNER_PIN;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const CUSTOMER_TOKEN_1 = process.env.CUSTOMER_TOKEN_1;
const CUSTOMER_TOKEN_2 = process.env.CUSTOMER_TOKEN_2;

const TINY_JPEG_B64 =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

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

function istTodayYmd() {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function shiftMonth(ym, delta) {
  let y = parseInt(ym.slice(0, 4), 10);
  let m = parseInt(ym.slice(5, 7), 10) + delta;
  while (m <= 0) {
    y -= 1;
    m += 12;
  }
  while (m > 12) {
    y += 1;
    m -= 12;
  }
  return y + '-' + String(m).padStart(2, '0');
}

function daysInMonth(ym) {
  const y = parseInt(ym.slice(0, 4), 10);
  const m = parseInt(ym.slice(5, 7), 10);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

async function main() {
  const ts = Date.now();
  const deviceId = 'reporttest-' + ts;
  const todayYmd = istTodayYmd();
  const curMonth = todayYmd.slice(0, 7);

  const oLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId });
  assert.equal(oLogin.ok, true, 'Owner login failed');
  const ownerToken = oLogin.data.token;

  const wLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId });
  assert.equal(wLogin.ok, true, 'Worker login failed');
  const workerToken = wLogin.data.token;

  let rep1Data = null;

  // 1. customer.report with token 1
  await runTest('1. customer.report token 1 shape, isolation & no forbidden fields (D-31, D-37, S-17)', async () => {
    const r = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1 });
    assert.equal(r.ok, true, r.error && r.error.message);
    rep1Data = r.data;

    assert.ok(rep1Data.customer && rep1Data.customer.name);
    assert.ok(Array.isArray(rep1Data.vehicles));
    assert.ok(rep1Data.calendar && rep1Data.calendar.month === curMonth);
    assert.equal(rep1Data.calendar.days_in_month, daysInMonth(curMonth));

    const raw = JSON.stringify(rep1Data);
    for (const forbidden of ['"phone"', '"flat_or_address"', '"notes"', '"worker_id"', '"worker_name"', '"photo_file_id"', '_hash']) {
      assert.equal(raw.includes(forbidden), false, `Forbidden field present: ${forbidden}`);
    }

    const r2 = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_2 });
    assert.equal(r2.ok, true, r2.error && r2.error.message);
    if (r2.data.customer.name !== rep1Data.customer.name) {
      assert.equal(raw.includes(r2.data.customer.name), false, 'Leaked customer 2 name');
    }
    for (const v2 of r2.data.vehicles) {
      assert.equal(raw.includes(v2.number_plate), false, `Leaked customer 2 plate: ${v2.number_plate}`);
    }
  });

  // 2. Invalid tokens return identical invalid-link response
  await runTest('2. All invalid tokens return identical UNAUTHENTICATED Link not valid response', async () => {
    const badTokens = [
      '',
      'abc12345678',
      'abc1234567890',
      'WrongTok9999',
      workerToken,
      ownerToken,
      'x'.repeat(300),
      '"<script>alert(1)</script>"'
    ];
    const responses = [];
    for (const tok of badTokens) {
      const res = await postAction('customer.report', { customerToken: tok });
      assert.equal(res.ok, false);
      assert.equal(res.error.code, 'UNAUTHENTICATED');
      responses.push(JSON.stringify(res));
    }
    for (let i = 1; i < responses.length; i++) {
      assert.equal(responses[i], responses[0], `Response mismatch at index ${i}`);
    }
  });

  // 3. Consistency with owner.getCustomer
  await runTest('3. Dues totals and invoice statuses match owner.getCustomer', async () => {
    assert.ok(rep1Data);
    const dir = await postAction('owner.listCustomerDirectory', { token: ownerToken });
    assert.equal(dir.ok, true);
    const match = dir.data.customers.find((c) => c.name === rep1Data.customer.name);
    assert.ok(match, 'Could not find token 1 customer in directory');

    const cust = await postAction('owner.getCustomer', { token: ownerToken, customerId: match.customer_id });
    assert.equal(cust.ok, true, cust.error && cust.error.message);

    let ownerOpenPaise = 0;
    const ownerStatusByRef = {};
    for (const inv of cust.data.invoices) {
      ownerStatusByRef[inv.invoice_ref] = inv.status;
      const b = Math.round(Number(inv.balance || 0) * 100);
      if (b > 0) ownerOpenPaise += b;
    }
    assert.equal(Math.round(Number(rep1Data.dues.total_balance) * 100), ownerOpenPaise);
    for (const histInv of rep1Data.dues.history) {
      assert.equal(histInv.status, ownerStatusByRef[histInv.invoice_ref]);
    }
  });

  // 4. Month window validation
  await runTest('4. Previous month succeeds; 2 months back and future month return BAD_REQUEST', async () => {
    const prev = shiftMonth(curMonth, -1);
    const twoBack = shiftMonth(curMonth, -2);
    const next = shiftMonth(curMonth, 1);

    const rPrev = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1, month: prev });
    assert.equal(rPrev.ok, true, rPrev.error && rPrev.error.message);
    assert.equal(rPrev.data.calendar.month, prev);
    assert.equal(rPrev.data.calendar.days_in_month, daysInMonth(prev));

    const rOld = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1, month: twoBack });
    assert.equal(rOld.ok, false);
    assert.equal(rOld.error.code, 'BAD_REQUEST');

    const rFut = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1, month: next });
    assert.equal(rFut.ok, false);
    assert.equal(rFut.error.code, 'BAD_REQUEST');
  });

  // 5. Log wash via worker.logWash -> appears in calendar + washPhoto returns image + token 2 gets NOT_FOUND
  await runTest('5. worker.logWash appears in calendar, customer.washPhoto returns image, token 2 gets NOT_FOUND', async () => {
    const wid = 'repwash_' + ts + '_abcd1234';
    const logRes = await postAction('worker.logWash', {
      token: workerToken,
      washId: wid,
      vehicleId: 'V001',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today',
      confirmAgain: true
    });
    assert.equal(logRes.ok, true, logRes.error && logRes.error.message);

    const rep = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1 });
    assert.equal(rep.ok, true);
    const todayNum = parseInt(todayYmd.slice(8, 10), 10);
    const vCal = rep.data.calendar.vehicles.find((v) => v.vehicle_id === 'V001');
    assert.ok(vCal, 'V001 missing from CW001 calendar');
    const dayObj = vCal.days.find((d) => d.day === todayNum);
    assert.ok(dayObj && dayObj.state === 'washed');
    const logged = dayObj.washes.find((w) => w.wash_id === wid);
    assert.ok(logged, 'Logged wash missing from calendar day');
    assert.equal(logged.photo, 'available');
    assert.ok(logged.time_label);

    const pRes = await postAction('customer.washPhoto', { customerToken: CUSTOMER_TOKEN_1, washId: wid });
    assert.equal(pRes.ok, true, pRes.error && pRes.error.message);
    assert.ok(pRes.data.dataUrl && pRes.data.dataUrl.startsWith('data:image/'));
    assert.equal('fileId' in pRes.data, false);

    const pOther = await postAction('customer.washPhoto', { customerToken: CUSTOMER_TOKEN_2, washId: wid });
    const pMiss = await postAction('customer.washPhoto', { customerToken: CUSTOMER_TOKEN_2, washId: 'NO_SUCH_WASH_' + ts });
    assert.equal(pOther.ok, false);
    assert.equal(pOther.error.code, 'NOT_FOUND');
    assert.equal(JSON.stringify(pOther), JSON.stringify(pMiss));
  });

  // 6. Stopped customers (D-34)
  await runTest('6. Stopped customer access (CW006 if balance > 0; >30d stopped ZZTEST denied)', async () => {
    const reg6 = await postAction('owner.regenerateCustomerToken', { token: ownerToken, customerId: 'CW006' });
    assert.equal(reg6.ok, true, reg6.error && reg6.error.message);
    const cust6 = await postAction('owner.getCustomer', { token: ownerToken, customerId: 'CW006' });
    assert.equal(cust6.ok, true);
    const hasOpen6 = cust6.data.invoices.some((inv) => Number(inv.balance || 0) > 0);
    if (hasOpen6) {
      const r6 = await postAction('customer.report', { customerToken: reg6.data.customerToken });
      assert.equal(r6.ok, true, 'CW006 with open balance should be allowed per D-34');
    }

    const listPlans = await postAction('owner.listPlans', { token: ownerToken });
    const activePlan = listPlans.data.plans.find((p) => p.active === 'Y');
    const cRes = await postAction('owner.createCustomer', {
      token: ownerToken,
      requestId: 'repstop_' + ts,
      fields: {
        name: 'ZZTEST-Stopped-' + ts,
        phone: '9' + String(ts).slice(-9),
        flat_or_address: 'Z-900',
        plan_code: activePlan.plan_code,
        start_date: '2026-01-01'
      },
      vehicles: [{ type: 'car', number_plate: 'TS09RP' + String(ts).slice(-4), model: 'Swift', colour: 'White' }]
    });
    assert.equal(cRes.ok, true, cRes.error && cRes.error.message);
    const zCid = cRes.data.customer.customer_id;

    const stopRes = await postAction('owner.stopCustomer', { token: ownerToken, customerId: zCid, endDate: '2026-02-01' });
    assert.equal(stopRes.ok, true, stopRes.error && stopRes.error.message);

    const linkRes = await postAction('owner.getReportLink', { token: ownerToken, customerId: zCid });
    assert.equal(linkRes.ok, true);
    assert.ok(linkRes.data.token);

    const zRep = await postAction('customer.report', { customerToken: linkRes.data.token });
    assert.equal(zRep.ok, false);
    assert.equal(zRep.error.code, 'UNAUTHENTICATED');
  });

  // 7. Forbidden customer.* actions & worker session token on customer.report
  await runTest('7. Made-up customer actions return NOT_ALLOWED; worker session token gets invalid-link', async () => {
    for (const act of ['customer.markPaid', 'customer.pay', 'customer.updateProfile', 'customer.setStatus', 'customer.deleteWash']) {
      const r = await postAction(act, { customerToken: CUSTOMER_TOKEN_1 });
      assert.equal(r.ok, false);
      assert.equal(r.error.code, 'NOT_ALLOWED', `${act} should be NOT_ALLOWED`);
    }
    const wAsCust = await postAction('customer.report', { token: workerToken });
    assert.equal(wAsCust.ok, false);
    assert.equal(wAsCust.error.code, 'UNAUTHENTICATED');
    assert.equal(wAsCust.error.message, 'Link not valid.');
  });

  // 8. 10 parallel customer.report calls
  await runTest('8. 10 parallel customer.report calls succeed within 8 s', async () => {
    const runs = Array.from({ length: 10 }, async () => {
      const t0 = Date.now();
      const r = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1 });
      return { ok: r.ok, ms: Date.now() - t0 };
    });
    const out = await Promise.all(runs);
    out.forEach((x) => assert.equal(x.ok, true));
    const times = out.map((x) => x.ms).sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    const max = times[times.length - 1];
    console.log(`  [Parallel 10x customer.report] median=${median}ms max=${max}ms`);
    assert.ok(max <= 8000, `Max latency ${max}ms exceeded 8000ms`);
  });

  console.log('\nPhase 5 Customer Report API Test Results');
  console.log('------------------------------------------------------------');
  let failed = 0;
  for (const r of results) {
    if (r.status === 'FAIL') failed++;
    console.log(`${r.status.padEnd(4)} | ${r.name}${r.detail ? ' -> ' + r.detail : ''}`);
  }
  console.log('------------------------------------------------------------');
  console.log(`Total: ${results.length}, Passed: ${results.length - failed}, Failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
