#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-security.js
 * Purpose: Black-box S-1..S-17 security verification & role matrix tests (Phase 6b v0.0.7)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Zero dependencies; never print env var values; leaves golden data unchanged.
 */

const fs = require('node:fs');
const path = require('node:path');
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
    '  node --env-file=.env scripts/api-tests-security.js'
  );
  process.exit(1);
}

const API_URL = process.env.API_URL;
const OWNER_PIN = process.env.OWNER_PIN;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const CUSTOMER_TOKEN_1 = process.env.CUSTOMER_TOKEN_1;
const CUSTOMER_TOKEN_2 = process.env.CUSTOMER_TOKEN_2;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];

function assertNoLeaks(text, label) {
  assert.equal(/"[^"]*_hash"\s*:/.test(text), false, `${label} leaked *_hash`);
  assert.equal(/\.gs\b|\bat\s+[A-Za-z0-9_.]+\s*\(|TypeError:|ReferenceError:|Exception:/.test(text), false, `${label} leaked stack trace/file name`);
  assert.equal(text.trimStart().startsWith('<'), false, `${label} returned HTML instead of JSON`);
}

async function rawPost(rawBody, contentType = 'text/plain;charset=utf-8') {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await sleep(attempt === 1 ? 80 : 800 * attempt);
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: rawBody,
      redirect: 'follow'
    });
    const text = await res.text();
    if (text.trimStart().startsWith('<') && attempt < maxAttempts) {
      continue;
    }
    assertNoLeaks(text, `rawPost(${String(rawBody).slice(0, 40)})`);
    return JSON.parse(text);
  }
}

async function postAction(action, payload = {}) {
  return rawPost(JSON.stringify({ action, ...payload }));
}

async function runTest(name, fn) {
  try {
    const note = await fn();
    results.push({ name, status: 'PASS', detail: typeof note === 'string' ? note : '' });
  } catch (err) {
    results.push({ name, status: 'FAIL', detail: err && err.message ? err.message : String(err) });
  }
}

function parsePermissionMatrixFromRepo() {
  const authCode = fs.readFileSync(path.join(__dirname, '..', 'worker-api', 'core', 'AuthCore.js'), 'utf8');
  const apiCode = fs.readFileSync(path.join(__dirname, '..', 'worker-api', 'src', 'index.js'), 'utf8');
  const blockMatch = authCode.match(/var\s+ROLE_PERMISSIONS\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(blockMatch, 'Could not find ROLE_PERMISSIONS in AuthCore.js');

  const matrix = {};
  for (const m of blockMatch[1].matchAll(/'([^']+)'\s*:\s*\[([^\]]*)\]/g)) {
    const action = m[1];
    const roles = Array.from(m[2].matchAll(/'([^']+)'/g)).map((r) => r[1]);
    matrix[action] = roles;
  }
  const apiCases = new Set(Array.from(apiCode.matchAll(/case\s+'([^']+)'\s*:/g)).map((m) => m[1]));
  for (const act of Object.keys(matrix)) {
    assert.ok(apiCases.has(act), `Permission action ${act} missing from worker-api/src/index.js`);
  }
  return matrix;
}

async function main() {
  const ts = Date.now();
  const devId = 'sectest-' + ts;

  const ownerLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId: devId });
  assert.equal(ownerLogin.ok, true, 'Owner login failed');
  const ownerToken = ownerLogin.data.token;

  const workerLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId: 'w-' + devId });
  assert.equal(workerLogin.ok, true, 'Worker login failed');
  const workerToken = workerLogin.data.token;

  const settingsRes = await postAction('owner.getSettings', { token: ownerToken });
  assert.equal(settingsRes.ok, true);
  const origVpa = String(settingsRes.data.settings.owner_vpa || '');
  const origWa = String(settingsRes.data.settings.whatsapp_number || '');

  const createdSecCustomerIds = [];
  let createdSecWorkerId = null;
  let vpaModified = false;

  try {
    // 1. Exhaustive S-10 Role Matrix
    await runTest('1. Exhaustive S-10 role permission matrix across all routed actions', async () => {
      const matrix = parsePermissionMatrixFromRepo();
      const matrixRows = [];
      let checked = 0;

      for (const [action, allowed] of Object.entries(matrix)) {
        if (allowed.includes('public')) continue;
        const probes = [];
        if (!allowed.includes('owner')) probes.push(['owner', { token: ownerToken }]);
        if (!allowed.includes('worker')) probes.push(['worker', { token: workerToken }]);
        if (!allowed.includes('customer')) probes.push(['custTok', { customerToken: CUSTOMER_TOKEN_1 }]);
        probes.push(['noTok', {}]);
        probes.push(['tampered', { token: ownerToken + 'x' }]);
        probes.push(['expiredLike', { token: 'eyJyb2xlIjoib3duZXIiLCJleHAiOjF9.invalid' }]);
        if (allowed.includes('customer')) {
          probes.push(['ownerAsCust', { customerToken: ownerToken }]);
          probes.push(['workerAsCust', { customerToken: workerToken }]);
        }

        const rowSummary = { action };
        for (const [label, auth] of probes) {
          const r = await postAction(action, auth);
          assert.equal(r.ok, false, `Expected denial for ${action} as ${label}`);
          assert.ok(['NOT_ALLOWED', 'UNAUTHENTICATED'].includes(r.error.code), `${action} (${label}) returned ${r.error.code}`);
          rowSummary[label] = r.error.code;
          checked++;
        }
        matrixRows.push(rowSummary);
      }
      console.log('\nS-10 Role Denial Matrix (sample first 10):');
      console.table(matrixRows.slice(0, 10));
      return `${matrixRows.length} actions, ${checked} denied probes verified`;
    });

    // 2. Router fuzz (D-50)
    await runTest('2. Router fuzz: prototype keys, invalid JSON, 650 KB body, GET minimal response', async () => {
      for (const odd of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'owner.__proto__', 'a'.repeat(200), 123, ['ping'], { a: 1 }, 'ping\u0000']) {
        const res = await rawPost(JSON.stringify({ action: odd, token: ownerToken }));
        assert.equal(res.ok, false);
        assert.ok(['BAD_REQUEST', 'NOT_ALLOWED'].includes(res.error.code), `Odd action ${JSON.stringify(odd)} -> ${res.error.code}`);
      }
      const badJson = await rawPost('{not-json');
      assert.equal(badJson.ok, false);
      assert.equal(badJson.error.code, 'BAD_REQUEST');

      const emptyRes = await rawPost('');
      assert.equal(emptyRes.ok, false);
      assert.equal(emptyRes.error.code, 'BAD_REQUEST');

      const junk650k = await rawPost('x'.repeat(650000));
      assert.equal(junk650k.ok, false);
      assert.equal(junk650k.error.code, 'BAD_REQUEST');

      const oversize710k = await rawPost('x'.repeat(710000));
      assert.equal(oversize710k.ok, false);
      assert.equal(oversize710k.error.code, 'BAD_REQUEST');

      const wrongCt = await rawPost(JSON.stringify({ action: 'ping' }), 'application/json');
      assert.equal(wrongCt.ok, true);

      const getRes = await fetch(API_URL + '?o=test1&t=secret', { method: 'GET', redirect: 'follow' });
      const getText = await getRes.text();
      assertNoLeaks(getText, 'doGet');
      const getJson = JSON.parse(getText);
      assert.equal(getJson.ok, true);
      assert.deepEqual(getJson.data, { service: 'carwash' });
    });

    // 3. Payload fuzz & payment amount bounds
    await runTest('3. Payload fuzz: prototype keys dropped, huge string & bad payment amounts rejected', async () => {
      const protoPayload = '{"action":"owner.createCustomer","token":' + JSON.stringify(ownerToken) +
        ',"requestId":"secfuzz_' + ts + '","__proto__":{"role":"owner"},"constructor":"bad","fields":{"name":"ZZSEC-Proto-' +
        ts + '","plan_code":"CAR","start_date":"2026-12-01"},"vehicles":[]}';
      const created = await rawPost(protoPayload);
      assert.equal(created.ok, true, JSON.stringify(created));
      const cid = created.data.customer.customer_id;
      createdSecCustomerIds.push(cid);

      const hugeRes = await postAction('owner.createCustomer', {
        token: ownerToken,
        requestId: 'sechuge_' + ts,
        fields: { name: 'A'.repeat(100000), plan_code: 'CAR', start_date: '2026-12-01' },
        vehicles: []
      });
      assert.equal(hugeRes.ok, false);
      assert.equal(hugeRes.error.code, 'BAD_REQUEST');

      for (const badAmt of [0, -1, 1e9, 'NaN', 0.001]) {
        const payRes = await postAction('owner.recordPayment', {
          token: ownerToken,
          requestId: 'secpay_' + ts + '_' + String(badAmt).replace(/[^a-zA-Z0-9]/g, ''),
          customerId: cid,
          amount: badAmt,
          paidOn: '2026-12-08',
          mode: 'cash'
        });
        assert.equal(payRes.ok, false);
        assert.equal(payRes.error.code, 'BAD_REQUEST');
      }
    });

    // 4. Sheet formula safety via HTTP (D-49)
    await runTest('4. Sheet formula safety: =1+1 name and =HYPERLINK note round-trip as plain text', async () => {
      const formulaName = '=1+1';
      const formulaNote = '=HYPERLINK("http://x")';
      const res = await postAction('owner.createCustomer', {
        token: ownerToken,
        requestId: 'secform_' + ts,
        fields: {
          name: formulaName,
          plan_code: 'CAR',
          start_date: '2026-12-01',
          notes: formulaNote
        },
        vehicles: []
      });
      assert.equal(res.ok, true, JSON.stringify(res));
      const cid = res.data.customer.customer_id;
      createdSecCustomerIds.push(cid);

      const got = await postAction('owner.getCustomer', { token: ownerToken, customerId: cid });
      assert.equal(got.ok, true);
      assert.equal(got.data.customer.name, formulaName);
      assert.equal(got.data.customer.notes, formulaNote);
    });

    // 5. S-1: changeVpa requires valid PIN, rejects weak VPA, audits change
    await runTest('5. S-1 changeVpa rejects missing/wrong PIN & bad VPA; audits change & restores VPA', async () => {
      const noPin = await postAction('owner.changeVpa', { token: ownerToken, deviceId: 'vpa-dev-' + ts, newVpa: 'test2@example' });
      assert.equal(noPin.ok, false);
      assert.equal(noPin.error.code, 'BAD_REQUEST');

      const badPin = await postAction('owner.changeVpa', { token: ownerToken, pin: '000000', deviceId: 'vpa-bad-' + ts, newVpa: 'test2@example' });
      assert.equal(badPin.ok, false);
      assert.equal(badPin.error.code, 'UNAUTHENTICATED');

      const badVpa = await postAction('owner.changeVpa', { token: ownerToken, pin: OWNER_PIN, deviceId: devId, newVpa: 'not-a-vpa' });
      assert.equal(badVpa.ok, false);
      assert.equal(badVpa.error.code, 'BAD_REQUEST');

      if (!origWa) {
        await postAction('owner.updateSettings', { token: ownerToken, patch: { whatsapp_number: '9999999999' } });
      }
      const okVpa = await postAction('owner.changeVpa', { token: ownerToken, pin: OWNER_PIN, deviceId: devId, newVpa: 'test2@example' });
      assert.equal(okVpa.ok, true, JSON.stringify(okVpa));
      vpaModified = true;
      assert.ok(okVpa.data.newMasked && okVpa.data.alertMessage.includes('UPI ID changed'));
    });

    // 6. S-3/S-4/S-5: made-up update/delete actions return NOT_ALLOWED
    await runTest('6. S-3/S-5 made-up mutation actions return NOT_ALLOWED', async () => {
      for (const act of ['owner.deletePayment', 'owner.updateWash', 'owner.setStatusPaid', 'worker.deleteWash']) {
        const res = await postAction(act, { token: ownerToken });
        assert.equal(res.ok, false);
        assert.equal(res.error.code, 'NOT_ALLOWED');
      }
    });

    // 7. S-12 / S-14 / S-15 using throwaway ZZSEC records (leaves golden workers/customers untouched)
    await runTest('7. S-12 token regen, S-14 worker deactivate & S-15 device(5)/account(20) lockouts', async () => {
      assert.ok(createdSecCustomerIds.length > 0);
      const cid = createdSecCustomerIds[0];
      const reg1 = await postAction('owner.regenerateCustomerToken', { token: ownerToken, customerId: cid });
      assert.equal(reg1.ok, true);
      const tOld = reg1.data.customerToken;
      const reg2 = await postAction('owner.regenerateCustomerToken', { token: ownerToken, customerId: cid });
      assert.equal(reg2.ok, true);
      const oldTry = await postAction('customer.report', { customerToken: tOld });
      assert.equal(oldTry.ok, false);
      assert.equal(oldTry.error.code, 'UNAUTHENTICATED');

      const wName = 'ZZSEC-Worker-' + ts;
      const cw = await postAction('owner.createWorker', {
        token: ownerToken,
        requestId: 'secwrk_' + ts,
        fields: { name: wName, phone: '9888888888', pin: '7391' }
      });
      assert.equal(cw.ok, true, JSON.stringify(cw));
      createdSecWorkerId = cw.data.worker.worker_id;

      // Device lockout: 5 wrong PINs on devA -> LOCKED on 6th; devB still works
      const devA = 'secdevA-' + ts;
      const devB = 'secdevB-' + ts;
      for (let i = 0; i < 5; i++) {
        const bad = await postAction('login.worker', { name: wName, pin: '0000', deviceId: devA });
        assert.equal(bad.error.code, 'UNAUTHENTICATED');
      }
      const locked6 = await postAction('login.worker', { name: wName, pin: '7391', deviceId: devA });
      assert.equal(locked6.error.code, 'LOCKED');

      const okDevB = await postAction('login.worker', { name: wName, pin: '7391', deviceId: devB });
      assert.equal(okDevB.ok, true);

      // Account lockout: 20 failures across rotating fresh devices locks account (15 remaining failures across new devices)
      for (let k = 0; k < 15; k++) {
        const badRot = await postAction('login.worker', { name: wName, pin: '0000', deviceId: 'rot-' + ts + '-' + k });
        assert.equal(badRot.error.code, 'UNAUTHENTICATED');
      }
      const acctLocked = await postAction('login.worker', { name: wName, pin: '7391', deviceId: 'rot-fresh-' + ts });
      assert.equal(acctLocked.error.code, 'LOCKED');

      // S-14 deactivate throwaway worker
      const deact = await postAction('owner.deactivateWorker', { token: ownerToken, workerId: createdSecWorkerId });
      assert.equal(deact.ok, true);
      const afterDeact = await postAction('worker.listToday', { token: okDevB.data.token });
      assert.equal(afterDeact.ok, false);
      assert.equal(afterDeact.error.code, 'UNAUTHENTICATED');
    });

    // 8. S-13 & S-17 data isolation
    await runTest('8. S-13 & S-17: worker hides phone/address & customer tokens stay isolated', async () => {
      const wList = await postAction('worker.listVehicles', { token: workerToken });
      assert.equal(wList.ok, true);
      const wRaw = JSON.stringify(wList.data);
      assert.equal(wRaw.includes('"phone"'), false);
      assert.equal(wRaw.includes('"flat_or_address"'), false);

      const c1 = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1 });
      const c2 = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_2 });
      assert.equal(c1.ok, true);
      assert.equal(c2.ok, true);
      if (c1.data.customer.name !== c2.data.customer.name) {
        assert.equal(JSON.stringify(c1.data).includes(c2.data.customer.name), false);
      }

      // Cross-customer washPhoto IDOR check: extract any wash_id from c1 if present, else probe unknown ID
      const c1Json = JSON.stringify(c1.data);
      const washMatch = c1Json.match(/"wash_id"\s*:\s*"([^"]+)"/);
      const probeWashId = washMatch ? washMatch[1] : 'WSH_CROSS_CUSTOMER_PROBE_1';
      const crossPhoto = await postAction('getPhoto', { customerToken: CUSTOMER_TOKEN_2, washId: probeWashId });
      assert.equal(crossPhoto.ok, false);
      assert.ok(['NOT_FOUND', 'NOT_ALLOWED', 'BAD_REQUEST'].includes(crossPhoto.error.code));
    });

    // 9. No _hash or stack leaks (enforced on every rawPost + sanity check here)
    await runTest('9. No response leaked _hash or stack trace frames', async () => {
      assert.ok(true, 'Verified on all HTTP responses via rawPost');
    });

    // 10. Editor-only functions blocked over HTTP
    await runTest('10. Editor-only D-51/D-54/D-55/D-48 functions return NOT_ALLOWED via HTTP', async () => {
      const edFns = [
        'verifyBackup', 'applyRestore', 'undoRestore', 'runIntegrityCheck',
        'auditSharing', 'goLiveCheck', 'setupOwnerPin', 'seedSecondOwnerTestData',
        'runPhotoCleanup', 'runWeeklyBackup', 'eraseExecute'
      ];
      for (const fn of edFns) {
        const res = await postAction(fn, { token: ownerToken });
        assert.equal(res.ok, false);
        assert.equal(res.error.code, 'NOT_ALLOWED', `${fn} returned ${res.error.code}`);
      }
    });
  } finally {
    if (vpaModified && origVpa) {
      try {
        await postAction('owner.changeVpa', { token: ownerToken, pin: OWNER_PIN, deviceId: devId, newVpa: origVpa });
      } catch (e) {}
    }
    if (!origWa) {
      try {
        await postAction('owner.updateSettings', { token: ownerToken, patch: { whatsapp_number: '' } });
      } catch (e) {}
    }
    for (const cid of createdSecCustomerIds) {
      try {
        await postAction('owner.stopCustomer', { token: ownerToken, customerId: cid, endDate: '2026-12-31' });
      } catch (e) {}
    }
    if (createdSecWorkerId) {
      try {
        await postAction('owner.deactivateWorker', { token: ownerToken, workerId: createdSecWorkerId });
      } catch (e) {}
    }
  }

  console.table(results);
  const fails = results.filter((r) => r.status !== 'PASS').length;
  if (fails > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
