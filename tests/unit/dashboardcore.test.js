/**
 * File: tests/unit/dashboardcore.test.js
 * Purpose: Unit tests for worker-api/core/DashboardCore.js (run with node --test)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Pure unit tests only; never read real clock (pass "now").
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadDashboardCore() {
  const code = fs.readFileSync(path.resolve(__dirname, '../../worker-api/core/DashboardCore.js'), 'utf8');
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'DashboardCore.js' });
  return sandbox;
}

const D = loadDashboardCore();

test('computeHome matches golden set totals, per-customer counts, and IST month boundaries', () => {
  const customers = [
    { customer_id: 'CW001', name: 'Ravi Kumar', active: 'Y' },
    { customer_id: 'CW002', name: 'Lakshmi Devi', active: 'Y' },
    { customer_id: 'CW003', name: 'Suresh Reddy', active: 'Y' },
    { customer_id: 'CW004', name: 'Priya Sharma', active: 'Y' },
    { customer_id: 'CW005', name: 'Kiran Rao', active: 'Y' },
    { customer_id: 'CW006', name: 'Anitha Naidu', active: 'N' }
  ];
  const invoices = [
    { invoice_ref: 'CW001-1126', customer_id: 'CW001', status: 'Paid', amount_due: 400.14, amount_received: 400.14, balance: 0, days_overdue: 0 },
    { invoice_ref: 'CW002-1126', customer_id: 'CW002', status: 'Partial', amount_due: 500.22, amount_received: 250, balance: 250.22, days_overdue: 4 },
    { invoice_ref: 'CW003-1126', customer_id: 'CW003', status: 'Unpaid', amount_due: 350.11, amount_received: 0, balance: 350.11, days_overdue: 4 },
    { invoice_ref: 'CW004-1126', customer_id: 'CW004', status: 'Paid', amount_due: 200.33, amount_received: 200.33, balance: 0, days_overdue: 0 },
    { invoice_ref: 'CW005-1126', customer_id: 'CW005', status: 'Overpaid', amount_due: 800.44, amount_received: 900, balance: -99.56, days_overdue: 0 },
    { invoice_ref: 'CW006-1126', customer_id: 'CW006', status: 'Unpaid', amount_due: 500.55, amount_received: 0, balance: 500.55, days_overdue: 4 }
  ];
  const payments = [
    { payment_id: 'P1', customer_id: 'CW001', amount: 400.14, paid_on: '2026-12-02' },
    { payment_id: 'P2', customer_id: 'CW002', amount: 250, paid_on: '2026-12-02' },
    { payment_id: 'P4', customer_id: 'CW004', amount: 200.33, paid_on: '2026-12-02' },
    { payment_id: 'P5', customer_id: 'CW005', amount: 900, paid_on: '2026-12-02' },
    // Payment on Nov 30 does NOT count in Dec collected
    { payment_id: 'P0', customer_id: 'CW001', amount: 100, paid_on: '2026-11-30' }
  ];

  // UTC 2026-11-30T18:35:00Z === IST 2026-12-01 00:05:00
  const home = D.computeHome({
    customers, invoices, payments, washesTodayCount: 12, now: Date.parse('2026-11-30T18:35:00Z')
  });

  // Positive balances only: 250.22 + 350.11 + 500.55 = 1100.88 -> 110088 paise
  assert.equal(home.total_due_paise, 110088);
  assert.equal(home.collected_this_month_paise, 175047);
  assert.equal(home.unpaid_customers, 2);
  assert.equal(home.partial_customers, 1);
  assert.equal(home.washes_today, 12);
});

test('computeHome counts customer with 2 unpaid months once and handles reversals across months', () => {
  const customers = [{ customer_id: 'C1', name: 'A', active: 'Y' }];
  const invoices = [
    { invoice_ref: 'C1-1026', customer_id: 'C1', status: 'Unpaid', balance: 400.10, days_overdue: 35 },
    { invoice_ref: 'C1-1126', customer_id: 'C1', status: 'Unpaid', balance: 400.20, days_overdue: 5 }
  ];
  const payments = [
    { payment_id: 'P1', customer_id: 'C1', amount: 400, paid_on: '2026-12-02' },
    { payment_id: 'R1', customer_id: 'C1', amount: -400, paid_on: '2026-12-03', reverses_payment_id: 'P1' },
    // Reversal in Jan of a Dec payment only reduces Jan collected
    { payment_id: 'R2', customer_id: 'C1', amount: -200, paid_on: '2027-01-02', reverses_payment_id: 'P0' }
  ];
  const homeDec = D.computeHome({ customers, invoices, payments, washesTodayCount: 0, now: Date.parse('2026-12-05T10:00:00+05:30') });
  assert.equal(homeDec.unpaid_customers, 1);
  assert.equal(homeDec.collected_this_month_paise, 0);

  const homeJan = D.computeHome({ customers, invoices, payments, washesTodayCount: 0, now: Date.parse('2027-01-05T10:00:00+05:30') });
  assert.equal(homeJan.collected_this_month_paise, -20000);
});

test('buildDuesRows & filterAndSortDues handle inactive-with-balance, credit, paid filter, and tie-break sorting', () => {
  const plans = [{ plan_code: 'CAR', label: '1 Car' }, { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike' }];
  const customers = [
    { customer_id: 'CW001', name: 'Ravi', plan_code: 'CAR', active: 'Y' },
    { customer_id: 'CW002', name: 'Lakshmi', plan_code: 'CAR_BIKE', active: 'Y' },
    { customer_id: 'CW005', name: 'Kiran', plan_code: 'CAR', active: 'Y' },
    { customer_id: 'CW006', name: 'Anitha', plan_code: 'CAR_BIKE', active: 'N' },
    { customer_id: 'CW007', name: 'Zoya', plan_code: 'CAR', active: 'N' }
  ];
  const invoices = [
    { invoice_ref: 'CW001-1126', customer_id: 'CW001', month: '2026-11', status: 'Paid', balance: 0, days_overdue: 0 },
    { invoice_ref: 'CW002-1126', customer_id: 'CW002', month: '2026-11', status: 'Partial', balance: 250.22, days_overdue: 4 },
    { invoice_ref: 'CW005-1126', customer_id: 'CW005', month: '2026-11', status: 'Overpaid', balance: -99.56, days_overdue: 0 },
    { invoice_ref: 'CW006-1126', customer_id: 'CW006', month: '2026-11', status: 'Unpaid', balance: 500.55, days_overdue: 4 }
  ];

  const rows = D.buildDuesRows({ customers, invoices, plans });
  // CW007 inactive with no balance is excluded; CW006 inactive WITH balance is included
  assert.equal(rows.some((r) => r.customer_id === 'CW007'), false);
  assert.equal(rows.some((r) => r.customer_id === 'CW006'), true);

  const kiran = rows.find((r) => r.customer_id === 'CW005');
  assert.equal(kiran.customer_status, 'credit');
  assert.equal(kiran.credit_amount_paise, 9956);

  const allSorted = D.filterAndSortDues(rows, 'all');
  // CW006 (days=4, due=500.55) before CW002 (days=4, due=250.22)
  assert.equal(allSorted[0].customer_id, 'CW006');
  assert.equal(allSorted[1].customer_id, 'CW002');

  const paid = D.filterAndSortDues(rows, 'paid');
  assert.equal(paid.every((r) => r.total_due_paise === 0), true);
  assert.equal(paid.some((r) => r.customer_id === 'CW001'), true);
});

test('photoState checks 90-day retention at day 89, 90, 91 and photo_deleted = Y', () => {
  const today = '2026-12-05';
  // 89 days earlier: 2026-09-07
  assert.equal(D.photoState({ wash: { washed_at: '2026-09-07T08:00:00+05:30', photo_deleted: 'N' }, retentionDays: 90, today }), 'available');
  // 90 days earlier: 2026-09-06
  assert.equal(D.photoState({ wash: { washed_at: '2026-09-06T08:00:00+05:30', photo_deleted: 'N' }, retentionDays: 90, today }), 'available');
  // 91 days earlier: 2026-09-05
  assert.equal(D.photoState({ wash: { washed_at: '2026-09-05T08:00:00+05:30', photo_deleted: 'N' }, retentionDays: 90, today }), 'removed');
  // photo_deleted = Y
  assert.equal(D.photoState({ wash: { washed_at: '2026-12-04T08:00:00+05:30', photo_deleted: 'Y' }, retentionDays: 90, today }), 'removed');
});
