/**
 * File: tests/unit/managecore.test.js
 * Purpose: Unit tests for worker-api/core/ManageCore.js (run with node --test)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Pure unit tests only; never read real clock (pass "today"/"now").
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

function loadManageCore() {
  const code = fs.readFileSync(path.resolve(__dirname, '../../worker-api/core/ManageCore.js'), 'utf8');
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'ManageCore.js' });
  return sandbox;
}

const M = loadManageCore();

function testHmacBytes(secret, msg) {
  return Array.from(crypto.createHmac('sha256', String(secret)).update(String(msg)).digest());
}

test('normalisePhone handles +91, leading 0, 12-digit 91, blank, and rejects invalid', () => {
  assert.equal(M.normalisePhone('+91 98480 12345', '91'), '9848012345');
  assert.equal(M.normalisePhone('098480-12345', '91'), '9848012345');
  assert.equal(M.normalisePhone('919848012345', '91'), '9848012345');
  assert.equal(M.normalisePhone('', '91'), '');
  assert.throws(() => M.normalisePhone('984801234', '91'));
  assert.throws(() => M.normalisePhone('98480abcde', '91'));
});

test('normalisePlate and validateVehicleInput enforce format and uniqueness across all vehicles', () => {
  assert.equal(M.normalisePlate(' ts 09 ea 4521 '), 'TS09EA4521');
  assert.throws(() => M.normalisePlate('TS09'));
  assert.throws(() => M.normalisePlate('TS09EA45211234'));

  const existing = [{ vehicle_id: 'V001', customer_id: 'CW001', number_plate: 'TS09EA4521', active: 'N' }];
  const custs = [{ customer_id: 'CW001', name: 'Ravi Kumar' }];
  assert.throws(
    () => M.validateVehicleInput({ type: 'car', number_plate: 'ts09ea4521' }, existing, custs),
    /Ravi Kumar/
  );
});

test('nextId handles gaps, >999 rollover, and custom prefixes', () => {
  assert.equal(M.nextId('CW', ['CW001', 'CW003'], 3), 'CW004');
  assert.equal(M.nextId('CW', ['CW999'], 3), 'CW1000');
  assert.equal(M.nextId('ACME', [], 3), 'ACME001');
  assert.equal(M.nextId('V', ['V009'], 3), 'V010');
});

test('validateCustomerInput enforces custom_price, dates, active=N end_date, and start_date edit rule', () => {
  assert.throws(() => M.validateCustomerInput({ name: 'Ravi', plan_code: 'CAR', start_date: '2026-11-01', custom_price: 0 }, [{ plan_code: 'CAR', active: 'Y' }]));
  assert.throws(() => M.validateCustomerInput({ name: 'Ravi', plan_code: 'CAR', start_date: '2026-11-01', custom_price: 100.123 }, [{ plan_code: 'CAR', active: 'Y' }]));
  assert.throws(() => M.validateCustomerInput({ name: 'Ravi', plan_code: 'CAR', start_date: '2026-11-10', end_date: '2026-11-05' }, [{ plan_code: 'CAR', active: 'Y' }]));
  assert.throws(() => M.validateCustomerInput({ name: 'Ravi', plan_code: 'CAR', start_date: '2026-11-01', active: 'N', end_date: '' }, [{ plan_code: 'CAR', active: 'Y' }]));

  assert.equal(M.canEditStartDate([]), true);
  assert.equal(M.canEditStartDate([{ invoice_ref: 'CW001-1126' }]), false);
});

test('deriveReportToken is deterministic 12-char base62 and differs per customer & version', () => {
  const hmac = (msg) => testHmacBytes('secret-xyz', msg);
  const t1 = M.deriveReportToken(hmac, 'CW001', 1);
  const t1Again = M.deriveReportToken(hmac, 'CW001', 1);
  const t2 = M.deriveReportToken(hmac, 'CW001', 2);
  const tOther = M.deriveReportToken(hmac, 'CW002', 1);

  assert.match(t1, /^[0-9A-Za-z]{12}$/);
  assert.equal(t1, t1Again);
  assert.notEqual(t1, t2);
  assert.notEqual(t1, tOther);
});

test('validateVpa and maskVpa validate format and mask short & long handles', () => {
  assert.equal(M.validateVpa('9390426483@ibl'), '9390426483@ibl');
  assert.throws(() => M.validateVpa('invalid-vpa'));
  assert.equal(M.maskVpa('9390426483@ibl'), '93***@ibl');
  assert.equal(M.maskVpa('ab@okicici'), 'ab***@okicici');
});

test('reminder template validation & buildReminderMessage always appends S-2 line last', () => {
  assert.throws(() => M.validateReminderTemplate('Hello {name}, {unknown_tag}'));
  const msg = M.buildReminderMessage({
    template: 'Hi {name}, due {amount} ref {ref} {link}',
    fields: { name: 'Ravi', amount: '₹400.14', ref: 'CW001-1126', link: 'https://cw.datastrivelabs.in/r/abc?o=test1', business: 'Test', month: '2026-11' },
    ownerName: 'Lokesh'
  });
  const lines = msg.split('\n');
  assert.equal(lines[lines.length - 1], 'Please check the name shown is Lokesh before paying.');
});

test('reminderDue evaluates thresholds, prior reminders, and missing phone', () => {
  const invDate = '2026-12-01';
  const openInvoices = [{ invoice_ref: 'CW001-1126', created_at: invDate + 'T06:00:00+05:30', balance: 400.14, days_overdue: 5 }];
  // Exactly on day 5 (days_overdue = 5, today = 2026-12-06) -> due
  assert.equal(M.reminderDue({ openInvoices, reminders: [], thresholds: [5, 10, 20], today: '2026-12-06', hasPhone: true }), true);
  // 1 day before threshold (days_overdue = 4) -> not due
  const inv4 = [{ invoice_ref: 'CW001-1126', created_at: invDate + 'T06:00:00+05:30', balance: 400.14, days_overdue: 4 }];
  assert.equal(M.reminderDue({ openInvoices: inv4, reminders: [], thresholds: [5, 10, 20], today: '2026-12-05', hasPhone: true }), false);
  // Reminder sent BEFORE threshold date (2026-12-04 < 2026-12-06) -> still due
  assert.equal(M.reminderDue({ openInvoices, reminders: [{ created_at: '2026-12-04T10:00:00+05:30' }], thresholds: [5, 10, 20], today: '2026-12-06', hasPhone: true }), true);
  // Reminder sent ON threshold date (2026-12-06) -> not due
  assert.equal(M.reminderDue({ openInvoices, reminders: [{ created_at: '2026-12-06T10:00:00+05:30' }], thresholds: [5, 10, 20], today: '2026-12-06', hasPhone: true }), false);
  // No phone -> never due
  assert.equal(M.reminderDue({ openInvoices, reminders: [], thresholds: [5, 10, 20], today: '2026-12-06', hasPhone: false }), false);
});

test('deriveFollowups handles note/followup_done ordering, blank date, and overdue flag', () => {
  const rows = [
    { followup_id: 'F1', customer_id: 'C1', kind: 'note', note: 'Call', next_followup_date: '2026-12-04', created_at: '2026-12-03T10:00:00+05:30' },
    { followup_id: 'F2', customer_id: 'C1', kind: 'followup_done', note: 'Done', next_followup_date: '', created_at: '2026-12-04T11:00:00+05:30' },
    { followup_id: 'F3', customer_id: 'C2', kind: 'followup_done', note: 'Old', next_followup_date: '', created_at: '2026-12-03T10:00:00+05:30' },
    { followup_id: 'F4', customer_id: 'C2', kind: 'note', note: 'Call again', next_followup_date: '2026-12-05', created_at: '2026-12-04T12:00:00+05:30' },
    { followup_id: 'F5', customer_id: 'C3', kind: 'note', note: 'No date', next_followup_date: '', created_at: '2026-12-04T12:00:00+05:30' }
  ];
  const active = M.deriveFollowups(rows, '2026-12-06');
  assert.equal(active.length, 1);
  assert.equal(active[0].customer_id, 'C2');
  assert.equal(active[0].overdue, true);
});

test('rangeWashCounts counts per worker per IST day and separates late washes', () => {
  const workers = [{ worker_id: 'W1', name: 'Ramesh' }];
  const washes = [
    { wash_id: '1', worker_id: 'W1', washed_at: '2026-12-04T18:29:00Z', source: 'app' }, // Dec 4 23:59 IST
    { wash_id: '2', worker_id: 'W1', washed_at: '2026-12-04T18:30:00Z', source: 'app' }, // Dec 5 00:00 IST
    { wash_id: '3', worker_id: 'W1', washed_at: '2026-12-04T23:59:00+05:30', source: 'late' } // Dec 4 late
  ];
  const res = M.rangeWashCounts(washes, workers, '2026-12-04', '2026-12-05');
  const dec4 = res.find((r) => r.day === '2026-12-04' && r.worker_id === 'W1');
  const dec5 = res.find((r) => r.day === '2026-12-05' && r.worker_id === 'W1');
  assert.equal(dec4.app_count, 1);
  assert.equal(dec4.late_count, 1);
  assert.equal(dec5.app_count, 1);
});

test('buildCsv outputs UTF-8 BOM, CRLF, proper quoting, 2-decimal numbers, Telugu, and formula-injection guard', () => {
  const csv = M.buildCsv(
    ['name', 'note', 'amount'],
    [
      { name: 'రవి కుమార్', note: '=cmd|"/C calc"', amount: 400.1 },
      { name: '+123', note: 'a, "b"\nc', amount: -50 },
      { name: '-1', note: '@evil', amount: 0 }
    ],
    new Set(['amount'])
  );
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.equal(csv.includes('\r\n'), true);
  assert.equal(csv.includes('రవి కుమార్'), true);
  assert.equal(csv.includes("'=cmd"), true);
  assert.equal(csv.includes("'+123"), true);
  assert.equal(csv.includes("'-1"), true);
  assert.equal(csv.includes("'@evil"), true);
  assert.equal(csv.includes('400.10'), true);
  assert.equal(csv.includes('-50.00'), true);
  assert.equal(csv.includes('"a, ""b""\nc"'), true);
});

test('validateSettingsPatch rejects inherited Object.prototype keys like toString', () => {
  assert.throws(() => M.validateSettingsPatch({ toString: 'x' }, false, '2026-12-01'), /BAD_REQUEST/);
  assert.throws(() => M.validateSettingsPatch({ valueOf: 'x' }, false, '2026-12-01'), /BAD_REQUEST/);
});

test('validateSettingsPatch validates logging_started_on (D-58)', () => {
  assert.equal(M.validateSettingsPatch({ logging_started_on: '2026-12-09' }, false, '2026-12-09').logging_started_on, '2026-12-09');
  assert.equal(M.validateSettingsPatch({ logging_started_on: '' }, false, '2026-12-09').logging_started_on, '');
  assert.throws(() => M.validateSettingsPatch({ logging_started_on: '2026-13-40' }, false, '2026-12-09'), /BAD_REQUEST/);
  assert.throws(() => M.validateSettingsPatch({ logging_started_on: '2026-02-30' }, false, '2026-12-09'), /BAD_REQUEST/);
  assert.throws(() => M.validateSettingsPatch({ logging_started_on: 'not-a-date' }, false, '2026-12-09'), /BAD_REQUEST/);
});
