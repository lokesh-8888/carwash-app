/**
 * File: tests/unit/proration.test.js
 * Purpose: Unit tests for daysInMonth, eligibility, pro-rating, and round-half-up (BR-6, D-9)
 * Owning phase: Phase 2 (v0.0.3)
 * Rule: Pure unit tests only; never read real clock (pass "now").
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadBillingCore() {
  const filePath = path.resolve(__dirname, '../../worker-api/core/BillingCore.js');
  const code = fs.readFileSync(filePath, 'utf8');
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'BillingCore.js' });
  return sandbox;
}

const B = loadBillingCore();

test('daysInMonth handles 28, 29 (leap), 30, and 31 day months', () => {
  assert.equal(B.daysInMonth(2026, 2), 28);
  assert.equal(B.daysInMonth(2028, 2), 29);
  assert.equal(B.daysInMonth(2100, 2), 28);
  assert.equal(B.daysInMonth(2026, 11), 30);
  assert.equal(B.daysInMonth(2026, 12), 31);
});

test('roundToNearestTenHalfUp rounds x5 up and x4 down', () => {
  assert.equal(B.roundToNearestTenHalfUp(0), 0);
  assert.equal(B.roundToNearestTenHalfUp(4), 0);
  assert.equal(B.roundToNearestTenHalfUp(5), 10);
  assert.equal(B.roundToNearestTenHalfUp(14.99), 10);
  assert.equal(B.roundToNearestTenHalfUp(15), 20);
  assert.equal(B.roundToNearestTenHalfUp(25), 30);
  assert.equal(B.roundToNearestTenHalfUp(200), 200);
});

test('activeDaysInMonth and isEligible handle full month, mid-month join/stop, and boundaries', () => {
  // Start on 1st -> full month (30 days)
  assert.equal(B.activeDaysInMonth('2026-11-01', '', '2026-11'), 30);
  // Start on 16th of 30-day month -> 15 days
  assert.equal(B.activeDaysInMonth('2026-11-16', '', '2026-11'), 15);
  // Start on last day -> 1 day
  assert.equal(B.activeDaysInMonth('2026-11-30', '', '2026-11'), 1);
  // End mid-month -> 15 days
  assert.equal(B.activeDaysInMonth('2026-10-01', '2026-11-15', '2026-11'), 15);
  // Start and end in same month -> 10 days (10..19 inclusive)
  assert.equal(B.activeDaysInMonth('2026-11-10', '2026-11-19', '2026-11'), 10);
  // End before start -> 0
  assert.equal(B.activeDaysInMonth('2026-11-20', '2026-11-10', '2026-11'), 0);
  // Start after month end -> ineligible
  assert.equal(B.isEligible({ active: 'Y', start_date: '2026-12-01', end_date: '' }, '2026-11').eligible, false);
  // End before month start -> ineligible
  assert.equal(B.isEligible({ active: 'N', start_date: '2026-10-01', end_date: '2026-10-31' }, '2026-11').eligible, false);
  // Inactive with no end_date -> INACTIVE_NO_END_DATE flag
  const noEnd = B.isEligible({ active: 'N', start_date: '2026-10-01', end_date: '' }, '2026-11');
  assert.equal(noEnd.eligible, false);
  assert.equal(noEnd.flag, 'INACTIVE_NO_END_DATE');
});

test('pro-rating computes exact half-up rounded amounts and skips zero totals', () => {
  const plans = [
    { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
    { plan_code: 'LOW', label: 'Low', price: 100, active: 'Y' }
  ];
  const vehicles = [
    { vehicle_id: 'V1', customer_id: 'C1', type: 'car', active: 'Y' },
    { vehicle_id: 'V2', customer_id: 'C2', type: 'car', active: 'Y' },
    { vehicle_id: 'V3', customer_id: 'C3', type: 'car', active: 'Y' }
  ];
  // C1: joined Nov 16 -> 15/30 * 400 = 200
  const r1 = B.buildLines({ customer_id: 'C1', plan_code: 'CAR', start_date: '2026-11-16', end_date: '', active: 'Y' }, vehicles, plans, '2026-11');
  assert.equal(r1.totalRupees, 200);
  assert.equal(r1.lines[0].prorated, true);

  // C2: joined Nov 30 -> 1/30 * 400 = 13.33 -> rounds to 10
  const r2 = B.buildLines({ customer_id: 'C2', plan_code: 'CAR', start_date: '2026-11-30', end_date: '', active: 'Y' }, vehicles, plans, '2026-11');
  assert.equal(r2.totalRupees, 10);

  // C3: LOW (100), joined Nov 30 -> 1/30 * 100 = 3.33 -> rounds to 0 -> skipped_zero in generateInvoices
  const gen = B.generateInvoices({
    customers: [{ customer_id: 'C3', plan_code: 'LOW', start_date: '2026-11-30', end_date: '', active: 'Y' }],
    vehicles,
    plans,
    existingInvoices: [],
    settings: { invoice_prefix: 'CW' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(gen.newInvoices.length, 0);
  assert.equal(gen.summary.skipped_zero, 1);
});

