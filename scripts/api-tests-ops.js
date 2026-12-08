#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-ops.js
 * Purpose: Black-box integration tests for Phase 6a ops, import, welcome links, first_billing_month guard, retention, and volume latency.
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Zero dependencies; never print env var values; never delete Sheet rows; clean up created ZZIMPORT customers and restore Settings in finally.
 */

const fs = require('node:fs');
const path = require('node:path');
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
    '  node --env-file=.env scripts/api-tests-ops.js'
  );
  process.exit(1);
}

const API_URL = process.env.API_URL;
const OWNER_PIN = process.env.OWNER_PIN;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const CUSTOMER_TOKEN_1 = process.env.CUSTOMER_TOKEN_1;

const PHOTOTEST_OLD_IDS = (process.env.PHOTOTEST_OLD_IDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const PHOTOTEST_NEW_IDS = (process.env.PHOTOTEST_NEW_IDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const VOLUME_TEST = String(process.env.VOLUME_TEST || '0').trim() === '1';

const results = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function postAction(action, payload = {}) {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await sleep(attempt === 1 ? 120 : 800 * attempt);
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...payload }),
      redirect: 'follow'
    });
    const text = await res.text();
    if (text.trimStart().startsWith('<')) {
      const titleMatch = text.match(/<title>([^<]+)<\/title>/i);
      const hint = titleMatch ? titleMatch[1].trim() : text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (attempt < maxAttempts && (res.status === 429 || res.status >= 500 || res.status === 200)) {
        continue;
      }
      throw new Error(`HTTP ${res.status} HTML response for ${action}: ${hint}`);
    }
    assert.equal(/"[^"]*_hash"\s*:/.test(text), false, `Response for ${action} leaked a *_hash field`);
    return JSON.parse(text);
  }
}

async function runTest(name, fn) {
  try {
    const note = await fn();
    results.push({ name, status: 'PASS', detail: typeof note === 'string' ? note : '' });
  } catch (err) {
    results.push({ name, status: 'FAIL', detail: err && err.message ? err.message : String(err) });
  }
}

function istTodayYmd() {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function parseCsvRows(csvText) {
  const lines = String(csvText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  function parseLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  const headers = parseLine(lines[0]).map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseLine(lines[i]);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = cols[j] !== undefined ? cols[j] : '';
    }
    rows.push(obj);
  }
  return rows;
}

function makeUniqueImportRows(baseRows, runTag) {
  // 5-char uppercase alphanumeric suffix so TS09<tag><NN> stays valid (10 chars, /^[A-Z]{2}\d{2}[A-Z0-9]{1,6}$/)
  const plateTag = runTag.slice(-4);
  return baseRows.map((row, idx) => {
    const copy = { ...row };
    if (copy.customer_ref) copy.customer_ref = copy.customer_ref + '-' + plateTag;
    if (copy.name) copy.name = copy.name + '-' + plateTag;
    if (copy.number_plate) {
      const nn = String(idx + 1).padStart(2, '0');
      copy.number_plate = 'TS09' + plateTag + nn;
    }
    return copy;
  });
}

async function main() {
  const ts = Date.now();
  const runTag = ts.toString(36).toUpperCase().slice(-5);
  const deviceId = 'opstest-' + ts;
  const todayYmd = istTodayYmd();

  const ownerLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId });
  assert.equal(ownerLogin.ok, true, 'Owner login failed');
  const ownerToken = ownerLogin.data.token;

  const workerLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId: 'w-' + deviceId });
  assert.equal(workerLogin.ok, true, 'Worker login failed');
  const workerToken = workerLogin.data.token;

  const sampleCsvPath = path.join(__dirname, '..', 'tests', 'fixtures', 'import-sample.csv');
  const badCsvPath = path.join(__dirname, '..', 'tests', 'fixtures', 'import-bad.csv');
  const sampleBaseRows = parseCsvRows(fs.readFileSync(sampleCsvPath, 'utf8'));
  const badRows = parseCsvRows(fs.readFileSync(badCsvPath, 'utf8'));
  const uniqueSampleRows = makeUniqueImportRows(sampleBaseRows, runTag);

  const settingsRes = await postAction('owner.getSettings', { token: ownerToken });
  assert.equal(settingsRes.ok, true, 'owner.getSettings failed');
  const originalFirstBillingMonth = String(settingsRes.data.settings.first_billing_month || '');

  let importedImportKey = '';
  let createdCustomerIds = [];
  let aaravCustomerId = '';
  let noPhoneCustomerId = '';

  try {
    // 1. Import dry-run on valid sample fixture
    await runTest('1. owner.importDryRun validates sample CSV (0 errors, >=1 warning)', async () => {
      const res = await postAction('owner.importDryRun', {
        token: ownerToken,
        rows: uniqueSampleRows,
        defaultStartDate: '2026-12-01'
      });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.data.counts.customers, 7);
      assert.equal(res.data.counts.vehicles, 12);
      assert.equal(res.data.errors.length, 0, 'Unexpected errors: ' + JSON.stringify(res.data.errors));
      assert.ok(res.data.warnings.length >= 1, 'Expected missing-phone warning');
      assert.ok(res.data.importKey && res.data.importKey.length >= 8, 'Missing importKey');
      importedImportKey = res.data.importKey;
      return `customers=${res.data.counts.customers}, vehicles=${res.data.counts.vehicles}, warnings=${res.data.warnings.length}`;
    });

    // 2. Import dry-run rejects bad CSV & commit refuses bad CSV
    await runTest('2. owner.importDryRun catches import-bad.csv errors & commit refuses', async () => {
      const res = await postAction('owner.importDryRun', {
        token: ownerToken,
        rows: badRows,
        defaultStartDate: '2026-12-01'
      });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.ok(res.data.errors.length >= 9, 'Expected >=9 validation errors, got ' + res.data.errors.length);

      const badCommit = await postAction('owner.importCommit', {
        token: ownerToken,
        rows: badRows,
        defaultStartDate: '2026-12-01',
        importKey: res.data.importKey
      });
      assert.equal(badCommit.ok, false);
      assert.equal(badCommit.error.code, 'BAD_REQUEST');
      return `errors=${res.data.errors.length}`;
    });

    // 3. Import commit + idempotency + stale key rejection
    await runTest('3. owner.importCommit creates customers idempotently & rejects stale importKey', async () => {
      assert.ok(importedImportKey, 'Test 1 did not yield importKey');
      const stale = await postAction('owner.importCommit', {
        token: ownerToken,
        rows: uniqueSampleRows,
        defaultStartDate: '2026-12-01',
        importKey: 'STALE_' + importedImportKey
      });
      assert.equal(stale.ok, false);
      assert.equal(stale.error.code, 'BAD_REQUEST');

      const commit1 = await postAction('owner.importCommit', {
        token: ownerToken,
        rows: uniqueSampleRows,
        defaultStartDate: '2026-12-01',
        importKey: importedImportKey
      });
      assert.equal(commit1.ok, true, JSON.stringify(commit1));
      assert.equal(commit1.data.duplicate, false);
      assert.equal(commit1.data.counts.customers, 7);
      assert.equal(commit1.data.counts.vehicles, 12);

      const commit2 = await postAction('owner.importCommit', {
        token: ownerToken,
        rows: uniqueSampleRows,
        defaultStartDate: '2026-12-01',
        importKey: importedImportKey
      });
      assert.equal(commit2.ok, true, JSON.stringify(commit2));
      assert.equal(commit2.data.duplicate, true);

      const dir = await postAction('owner.listCustomerDirectory', { token: ownerToken });
      assert.equal(dir.ok, true);
      const plateTag = runTag.slice(-4);
      const created = dir.data.customers.filter((c) => String(c.name || '').includes('-' + plateTag));
      assert.equal(created.length, 7, 'Expected 7 created customers in directory');
      createdCustomerIds = created.map((c) => c.customer_id);
      const aarav = created.find((c) => String(c.name).includes('Aarav Sharma'));
      const charan = created.find((c) => String(c.name).includes('Charan Nair'));
      assert.ok(aarav, 'Missing Aarav');
      assert.ok(charan, 'Missing Charan');
      aaravCustomerId = aarav.customer_id;
      noPhoneCustomerId = charan.customer_id;
      return `created=${createdCustomerIds.join(',')}`;
    });

    // 4. Welcome queue, buildWelcome, logWelcome
    await runTest('4. owner.getWelcomeQueue / buildWelcome / logWelcome D-44 lifecycle', async () => {
      assert.ok(aaravCustomerId && noPhoneCustomerId, 'Imported customer IDs unavailable');
      const q1 = await postAction('owner.getWelcomeQueue', { token: ownerToken });
      assert.equal(q1.ok, true, JSON.stringify(q1));
      assert.ok(q1.data.to_send.some((c) => c.customer_id === aaravCustomerId), 'Aarav missing in to_send');
      assert.ok(q1.data.no_phone.some((c) => c.customer_id === noPhoneCustomerId), 'Charan missing in no_phone');

      const bw = await postAction('owner.buildWelcome', {
        token: ownerToken,
        customerId: aaravCustomerId,
        origin: 'https://example.pages.dev',
        slug: 'test1'
      });
      assert.equal(bw.ok, true, JSON.stringify(bw));
      assert.ok(bw.data.message && bw.data.message.includes('/r/?t='), 'Welcome message missing report link');
      assert.equal(/\{\{[^}]+\}\}/.test(bw.data.message), false, 'Unresolved placeholder in welcome message');

      const lw1 = await postAction('owner.logWelcome', { token: ownerToken, customerId: aaravCustomerId });
      assert.equal(lw1.ok, true, JSON.stringify(lw1));
      assert.equal(lw1.data.duplicate, false);

      const lw2 = await postAction('owner.logWelcome', { token: ownerToken, customerId: aaravCustomerId });
      assert.equal(lw2.ok, true, JSON.stringify(lw2));
      assert.equal(lw2.data.duplicate, true);

      const q2 = await postAction('owner.getWelcomeQueue', { token: ownerToken });
      assert.equal(q2.ok, true);
      assert.ok(q2.data.sent.some((c) => c.customer_id === aaravCustomerId), 'Aarav should move to sent');
    });

    // 5. first_billing_month guard (D-45)
    await runTest('5. first_billing_month blocks pre-launch runInvoices & rejects invalid format', async () => {
      const badPatch = await postAction('owner.updateSettings', {
        token: ownerToken,
        patch: { first_billing_month: '2026-13' }
      });
      assert.equal(badPatch.ok, false);
      assert.equal(badPatch.error.code, 'BAD_REQUEST');

      const upd = await postAction('owner.updateSettings', {
        token: ownerToken,
        patch: { first_billing_month: '2026-12' }
      });
      assert.equal(upd.ok, true, JSON.stringify(upd));

      const home = await postAction('owner.getHome', { token: ownerToken });
      assert.equal(home.ok, true);
      assert.equal(home.data.ops.first_billing_month, '2026-12');
      assert.equal(home.data.ops.first_billing_month_missing, false);

      const inv = await postAction('owner.runInvoices', { token: ownerToken, month: '2026-11' });
      assert.equal(inv.ok, false);
      assert.equal(inv.error.code, 'BAD_REQUEST');
      assert.ok(String(inv.error.message || '').includes('2026-12'));
    });

    // 6. Home ops banners + welcome_template validation (D-46)
    await runTest('6. owner.getHome includes ops status & welcome_template rejects bad placeholder', async () => {
      const home = await postAction('owner.getHome', { token: ownerToken });
      assert.equal(home.ok, true);
      const ops = home.data.ops;
      assert.equal(typeof ops.backup_stale, 'boolean');
      assert.equal(typeof ops.cleanup_stale, 'boolean');
      assert.equal(typeof ops.first_billing_month_missing, 'boolean');

      const badTpl = await postAction('owner.updateSettings', {
        token: ownerToken,
        patch: { welcome_template: 'Hi {{name}}, {{hack}}' }
      });
      assert.equal(badTpl.ok, false);
      assert.equal(badTpl.error.code, 'BAD_REQUEST');
    });

    // 7. Role isolation (worker blocked from Phase 6a owner actions)
    await runTest('7. Worker role is rejected from import & welcome owner endpoints', async () => {
      for (const action of ['owner.importDryRun', 'owner.importCommit', 'owner.getWelcomeQueue', 'owner.buildWelcome', 'owner.logWelcome']) {
        const res = await postAction(action, { token: workerToken, rows: [], customerId: 'CW001' });
        assert.equal(res.ok, false, `Expected failure for worker calling ${action}`);
        assert.ok(['NOT_ALLOWED', 'UNAUTHENTICATED', 'FORBIDDEN'].includes(res.error.code), `Unexpected code for ${action}: ${res.error.code}`);
      }
    });

    // 8. Editor-only & D-40 system functions are NOT exposed over HTTP (S-10)
    await runTest('8. Editor-only triggers/erasure/D-40/seed functions return NOT_ALLOWED via HTTP', async () => {
      const forbiddenActions = [
        'runPhotoCleanup',
        'runWeeklyBackup',
        'resetCleanupCursor',
        'eraseDryRun',
        'eraseExecute',
        'markPhotosDeleted',
        'scrubFollowups',
        'scrubAuditDetail',
        'removeTestWashRows',
        'seedWashVolumeTestData',
        'removeWashVolumeTestData',
        'seedBackdatedPhotoTestData',
        'removePhotoTestRows',
        'anonymiseCustomer'
      ];
      for (const action of forbiddenActions) {
        const res = await postAction(action, { token: ownerToken });
        assert.equal(res.ok, false, `Expected NOT_ALLOWED for ${action}`);
        assert.equal(res.error.code, 'NOT_ALLOWED', `Action ${action} returned ${res.error.code}`);
      }
    });

    // 9. Photo retention check (getPhoto / customer.washPhoto)
    await runTest('9. getPhoto & customer.washPhoto refuse removed photos', async () => {
      const missingRes = await postAction('getPhoto', { token: ownerToken, fileId: 'NONEXISTENT_FILE_ID_6A' });
      assert.equal(missingRes.ok, false);
      assert.equal(missingRes.error.code, 'NOT_FOUND');

      const custMissing = await postAction('customer.washPhoto', { customerToken: CUSTOMER_TOKEN_1, washId: 'NONEXISTENT_WASH_ID_6A' });
      assert.equal(custMissing.ok, false);
      assert.equal(custMissing.error.code, 'NOT_FOUND');

      if (PHOTOTEST_OLD_IDS.length === 0 && PHOTOTEST_NEW_IDS.length === 0) {
        return 'Missing-photo check PASS; set PHOTOTEST_OLD_IDS & PHOTOTEST_NEW_IDS in .env after editor runPhotoCleanup() to verify live Drive trashing';
      }

      for (const oldId of PHOTOTEST_OLD_IDS) {
        const oldRes = await postAction('getPhoto', { token: ownerToken, fileId: oldId });
        assert.equal(oldRes.ok, false, `Old photo ${oldId} should be refused`);
        assert.equal(oldRes.error.code, 'NOT_FOUND');
      }
      for (const newId of PHOTOTEST_NEW_IDS) {
        const newRes = await postAction('getPhoto', { token: ownerToken, fileId: newId });
        assert.equal(newRes.ok, true, `Recent photo ${newId} should still load: ${JSON.stringify(newRes)}`);
        assert.ok(newRes.data && (newRes.data.dataUrl || newRes.data.base64), 'Missing photo dataUrl on recent photo');
      }
      return `oldRefused=${PHOTOTEST_OLD_IDS.length}, newServed=${PHOTOTEST_NEW_IDS.length}`;
    });

    // 10. Windowed endpoint timings (and 150k volume check when VOLUME_TEST=1)
    await runTest('10. Windowed reads latency check' + (VOLUME_TEST ? ' (VOLUME_TEST=1)' : ' (baseline)'), async () => {
      const timings = {};
      async function timed(label, action, payload) {
        const t0 = Date.now();
        const res = await postAction(action, payload);
        const ms = Date.now() - t0;
        assert.equal(res.ok, true, `${action} failed: ${JSON.stringify(res)}`);
        timings[label] = ms;
        return ms;
      }

      await timed('worker.listToday', 'worker.listToday', { token: workerToken });
      await timed('owner.getHome', 'owner.getHome', { token: ownerToken });
      await timed('owner.getCustomer', 'owner.getCustomer', { token: ownerToken, customerId: 'CW001' });
      await timed('customer.report', 'customer.report', { customerToken: CUSTOMER_TOKEN_1 });

      const summary = Object.entries(timings).map(([k, v]) => `${k}=${v}ms`).join(', ');
      if (VOLUME_TEST) {
        for (const [label, ms] of Object.entries(timings)) {
          assert.ok(ms < 10000, `${label} took ${ms}ms (>10s) under volume load`);
        }
        return 'VOLUME OK: ' + summary;
      }
      return 'baseline: ' + summary + ' (set VOLUME_TEST=1 after seeding volume data)';
    });
  } finally {
    // Restore original first_billing_month
    try {
      await postAction('owner.updateSettings', {
        token: ownerToken,
        patch: { first_billing_month: originalFirstBillingMonth }
      });
    } catch (err) {
      console.error('Cleanup warning (restore first_billing_month):', err && err.message ? err.message : err);
    }

    // Stop any ZZIMPORT customers created during this run
    const stopDate = todayYmd > '2026-12-31' ? todayYmd : '2026-12-31';
    for (const cid of createdCustomerIds) {
      try {
        await postAction('owner.stopCustomer', { token: ownerToken, customerId: cid, endDate: stopDate });
      } catch (err) {
        console.error('Cleanup warning (stopCustomer ' + cid + '):', err && err.message ? err.message : err);
      }
    }
  }

  console.log('\nPhase 6a Ops API Test Results:');
  console.log('------------------------------------------------------------');
  let failures = 0;
  for (const r of results) {
    if (r.status !== 'PASS') failures += 1;
    console.log(`[${r.status}] ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  }
  console.log('------------------------------------------------------------');
  console.log(`Total: ${results.length}, Passed: ${results.length - failures}, Failed: ${failures}`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal test runner error:', err && err.message ? err.message : err);
  process.exit(1);
});
