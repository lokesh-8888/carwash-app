/**
 * File: tests/bughunt/core-bugs.test.js
 * Purpose: Failing reproduction tests for confirmed pure-Core bugs found in bughunt.
 * Rule: Each test asserts CORRECT behaviour so it FAILS today and PASSES once fixed.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadStack(files) {
  const sandbox = {
    console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map,
    parseInt, parseFloat, isNaN, isFinite
  };
  vm.createContext(sandbox);
  for (const f of files) {
    const code = fs.readFileSync(path.resolve(__dirname, '../../worker-api/core', f), 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }
  return sandbox;
}

const R = loadStack(['BillingCore.js', 'DashboardCore.js', 'ReportCore.js']);
const M = loadStack(['ManageCore.js']);
const W = loadStack(['WashCore.js']);

test('BUG-001: findWindowStartRow must not drop newer December rows when a single older row sits at the bottom', () => {
  const washedAtCol = [
    '2026-11-10T10:00:00+05:30',
    '2026-11-01T10:00:00+05:30',
    '2026-12-05T10:00:00+05:30',
    '2026-12-06T10:00:00+05:30',
    '2026-11-15T10:00:00+05:30'
  ];
  const res = R.findWindowStartRow(washedAtCol, '2026-12-01T00:00:00+05:30', 0);
  assert.ok(res.startIndex <= 2, 'Expected startIndex <= 2 so Dec rows at index 2 and 3 are included, got ' + res.startIndex);
});

test('BUG-002: toPaise must reject scientific-notation numbers outside safe integer range', () => {
  assert.throws(() => R.toPaise(1e21), /Invalid amount/);
});

test('BUG-004: CAR_BIKE with custom_price must not bill full custom_price twice for 2 cars + 1 bike', () => {
  const res = R.generateInvoices({
    customers: [{
      customer_id: 'CW901',
      name: 'ZZBUG-Bundle',
      plan_code: 'CAR_BIKE',
      custom_price: '800',
      active: 'Y',
      start_date: '2026-11-01',
      end_date: ''
    }],
    vehicles: [
      { vehicle_id: 'V1', customer_id: 'CW901', number_plate: 'TS09ZZ1111', type: 'car', active: 'Y' },
      { vehicle_id: 'V2', customer_id: 'CW901', number_plate: 'TS09ZZ2222', type: 'car', active: 'Y' },
      { vehicle_id: 'V3', customer_id: 'CW901', number_plate: 'TS09ZZ3333', type: 'bike', active: 'Y' }
    ],
    plans: [
      { plan_code: 'CAR', label: 'Car', price: 400, active: 'Y' },
      { plan_code: 'BIKE', label: 'Bike', price: 150, active: 'Y' },
      { plan_code: 'CAR_BIKE', label: 'Car + Bike', price: 500, active: 'Y' }
    ],
    existingInvoices: [],
    settings: { invoice_prefix: 'CW', first_billing_month: '2026-11' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(res.newInvoices.length, 1);
  // Correct behaviour: either 800 total (D-7 total) or 800 + 400 = 1200, never 800 + 800 = 1600
  assert.ok(res.newInvoices[0].amount_due < 1600, 'Expected < 1600, got ' + res.newInvoices[0].amount_due);
});

test('BUG-005: DEFAULT_WELCOME_TEMPLATE must not put a trailing period directly after {link}', () => {
  assert.equal(/\{link\}\./.test(M.DEFAULT_WELCOME_TEMPLATE), false, 'Trailing period after {link} breaks WhatsApp auto-links');
});

test('BUG-007: prorated monthly amount must never exceed the full-month unit price', () => {
  const res = R.generateInvoices({
    customers: [{
      customer_id: 'CW902',
      name: 'ZZBUG-Prorate',
      plan_code: 'CAR',
      custom_price: '6',
      active: 'Y',
      start_date: '2026-11-02',
      end_date: ''
    }],
    vehicles: [{ vehicle_id: 'V4', customer_id: 'CW902', number_plate: 'TS09ZZ4444', type: 'car', active: 'Y' }],
    plans: [{ plan_code: 'CAR', label: 'Car', price: 400, active: 'Y' }],
    existingInvoices: [],
    settings: { invoice_prefix: 'CW', first_billing_month: '2026-11' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(res.newInvoices.length, 1);
  assert.ok(Math.floor(res.newInvoices[0].amount_due) <= 6, 'Prorated whole rupees exceeded full price 6: ' + res.newInvoices[0].amount_due);
});

test('BUG-008: reminderDue must convert UTC Z timestamps to IST date instead of slicing UTC', () => {
  // Invoice created 2026-10-31T10:00:00Z (2026-10-31 IST), threshold 5d -> 2026-11-05.
  // Reminder sent at 2026-11-05 01:30 IST = 2026-11-04T20:00:00.000Z.
  // Because reminderDue slices UTC (.slice(0, 10) -> 2026-11-04 < 2026-11-05), it falsely returns true!
  const due = M.reminderDue({
    hasPhone: true,
    openInvoices: [{ created_at: '2026-10-31T10:00:00.000Z', days_overdue: 5 }],
    reminders: [{ created_at: '2026-11-04T20:00:00.000Z' }],
    thresholds: [5, 10, 20]
  });
  assert.equal(due, false);
});
