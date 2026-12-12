#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-manage.js
 * Purpose: Integration tests for Phase 4b owner management endpoints (O-4, O-5, O-10..O-13, S-1, D-4, D-22..D-29)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Zero dependencies; never delete rows; clean up ZZTEST- records via stop/deactivate only; never print env var values.
 */

const assert = require('node:assert/strict');

const REQUIRED_VARS = ['API_URL', 'OWNER_PIN', 'WORKER_PIN'];
const missingOrPlaceholder = REQUIRED_VARS.filter((key) => {
  const val = process.env[key];
  return !val || !String(val).trim() || String(val).includes('PASTE_');
});

if (missingOrPlaceholder.length > 0) {
  console.error(
    'Missing or placeholder env var(s): ' + missingOrPlaceholder.join(', ') + '\n' +
    'Fix: copy .env.example to .env, fill in the test values, and run:\n' +
    '  node --env-file=.env scripts/api-tests-manage.js'
  );
  process.exit(1);
}

const API_URL = process.env.API_URL;
const OWNER_PIN = process.env.OWNER_PIN;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;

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
  const ts = Date.now();
  const deviceId = 'managetest-' + ts;

  const oLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId });
  assert.equal(oLogin.ok, true, 'Owner login failed');
  const ownerToken = oLogin.data.token;

  const wLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId });
  assert.equal(wLogin.ok, true, 'Worker login failed');
  const workerToken = wLogin.data.token;

  let testPlanCode = '';
  let testCustId = '';
  let testVehId = '';
  let testWorkerId = '';
  let testWorkerName = 'ZZTEST-Worker-' + String(ts).slice(-5);

  // 1. Worker token cannot call Phase 4b owner endpoints
  await runTest('1. Worker token rejected on Phase 4b owner endpoints', async () => {
    const r = await postAction('owner.listPlans', { token: workerToken });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'NOT_ALLOWED');
  });

  // 2. Plan create with idempotency + update
  await runTest('2. Plan create (idempotent) & update', async () => {
    const rid = 'plan_' + ts;
    const code = 'ZZTEST_' + String(ts).slice(-6);
    const p1 = await postAction('owner.createPlan', {
      token: ownerToken,
      requestId: rid,
      fields: { plan_code: code, label: 'ZZTEST Plan ' + ts, price: 600, active: 'Y' }
    });
    assert.equal(p1.ok, true, p1.error && p1.error.message);
    assert.equal(p1.data.duplicate, false);
    testPlanCode = p1.data.plan.plan_code;

    const p2 = await postAction('owner.createPlan', {
      token: ownerToken,
      requestId: rid,
      fields: { plan_code: code, label: 'ZZTEST Plan ' + ts, price: 600, active: 'Y' }
    });
    assert.equal(p2.ok, true);
    assert.equal(p2.data.duplicate, true);
    assert.equal(p2.data.plan.plan_code, testPlanCode);

    const upd = await postAction('owner.updatePlan', {
      token: ownerToken,
      planCode: testPlanCode,
      patch: { price: 650, active: 'N' }
    });
    assert.equal(upd.ok, true, upd.error && upd.error.message);
    assert.equal(Number(upd.data.plan.price), 650);
  });

  // 3. Customer + first vehicle create (idempotent), update, stop, reactivate
  await runTest('3. Customer + vehicle create (idempotent), update, stop & reactivate', async () => {
    const listPlans = await postAction('owner.listPlans', { token: ownerToken });
    assert.equal(listPlans.ok, true);
    const activePlan = listPlans.data.plans.find((p) => p.active === 'Y');
    assert.ok(activePlan, 'Need at least one active plan');

    const rid = 'cust_' + ts;
    const phone = '9' + String(ts).slice(-9);
    const plate = 'TS09ZZ' + String(ts).slice(-4);
    const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

    const c1 = await postAction('owner.createCustomer', {
      token: ownerToken,
      requestId: rid,
      fields: { name: 'ZZTEST-Cust-' + ts, flat_or_address: 'Z-999', phone, plan_code: activePlan.plan_code, start_date: today },
      vehicles: [{ type: 'car', number_plate: plate, model: 'Swift', colour: 'White' }]
    });
    assert.equal(c1.ok, true, c1.error && c1.error.message);
    assert.equal(c1.data.duplicate, false);
    testCustId = c1.data.customer.customer_id;

    const c2 = await postAction('owner.createCustomer', {
      token: ownerToken,
      requestId: rid,
      fields: { name: 'ZZTEST-Cust-' + ts, flat_or_address: 'Z-999', phone, plan_code: activePlan.plan_code, start_date: today },
      vehicles: [{ type: 'car', number_plate: plate, model: 'Swift', colour: 'White' }]
    });
    assert.equal(c2.ok, true);
    assert.equal(c2.data.duplicate, true);

    const upd = await postAction('owner.updateCustomer', {
      token: ownerToken,
      customerId: testCustId,
      patch: { flat_or_address: 'Z-998' }
    });
    assert.equal(upd.ok, true, upd.error && upd.error.message);
    assert.equal(upd.data.customer.flat_or_address, 'Z-998');

    const stop = await postAction('owner.stopCustomer', { token: ownerToken, customerId: testCustId, endDate: today });
    assert.equal(stop.ok, true, stop.error && stop.error.message);
    assert.equal(stop.data.customer.active, 'N');

    const react = await postAction('owner.reactivateCustomer', { token: ownerToken, customerId: testCustId, reason: 'API test reactivate' });
    assert.equal(react.ok, true, react.error && react.error.message);
    assert.equal(react.data.customer.active, 'Y');
  });

  // 4. Vehicle add, update, deactivate, reactivate
  await runTest('4. Vehicle add, update, deactivate & reactivate', async () => {
    assert.ok(testCustId);
    const plate2 = 'TS09ZY' + String(ts).slice(-4);
    const v1 = await postAction('owner.addVehicle', {
      token: ownerToken,
      customerId: testCustId,
      requestId: 'veh_' + ts,
      fields: { type: 'bike', number_plate: plate2, model: 'Activa', colour: 'Black' }
    });
    assert.equal(v1.ok, true, v1.error && v1.error.message);
    testVehId = v1.data.vehicle.vehicle_id;

    const vUpd = await postAction('owner.updateVehicle', {
      token: ownerToken,
      vehicleId: testVehId,
      patch: { colour: 'Blue' }
    });
    assert.equal(vUpd.ok, true);
    assert.equal(vUpd.data.vehicle.colour, 'Blue');

    const vDeact = await postAction('owner.deactivateVehicle', { token: ownerToken, vehicleId: testVehId });
    assert.equal(vDeact.ok, true);
    assert.equal(vDeact.data.vehicle.active, 'N');

    const vReact = await postAction('owner.reactivateVehicle', { token: ownerToken, vehicleId: testVehId });
    assert.equal(vReact.ok, true);
    assert.equal(vReact.data.vehicle.active, 'Y');
  });

  // 5. Derived report link & regenerate (D-22)
  await runTest('5. Derived report link & regenerate kills old token (D-22)', async () => {
    assert.ok(testCustId);
    const l1 = await postAction('owner.getReportLink', { token: ownerToken, customerId: testCustId });
    assert.equal(l1.ok, true);
    assert.ok(l1.data.token && l1.data.token.length === 12);

    const r1 = await postAction('customer.report', { customerToken: l1.data.token });
    assert.equal(r1.ok, true, r1.error && r1.error.message);

    const reg = await postAction('owner.regenerateCustomerToken', { token: ownerToken, customerId: testCustId });
    assert.equal(reg.ok, true, reg.error && reg.error.message);
    assert.ok(reg.data.customerToken && reg.data.customerToken.length === 12);
    assert.notEqual(reg.data.customerToken, l1.data.token);

    const oldCheck = await postAction('customer.report', { customerToken: l1.data.token });
    assert.equal(oldCheck.ok, false);

    const newCheck = await postAction('customer.report', { customerToken: reg.data.customerToken });
    assert.equal(newCheck.ok, true, newCheck.error && newCheck.error.message);
  });

  // 6. Follow-ups add, list, complete (D-4)
  await runTest('6. Follow-ups add, list & complete (D-4)', async () => {
    assert.ok(testCustId);
    const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    const add = await postAction('owner.addFollowup', {
      token: ownerToken,
      customerId: testCustId,
      note: 'ZZTEST follow-up call',
      nextDate: today
    });
    assert.equal(add.ok, true);

    const list1 = await postAction('owner.listFollowups', { token: ownerToken });
    assert.equal(list1.ok, true);
    assert.ok(list1.data.followups.some((f) => f.customer_id === testCustId));

    const done = await postAction('owner.completeFollowup', { token: ownerToken, customerId: testCustId });
    assert.equal(done.ok, true);

    const list2 = await postAction('owner.listFollowups', { token: ownerToken });
    assert.equal(list2.ok, true);
    assert.equal(list2.data.followups.some((f) => f.customer_id === testCustId), false);
  });

  // 7. Reminders queue, build (with S-2), logReminder
  await runTest('7. Reminders queue, buildReminder includes S-2 & logReminder', async () => {
    assert.ok(testCustId);
    const q = await postAction('owner.getReminderQueue', { token: ownerToken });
    assert.equal(q.ok, true);
    const built = await postAction('owner.buildReminder', {
      token: ownerToken,
      customerId: testCustId,
      origin: 'https://example.pages.dev',
      // On the multi-owner Worker `slug` selects the owner, so it must match the API_URL owner (?o=).
      slug: new URL(API_URL).searchParams.get('o') || 'test'
    });
    assert.equal(built.ok, true, built.error && built.error.message);
    assert.ok(built.data.message.includes('verify') || built.data.message.includes('UPI') || built.data.message.includes('report'));

    const logged = await postAction('owner.logReminder', { token: ownerToken, customerId: testCustId });
    assert.equal(logged.ok, true);
  });

  // 8. Worker create, login, reset PIN kills old session (D-24), deactivate
  await runTest('8. Worker create, reset PIN invalidates old session (D-24), deactivate', async () => {
    const wPhone = '8' + String(ts).slice(-9);
    const cw = await postAction('owner.createWorker', {
      token: ownerToken,
      requestId: 'wrk_' + ts,
      fields: { name: testWorkerName, phone: wPhone, pin: '1357' }
    });
    assert.equal(cw.ok, true, cw.error && cw.error.message);
    testWorkerId = cw.data.worker.worker_id;

    const wl = await postAction('login.worker', { name: testWorkerName, pin: '1357', deviceId: 'wdev-' + ts });
    assert.equal(wl.ok, true);
    const oldWToken = wl.data.token;

    const rp = await postAction('owner.resetWorkerPin', { token: ownerToken, workerId: testWorkerId, pin: '2468' });
    assert.equal(rp.ok, true);

    const afterReset = await postAction('worker.myCount', { token: oldWToken });
    assert.equal(afterReset.ok, false);
    assert.equal(afterReset.error.code, 'UNAUTHENTICATED');

    const deact = await postAction('owner.deactivateWorker', { token: ownerToken, workerId: testWorkerId });
    assert.equal(deact.ok, true);
  });

  // 9. Worker wash counts
  await runTest('9. Worker wash counts range returns rows', async () => {
    const wc = await postAction('owner.workerWashCounts', { token: ownerToken });
    assert.equal(wc.ok, true);
    assert.ok(Array.isArray(wc.data.rows));
  });

  // 10. Settings read & update + VPA change rejects wrong PIN & succeeds with right PIN (then restores)
  await runTest('10. Settings update & changeVpa PIN enforcement', async () => {
    const gs = await postAction('owner.getSettings', { token: ownerToken });
    assert.equal(gs.ok, true);
    const origVpa = gs.data.settings.owner_vpa;
    const origWa = gs.data.settings.whatsapp_number;

    if (!origWa) {
      await postAction('owner.updateSettings', { token: ownerToken, patch: { whatsapp_number: '9876543210' } });
    }

    const badPin = await postAction('owner.changeVpa', {
      token: ownerToken,
      newVpa: 'zztest@upi',
      pin: '000000',
      deviceId: 'vpadev-' + ts
    });
    assert.equal(badPin.ok, false);
    assert.equal(badPin.error.code, 'UNAUTHENTICATED');

    const goodPin = await postAction('owner.changeVpa', {
      token: ownerToken,
      newVpa: 'zztest@upi',
      pin: OWNER_PIN,
      deviceId
    });
    assert.equal(goodPin.ok, true, goodPin.error && goodPin.error.message);
    assert.ok(goodPin.data.alertMessage.includes('UPI ID changed'));

    if (origVpa) {
      const restore = await postAction('owner.changeVpa', {
        token: ownerToken,
        newVpa: origVpa,
        pin: OWNER_PIN,
        deviceId
      });
      assert.equal(restore.ok, true);
    }
    if (!origWa) {
      await postAction('owner.updateSettings', { token: ownerToken, patch: { whatsapp_number: '' } });
    }
  });

  // 11. Export month returns BOM CSVs & rejects future month
  await runTest('11. Export month CSVs have BOM + CRLF & reject future month', async () => {
    const curMonth = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7);
    const exp = await postAction('owner.exportMonth', { token: ownerToken, month: curMonth });
    assert.equal(exp.ok, true);
    assert.equal(exp.data.invoicesCsv.charCodeAt(0), 0xFEFF);
    assert.equal(exp.data.paymentsCsv.charCodeAt(0), 0xFEFF);
    assert.ok(exp.data.invoicesCsv.includes('\r\n'));

    const fut = await postAction('owner.exportMonth', { token: ownerToken, month: '2099-12' });
    assert.equal(fut.ok, false);
    assert.equal(fut.error.code, 'BAD_REQUEST');
  });

  // 12. Cleanup ZZTEST customer & vehicle via stop/deactivate
  await runTest('12. Cleanup ZZTEST records (stop/deactivate only)', async () => {
    if (testVehId) {
      await postAction('owner.deactivateVehicle', { token: ownerToken, vehicleId: testVehId });
    }
    if (testCustId) {
      const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      const stop = await postAction('owner.stopCustomer', { token: ownerToken, customerId: testCustId, endDate: today });
      assert.equal(stop.ok, true, stop.error && stop.error.message);
    }
  });

  const failed = results.filter((r) => r.status === 'FAIL');
  for (const r of results) {
    console.log(`${r.status}: ${r.name}${r.detail ? ' -> ' + r.detail : ''}`);
  }
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
