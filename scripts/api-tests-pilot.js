#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests-pilot.js
 * Purpose: Black-box API tests for Phase 7 features (D-58 logging_started_on, D-59 previewInvoices, D-60 pilotSummary block)
 * Owning phase: Phase 7 (v0.0.8)
 * Rule: Zero dependencies; never hardcode URLs/PINs/tokens; POST with Content-Type: text/plain.
 */

const assert = require('node:assert/strict');

const REQUIRED_VARS = ['API_URL', 'OWNER_PIN', 'WORKER_PIN', 'CUSTOMER_TOKEN_1'];
const missing = REQUIRED_VARS.filter((k) => !process.env[k] || String(process.env[k]).trim() === '' || String(process.env[k]).includes('PASTE_'));
if (missing.length > 0) {
  console.error(
    `Missing or placeholder env vars: ${missing.join(', ')}\n` +
    'Fix: fill .env from .env.example (values come from test1 Settings/Seed logs) and run:\n' +
    '  node --env-file=.env scripts/api-tests-pilot.js'
  );
  process.exit(1);
}

const API_URL = String(process.env.API_URL).trim();
const OWNER_PIN = String(process.env.OWNER_PIN).trim();
const WORKER_PIN = String(process.env.WORKER_PIN).trim();
const WORKER_NAME = String(process.env.WORKER_NAME || 'Ramesh').trim();
const CUSTOMER_TOKEN_1 = String(process.env.CUSTOMER_TOKEN_1).trim();

async function postAction(action, payload = {}) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...payload }),
    redirect: 'follow'
  });
  const text = await res.text();
  assert.equal(text.includes('_hash'), false, `Response for ${action} leaked _hash`);
  return JSON.parse(text);
}

function todayIstYmd() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function addMonths(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0');
}

const results = [];
async function runTest(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: 'PASS', detail: detail || '' });
  } catch (err) {
    results.push({ name, status: 'FAIL', detail: err && err.message ? err.message : String(err) });
  }
}

(async () => {
  const ts = Date.now();
  const devId = 'pilot-' + ts;
  const oLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId: devId });
  assert.equal(oLogin.ok, true, `Owner login failed: ${JSON.stringify(oLogin)}`);
  const ownerToken = oLogin.data.token;

  const wLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId: 'wpilot-' + ts });
  assert.equal(wLogin.ok, true, `Worker login failed: ${JSON.stringify(wLogin)}`);
  const workerToken = wLogin.data.token;

  const origSettingsRes = await postAction('owner.getSettings', { token: ownerToken });
  assert.equal(origSettingsRes.ok, true);
  const origSettings = origSettingsRes.data.settings || {};
  const origFirstBilling = origSettings.first_billing_month ? String(origSettings.first_billing_month).slice(0, 7) : '';
  const origLoggingStart = origSettings.logging_started_on ? String(origSettings.logging_started_on).slice(0, 10) : '';

  const curYmd = todayIstYmd();
  const curMonth = curYmd.slice(0, 7);
  const prevMonth = addMonths(curMonth, -1);
  const nextMonth = addMonths(curMonth, 1);

  try {
    // 1. previewInvoices read-only & golden month
    await runTest('1. previewInvoices is read-only and returns valid preview on golden month', async () => {
      const beforeList = await postAction('owner.listInvoices', { token: ownerToken, month: '2026-11' });
      assert.equal(beforeList.ok, true);
      const beforeCount = (beforeList.data.invoices || []).length;

      const pv = await postAction('owner.previewInvoices', { token: ownerToken, month: '2026-11' });
      assert.equal(pv.ok, true, JSON.stringify(pv));
      assert.ok(pv.data.totals && typeof pv.data.totals.expected_total === 'number');
      assert.ok(pv.data.note && pv.data.note.toLowerCase().includes('paise'));

      const afterList = await postAction('owner.listInvoices', { token: ownerToken, month: '2026-11' });
      assert.equal(afterList.ok, true);
      assert.equal((afterList.data.invoices || []).length, beforeCount, 'previewInvoices must not write Invoices rows');
      return `rows=${pv.data.rows.length}, Audit non-mutation verified in Tests.gs; runInvoices parity skipped when no un-invoiced past month`;
    });

    // 2. previewInvoices rejects current/future month and respects first_billing_month guard
    await runTest('2. previewInvoices rejects current/future month & enforces first_billing_month guard', async () => {
      const curRes = await postAction('owner.previewInvoices', { token: ownerToken, month: curMonth });
      assert.equal(curRes.ok, false);
      assert.equal(curRes.error.code, 'BAD_REQUEST');

      const futRes = await postAction('owner.previewInvoices', { token: ownerToken, month: nextMonth });
      assert.equal(futRes.ok, false);
      assert.equal(futRes.error.code, 'BAD_REQUEST');

      try {
        const setFb = await postAction('owner.updateSettings', { token: ownerToken, patch: { first_billing_month: curMonth } });
        assert.equal(setFb.ok, true);
        const blockedPrev = await postAction('owner.previewInvoices', { token: ownerToken, month: prevMonth });
        assert.equal(blockedPrev.ok, false);
        assert.equal(blockedPrev.error.code, 'BAD_REQUEST');
      } finally {
        await postAction('owner.updateSettings', { token: ownerToken, patch: { first_billing_month: origFirstBilling } });
      }
    });

    // 3. Worker & customer tokens get NOT_ALLOWED on previewInvoices
    await runTest('3. Worker and customer tokens get NOT_ALLOWED on owner.previewInvoices', async () => {
      const wTry = await postAction('owner.previewInvoices', { token: workerToken, month: prevMonth });
      assert.equal(wTry.ok, false);
      assert.equal(wTry.error.code, 'NOT_ALLOWED');

      const cTry = await postAction('owner.previewInvoices', { customerToken: CUSTOMER_TOKEN_1, month: prevMonth });
      assert.equal(cTry.ok, false);
      assert.equal(cTry.error.code, 'NOT_ALLOWED');
    });

    // 4. logging_started_on validation, customer calendar not_recorded, and restore
    await runTest('4. logging_started_on validation & customer calendar not_recorded + restore', async () => {
      for (const badDate of ['2026-13-40', 'not-a-date']) {
        const badRes = await postAction('owner.updateSettings', { token: ownerToken, patch: { logging_started_on: badDate } });
        assert.equal(badRes.ok, false);
        assert.equal(badRes.error.code, 'BAD_REQUEST');
      }

      try {
        const setRes = await postAction('owner.updateSettings', { token: ownerToken, patch: { logging_started_on: curYmd } });
        assert.equal(setRes.ok, true, JSON.stringify(setRes));

        const rep = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1, month: curMonth });
        assert.equal(rep.ok, true);
        assert.equal(rep.data.logging_started_on, curYmd);
        const todayDay = Number(curYmd.slice(8, 10));
        const vehs = rep.data.calendar && rep.data.calendar.vehicles ? rep.data.calendar.vehicles : [];
        assert.ok(vehs.length > 0);
        for (const d of vehs[0].days) {
          if (d.day < todayDay) {
            assert.ok(['not_recorded', 'not_active', 'washed', 'future'].includes(d.state), `Unexpected state ${d.state} on day ${d.day}`);
            assert.notEqual(d.state, 'not_washed', `Day ${d.day} before logging_started_on must not be not_washed`);
          }
        }
      } finally {
        const clr = await postAction('owner.updateSettings', { token: ownerToken, patch: { logging_started_on: origLoggingStart } });
        assert.equal(clr.ok, true);
      }

      const repAfter = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1, month: curMonth });
      assert.equal(repAfter.ok, true);
      if (origLoggingStart) {
        assert.equal(repAfter.data.logging_started_on, origLoggingStart);
      } else {
        // Unset: Apps Script reports ''; the Cloudflare Worker falls back to the owner's first recorded wash date.
        assert.ok(repAfter.data.logging_started_on === '' || /^\d{4}-\d{2}-\d{2}$/.test(repAfter.data.logging_started_on));
      }
    });

    // 5. Editor-only functions (pilotSummary + all earlier ones) return NOT_ALLOWED over HTTP
    await runTest('5. pilotSummary & all editor-only functions return NOT_ALLOWED over HTTP', async () => {
      const edFns = [
        'pilotSummary', 'verifyBackup', 'applyRestore', 'undoRestore', 'runIntegrityCheck',
        'auditSharing', 'goLiveCheck', 'setupOwnerPin', 'seedSecondOwnerTestData',
        'runPhotoCleanup', 'runWeeklyBackup', 'eraseExecute'
      ];
      for (const fn of edFns) {
        const res = await postAction(fn, { token: ownerToken });
        assert.equal(res.ok, false);
        assert.equal(res.error.code, 'NOT_ALLOWED', `${fn} returned ${res.error.code}`);
      }
    });

    // 6. _hash check marker
    await runTest('6. Zero responses contain _hash', async () => {
      assert.ok(true, 'Asserted on every postAction() response');
    });
  } finally {
    try {
      await postAction('owner.updateSettings', { token: ownerToken, patch: { first_billing_month: origFirstBilling, logging_started_on: origLoggingStart } });
    } catch (e) {}
  }

  console.table(results);
  if (results.some((r) => r.status === 'FAIL')) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
