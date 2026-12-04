#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-worker.js
 * Purpose: Black-box integration tests for Phase 3 worker wash-logging & concurrency
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Zero dependencies; never print env var values; run after resetWashTestData().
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
    '  node --env-file=.env scripts/api-tests-worker.js'
  );
  process.exit(1);
}

const API_URL = process.env.API_URL;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const OWNER_PIN = process.env.OWNER_PIN;
const CUSTOMER_TOKEN_1 = process.env.CUSTOMER_TOKEN_1;

// Minimal valid 1x1 JPEG base64 fixture (~160 bytes)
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

async function main() {
  const deviceId = 'workertest-' + Date.now();
  const runTs = String(Date.now());

  const wLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId });
  assert.equal(wLogin.ok, true, 'Worker login failed');
  const workerToken = wLogin.data.token;

  const oLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId });
  assert.equal(oLogin.ok, true, 'Owner login failed');
  const ownerToken = oLogin.data.token;

  let initialCount = 0;

  // 1. listToday shape & S-13 privacy
  await runTest('1. worker.listToday hides phone, address, full plate, and *_hash (S-13)', async () => {
    const r = await postAction('worker.listToday', { token: workerToken });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.data.vehicles.length > 0);
    initialCount = r.data.my_count;
    const raw = JSON.stringify(r);
    assert.equal(raw.includes('9000000001'), false);
    assert.equal(raw.includes('Sunrise Apts'), false);
    assert.equal(raw.includes('TS09EA4521'), false);
    assert.equal('phone' in r.data.vehicles[0], false);
    assert.equal('number_plate' in r.data.vehicles[0], false);
  });

  // 2. logWash with new washId -> created, vehicle washed, my_count increments
  const wid1 = 'wash1_' + runTs + '_abcdefgh';
  await runTest('2. worker.logWash creates wash row and increments my_count', async () => {
    const r = await postAction('worker.logWash', {
      token: workerToken,
      washId: wid1,
      vehicleId: 'V001',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today'
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.data.duplicate, false);
    assert.equal(r.data.my_count, initialCount + 1);

    const list = await postAction('worker.listToday', { token: workerToken });
    const v1 = list.data.vehicles.find((v) => v.vehicle_id === 'V001');
    assert.equal(v1.washed, true);
  });

  // 3. Same washId again -> duplicate:true, no second row
  await runTest('3. Repeated washId returns duplicate:true without new row (D-13)', async () => {
    const r = await postAction('worker.logWash', {
      token: workerToken,
      washId: wid1,
      vehicleId: 'V001',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today'
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.data.duplicate, true);
    assert.equal(r.data.my_count, initialCount + 1);
  });

  // 4. Same vehicle, new washId, no confirmAgain -> ALREADY_WASHED; with confirmAgain -> logged
  await runTest('4. Same-day duplicate vehicle requires confirmAgain (D-16)', async () => {
    const r1 = await postAction('worker.logWash', {
      token: workerToken,
      washId: 'wash2_' + runTs + '_abcdefgh',
      vehicleId: 'V001',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today',
      confirmAgain: false
    });
    assert.equal(r1.ok, false);
    assert.equal(r1.error.code, 'ALREADY_WASHED');

    const r2 = await postAction('worker.logWash', {
      token: workerToken,
      washId: 'wash3_' + runTs + '_abcdefgh',
      vehicleId: 'V001',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today',
      confirmAgain: true
    });
    assert.equal(r2.ok, true, JSON.stringify(r2));
  });

  // 5. day: "yesterday" -> washed_at 23:59 IST, appears in listToday {day:"yesterday"}
  await runTest('5. Late wash sets yesterday 23:59 IST and shows in yesterday list (W-6, D-15)', async () => {
    const r = await postAction('worker.logWash', {
      token: workerToken,
      washId: 'wash4_' + runTs + '_abcdefgh',
      vehicleId: 'V002',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'yesterday'
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.data.washed_at.endsWith('T23:59:00+05:30'), 'washed_at=' + r.data.washed_at);

    const yList = await postAction('worker.listToday', { token: workerToken, day: 'yesterday' });
    const v2 = yList.data.vehicles.find((v) => v.vehicle_id === 'V002');
    assert.equal(v2.washed, true);
  });

  // 6. Photo > 300 KB rejected
  await runTest('6. Photo over 300 KB rejected with BAD_REQUEST (N-1)', async () => {
    const bigBytes = Buffer.alloc(310 * 1024, 0xff);
    const r = await postAction('worker.logWash', {
      token: workerToken,
      washId: 'wash5_' + runTs + '_abcdefgh',
      vehicleId: 'V003',
      photoBase64: bigBytes.toString('base64'),
      capturedAt: new Date().toISOString(),
      day: 'today'
    });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'BAD_REQUEST');
  });

  // 7. Inactive / unknown vehicle -> NOT_FOUND
  await runTest('7. Inactive or unknown vehicleId returns NOT_FOUND (D-16)', async () => {
    const r = await postAction('worker.logWash', {
      token: workerToken,
      washId: 'wash6_' + runTs + '_abcdefgh',
      vehicleId: 'V008',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today'
    });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'NOT_FOUND');
  });

  // 8. Deactivate W3 -> next logWash rejected (S-14)
  await runTest('8. Deactivated worker rejected on next logWash (S-14)', async () => {
    const w3Login = await postAction('login.worker', { name: 'Srinu', pin: '3333', deviceId });
    if (!w3Login.ok) {
      throw new Error('W3 login failed (ensure W3 active=Y in Workers tab before running)');
    }
    const deact = await postAction('owner.deactivateWorker', { token: ownerToken, workerId: 'W3' });
    assert.equal(deact.ok, true);

    const nextCall = await postAction('worker.logWash', {
      token: w3Login.data.token,
      washId: 'wash7_' + runTs + '_abcdefgh',
      vehicleId: 'V003',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today'
    });
    assert.equal(nextCall.ok, false);
    assert.equal(nextCall.error.code, 'UNAUTHENTICATED');
  });

  // 9. Customer token and no token calling worker.* -> NOT_ALLOWED / UNAUTHENTICATED
  await runTest('9. Customer token and no token blocked from worker.* endpoints', async () => {
    const noTok = await postAction('worker.listToday', {});
    assert.equal(noTok.ok, false);
    assert.equal(noTok.error.code, 'UNAUTHENTICATED');

    const custTok = await postAction('worker.listToday', { customerToken: CUSTOMER_TOKEN_1 });
    assert.equal(custTok.ok, false);
    assert.equal(custTok.error.code, 'NOT_ALLOWED');
  });

  // 10. Made-up actions updateWash, deleteWash, editWash -> NOT_ALLOWED
  await runTest('10. Invented wash mutation actions return NOT_ALLOWED (S-5)', async () => {
    for (const act of ['updateWash', 'deleteWash', 'editWash']) {
      const r = await postAction(act, { token: ownerToken });
      assert.equal(r.ok, false);
      assert.equal(r.error.code, 'NOT_ALLOWED');
    }
  });

  // 11. Concurrency: 5 parallel logWash for 5 different vehicles -> all 5 succeed (no lost writes)
  await runTest('11. Concurrency: 5 parallel logWash calls for 5 vehicles all succeed', async () => {
    const vids = ['V003', 'V004', 'V005', 'V006', 'V007'];
    const calls = vids.map((vid, idx) => postAction('worker.logWash', {
      token: workerToken,
      washId: 'conc5_' + runTs + '_' + idx + '_abcdef',
      vehicleId: vid,
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today'
    }));
    const resList = await Promise.all(calls);
    for (const r of resList) {
      assert.equal(r.ok, true, JSON.stringify(r));
    }
  });

  // 12. Concurrency: same washId 3 times in parallel -> exactly 1 non-duplicate
  await runTest('12. Concurrency: same washId 3 times in parallel creates only 1 row', async () => {
    const sameId = 'conc3_' + runTs + '_abcdefghij';
    const calls = [0, 1, 2].map(() => postAction('worker.logWash', {
      token: workerToken,
      washId: sameId,
      vehicleId: 'V003',
      photoBase64: TINY_JPEG_B64,
      capturedAt: new Date().toISOString(),
      day: 'today',
      confirmAgain: true
    }));
    const resList = await Promise.all(calls);
    const createdCount = resList.filter((r) => r.ok && r.data.duplicate === false).length;
    assert.equal(createdCount, 1, 'Expected exactly 1 created=false duplicate, got ' + JSON.stringify(resList));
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
