/**
 * File: tests/unit/reportcore.test.js
 * Purpose: Unit tests for ReportCore.js, BillingCore.recomputeCustomerWithTrace, and web/r/pay.js helpers
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: Pure unit tests only; never read real clock (pass "today").
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadReportCore() {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  const files = [
    '../../worker-api/core/BillingCore.js',
    '../../worker-api/core/DashboardCore.js',
    '../../worker-api/core/ManageCore.js',
    '../../worker-api/core/ReportCore.js'
  ];
  for (const rel of files) {
    const code = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: path.basename(rel) });
  }
  return sandbox;
}

function loadPayHelpers() {
  return require(path.resolve(__dirname, '../../web/r/pay.js'));
}

function loadUpiHelper() {
  const sandbox = { window: undefined, globalThis: {}, encodeURIComponent, Number, String, isFinite };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.resolve(__dirname, '../../web/shared/upi.js'), 'utf8');
  vm.runInContext(code, sandbox, { filename: 'upi.js' });
  return sandbox.CarWashUpi;
}

function parseCsv(relPath) {
  const raw = fs.readFileSync(path.resolve(__dirname, '../../', relPath), 'utf8').trim();
  const lines = raw.split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const cols = line.split(',');
    const obj = {};
    headers.forEach((h, i) => { obj[h] = cols[i] !== undefined ? cols[i] : ''; });
    return obj;
  });
}

test('monthWindow allows current and previous IST month and rejects others', () => {
  const R = loadReportCore();
  const cur = R.monthWindow('', '2026-12-05');
  assert.equal(cur.month, '2026-12');
  assert.equal(cur.isCurrentMonth, true);
  assert.equal(cur.daysInMonth, 31);

  const prev = R.monthWindow('2026-11', '2026-12-05');
  assert.equal(prev.month, '2026-11');
  assert.equal(prev.isCurrentMonth, false);
  assert.equal(prev.daysInMonth, 30);

  // Year boundary: Jan -> Dec
  const janPrev = R.monthWindow('2026-12', '2027-01-03');
  assert.equal(janPrev.month, '2026-12');
  assert.equal(janPrev.isCurrentMonth, false);

  assert.throws(() => R.monthWindow('2026-10', '2026-12-05'), /BAD_REQUEST/);
  assert.throws(() => R.monthWindow('2027-01', '2026-12-05'), /BAD_REQUEST/);
  assert.throws(() => R.monthWindow('2026-13', '2026-12-05'), /BAD_REQUEST/);
  assert.throws(() => R.monthWindow('bad', '2026-12-05'), /BAD_REQUEST/);
});

test('findWindowStartRow handles out-of-order rows, all in window, none in window, and empty tab', () => {
  const R = loadReportCore();
  const winStart = '2026-11-01T00:00:00+05:30';
  const threeDaysMs = 3 * 24 * 60 * 60 * 1000;

  // Empty tab
  const emptyRes = R.findWindowStartRow([], winStart, threeDaysMs);
  assert.equal(emptyRes.startIndex, 0);
  assert.equal(emptyRes.rowCount, 0);

  // All rows inside window (cutoff = Oct 29)
  const allIn = ['2026-10-30T07:00:00+05:30', '2026-11-05T07:00:00+05:30', '2026-12-05T07:00:00+05:30'];
  const allInRes = R.findWindowStartRow(allIn, winStart, threeDaysMs);
  assert.equal(allInRes.startIndex, 0);
  assert.equal(allInRes.sheetRow, 2);
  assert.equal(allInRes.rowCount, 3);

  // None in window (bottom row older than Oct 29)
  const noneIn = ['2026-09-01T07:00:00+05:30', '2026-10-20T07:00:00+05:30'];
  const noneRes = R.findWindowStartRow(noneIn, winStart, threeDaysMs);
  assert.equal(noneRes.startIndex, 2);
  assert.equal(noneRes.rowCount, 0);

  // Out-of-order rows due to offline queue / late log within 3-day margin
  const outOfOrder = [
    '2026-10-15T07:00:00+05:30', // idx 0: older than cutoff
    '2026-10-25T07:00:00+05:30', // idx 1: older than cutoff (first from bottom < Oct 29)
    '2026-11-02T07:00:00+05:30', // idx 2: inside
    '2026-10-31T23:59:00+05:30', // idx 3: late log synced after Nov 2, within 3-day margin
    '2026-12-01T08:00:00+05:30'  // idx 4: inside
  ];
  const oooRes = R.findWindowStartRow(outOfOrder, winStart, threeDaysMs);
  assert.equal(oooRes.startIndex, 2);
  assert.equal(oooRes.sheetRow, 4);
  assert.equal(oooRes.rowCount, 3);
});

test('buildCalendar handles 28, 29 (leap), and 31 day months', () => {
  const R = loadReportCore();
  const baseCust = { customer_id: 'CW001', start_date: '2024-01-01', end_date: '', active: 'Y' };
  const baseVehs = [{ vehicle_id: 'V001', customer_id: 'CW001', type: 'car', number_plate: 'TS09EA4521', model: 'Swift', colour: 'White', active: 'Y' }];

  const feb28 = R.buildCalendar({ month: '2026-02', today: '2026-03-02', customer: baseCust, vehicles: baseVehs, washes: [], retentionDays: 90 });
  assert.equal(feb28.days_in_month, 28);
  assert.equal(feb28.today_day, null);
  assert.equal(feb28.vehicles[0].days.length, 28);

  const feb29 = R.buildCalendar({ month: '2024-02', today: '2024-02-29', customer: baseCust, vehicles: baseVehs, washes: [], retentionDays: 90 });
  assert.equal(feb29.days_in_month, 29);
  assert.equal(feb29.today_day, 29);
  assert.equal(feb29.vehicles[0].days.length, 29);

  const dec31 = R.buildCalendar({ month: '2026-12', today: '2026-12-05', customer: baseCust, vehicles: baseVehs, washes: [], retentionDays: 90 });
  assert.equal(dec31.days_in_month, 31);
  assert.equal(dec31.today_day, 5);
  assert.equal(dec31.vehicles[0].days[4].state, 'not_washed');
  assert.equal(dec31.vehicles[0].days[5].state, 'future');
});

test('buildCalendar handles mid-month join (Priya 16th), stopped customer (30th), deactivated vehicles, multiple washes, late wash, IST midnight, and photo retention', () => {
  const R = loadReportCore();

  // Golden Priya: joined 2026-11-16
  const priya = { customer_id: 'CW004', start_date: '2026-11-16', end_date: '', active: 'Y' };
  const priyaVeh = [{ vehicle_id: 'V005', customer_id: 'CW004', type: 'car', number_plate: 'TS07HJ6612', model: 'Nexon', colour: 'Blue', active: 'Y' }];
  const priyaCal = R.buildCalendar({ month: '2026-11', today: '2026-12-05', customer: priya, vehicles: priyaVeh, washes: [], retentionDays: 90 });
  for (let d = 0; d < 15; d++) {
    assert.equal(priyaCal.vehicles[0].days[d].state, 'not_active', `Day ${d + 1} should be not_active`);
  }
  for (let d = 15; d < 30; d++) {
    assert.equal(priyaCal.vehicles[0].days[d].state, 'not_washed', `Day ${d + 1} should be not_washed`);
  }

  // Customer stopped on 2026-11-30 viewing Dec 2026 -> all days not_active
  const anitha = { customer_id: 'CW006', start_date: '2026-10-01', end_date: '2026-11-30', active: 'N' };
  const anithaVeh = [{ vehicle_id: 'V008', customer_id: 'CW006', type: 'car', number_plate: 'TS09MN8890', model: 'City', colour: 'Black', active: 'Y' }];
  const anithaDec = R.buildCalendar({ month: '2026-12', today: '2026-12-05', customer: anitha, vehicles: anithaVeh, washes: [], retentionDays: 90 });
  assert.equal(anithaDec.vehicles[0].days.every((d) => d.state === 'not_active'), true);

  // Two vehicles + one deactivated with wash in month (shown) + one deactivated without wash (hidden)
  // Multiple washes in one day, late wash (23:59 -> logged_late: true, time_label: null), IST midnight boundary, photoState 89/90/91 & photo_deleted
  const cust = { customer_id: 'CW002', start_date: '2026-08-01', end_date: '', active: 'Y' };
  const vehicles = [
    { vehicle_id: 'V002', customer_id: 'CW002', type: 'car', number_plate: 'TS08FB1190', model: 'Creta', colour: 'Grey', active: 'Y' },
    { vehicle_id: 'V003', customer_id: 'CW002', type: 'bike', number_plate: 'TS08GC7734', model: 'Activa', colour: 'Black', active: 'N' },
    { vehicle_id: 'V099', customer_id: 'CW002', type: 'bike', number_plate: 'TS08XX0000', model: 'Old', colour: 'Red', active: 'N' }
  ];
  const washes = [
    // Multiple washes same day on V002 (2026-12-02)
    { wash_id: 'W1', vehicle_id: 'V002', customer_id: 'CW002', worker_id: 'W1', washed_at: '2026-12-02T07:42:00+05:30', photo_file_id: 'F1', photo_deleted: 'N', source: 'app' },
    { wash_id: 'W2', vehicle_id: 'V002', customer_id: 'CW002', worker_id: 'W1', washed_at: '2026-12-02T16:05:00+05:30', photo_file_id: 'F2', photo_deleted: 'Y', source: 'app' },
    // Late wash on 2026-12-03 stored at 23:59 IST
    { wash_id: 'W3', vehicle_id: 'V002', customer_id: 'CW002', worker_id: 'W1', washed_at: '2026-12-03T23:59:00+05:30', photo_file_id: 'F3', photo_deleted: 'N', source: 'late' },
    // IST midnight boundary in UTC:
    // 2026-12-04T18:29:00.000Z == 2026-12-04T23:59:00+05:30 (Dec 4, 11:59 pm IST)
    { wash_id: 'W4', vehicle_id: 'V002', customer_id: 'CW002', worker_id: 'W1', washed_at: '2026-12-04T18:29:00.000Z', photo_file_id: 'F4', photo_deleted: 'N', source: 'app' },
    // 2026-12-04T18:35:00.000Z == 2026-12-05T00:05:00+05:30 (Dec 5, 12:05 am IST, even though UTC date is Dec 4!)
    { wash_id: 'W5', vehicle_id: 'V003', customer_id: 'CW002', worker_id: 'W1', washed_at: '2026-12-04T18:35:00.000Z', photo_file_id: 'F5', photo_deleted: 'N', source: 'app' }
  ];

  const cal = R.buildCalendar({ month: '2026-12', today: '2026-12-05', customer: cust, vehicles, washes, retentionDays: 90 });
  assert.equal(cal.vehicles.length, 2); // V002 active, V003 deactivated with Dec wash, V099 hidden
  assert.equal(cal.vehicles.some((v) => v.vehicle_id === 'V099'), false);

  const v2Days = cal.vehicles.find((v) => v.vehicle_id === 'V002').days;
  assert.equal(v2Days[1].state, 'washed'); // Dec 2
  assert.equal(v2Days[1].washes.length, 2);
  assert.equal(v2Days[1].washes[0].time_label, '7:42 am');
  assert.equal(v2Days[1].washes[0].photo, 'available');
  assert.equal(v2Days[1].washes[1].time_label, '4:05 pm');
  assert.equal(v2Days[1].washes[1].photo, 'removed'); // photo_deleted = Y

  assert.equal(v2Days[2].state, 'washed'); // Dec 3 late
  assert.equal(v2Days[2].washes[0].logged_late, true);
  assert.equal(v2Days[2].washes[0].time_label, null);

  assert.equal(v2Days[3].state, 'washed'); // Dec 4 11:59 pm IST
  assert.equal(v2Days[3].washes[0].time_label, '11:59 pm');

  const v3Days = cal.vehicles.find((v) => v.vehicle_id === 'V003').days;
  assert.equal(v3Days[4].state, 'washed'); // Dec 5 12:05 am IST (UTC Dec 4)
  assert.equal(v3Days[4].washes[0].time_label, '12:05 am');

  // Photo retention at day 89, 90, 91 (relative to today = 2026-12-05 -> 89d = 2026-09-07, 90d = 2026-09-06, 91d = 2026-09-05)
  const sepWashes = [
    { wash_id: 'W89', vehicle_id: 'V002', customer_id: 'CW002', washed_at: '2026-09-07T08:00:00+05:30', photo_file_id: 'F89', photo_deleted: 'N', source: 'app' },
    { wash_id: 'W90', vehicle_id: 'V002', customer_id: 'CW002', washed_at: '2026-09-06T08:00:00+05:30', photo_file_id: 'F90', photo_deleted: 'N', source: 'app' },
    { wash_id: 'W91', vehicle_id: 'V002', customer_id: 'CW002', washed_at: '2026-09-05T08:00:00+05:30', photo_file_id: 'F91', photo_deleted: 'N', source: 'app' }
  ];
  const calSep = R.buildCalendar({ month: '2026-09', today: '2026-10-01', customer: cust, vehicles, washes: sepWashes, retentionDays: 90 });
  assert.equal(calSep.vehicles[0].days[4].washes[0].photo, 'available');
  // Test photo retention directly at day 89/90/91 with today = 2026-12-05 using month = 2026-12? Wait: retention is checked against today!
  // Let's test 90-day boundary using retentionDays = 3 against 2026-12-05 (days 1, 2, 3 -> 4d, 3d, 2d)
  const retWashes = [
    { wash_id: 'WR4', vehicle_id: 'V002', customer_id: 'CW002', washed_at: '2026-12-01T08:00:00+05:30', photo_file_id: 'FR4', photo_deleted: 'N', source: 'app' },
    { wash_id: 'WR3', vehicle_id: 'V002', customer_id: 'CW002', washed_at: '2026-12-02T08:00:00+05:30', photo_file_id: 'FR3', photo_deleted: 'N', source: 'app' },
    { wash_id: 'WR2', vehicle_id: 'V002', customer_id: 'CW002', washed_at: '2026-12-03T08:00:00+05:30', photo_file_id: 'FR2', photo_deleted: 'N', source: 'app' }
  ];
  const calRet = R.buildCalendar({ month: '2026-12', today: '2026-12-05', customer: cust, vehicles, washes: retWashes, retentionDays: 3 });
  assert.equal(calRet.vehicles[0].days[0].washes[0].photo, 'removed');   // age 4 > 3
  assert.equal(calRet.vehicles[0].days[1].washes[0].photo, 'available'); // age 3 <= 3
  assert.equal(calRet.vehicles[0].days[2].washes[0].photo, 'available'); // age 2 <= 3
  // Also verify 89, 90, 91 explicitly via photoState helper
  assert.equal(R.photoState({ wash: { washed_at: '2026-09-07', photo_file_id: 'F', photo_deleted: 'N' }, retentionDays: 90, today: '2026-12-05' }), 'available');
  assert.equal(R.photoState({ wash: { washed_at: '2026-09-06', photo_file_id: 'F', photo_deleted: 'N' }, retentionDays: 90, today: '2026-12-05' }), 'available');
  assert.equal(R.photoState({ wash: { washed_at: '2026-09-05', photo_file_id: 'F', photo_deleted: 'N' }, retentionDays: 90, today: '2026-12-05' }), 'removed');
});

test('BillingCore.recomputeCustomerWithTrace & buildDues compute paid_on (one, partial, reversed+new, credit absorbed) and limit history to 6', () => {
  const R = loadReportCore();

  // 1. One payment
  const inv1 = [{ invoice_ref: 'CW001-1126', customer_id: 'CW001', month: '2026-11', amount_due: 400.14, created_at: '2026-12-01T06:00:00+05:30', line_items_json: '{}' }];
  const pay1 = [{ payment_id: 'P1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 400.14, paid_on: '2026-12-02', marked_at: '2026-12-02T10:00:00+05:30', reverses_payment_id: '' }];
  const tr1 = R.recomputeCustomerWithTrace(inv1, pay1, '2026-12-05');
  assert.equal(tr1.paidOnByRef['CW001-1126'], '2026-12-02');
  assert.deepEqual(tr1.invoices, R.recomputeCustomer(inv1, pay1, '2026-12-05'));

  // 2. Two partial payments -> latest paid_on
  const pay2 = [
    { payment_id: 'P1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 200, paid_on: '2026-12-04', marked_at: '2026-12-04T10:00:00+05:30', reverses_payment_id: '' },
    { payment_id: 'P2', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 200.14, paid_on: '2026-12-02', marked_at: '2026-12-05T10:00:00+05:30', reverses_payment_id: '' }
  ];
  const tr2 = R.recomputeCustomerWithTrace(inv1, pay2, '2026-12-05');
  assert.equal(tr2.paidOnByRef['CW001-1126'], '2026-12-04');

  // 3. Payment then reversal then new payment
  const pay3 = [
    { payment_id: 'P1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 400.14, paid_on: '2026-12-02', marked_at: '2026-12-02T10:00:00+05:30', reverses_payment_id: '' },
    { payment_id: 'P2', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: -400.14, paid_on: '2026-12-03', marked_at: '2026-12-03T10:00:00+05:30', reverses_payment_id: 'P1' },
    { payment_id: 'P3', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 400.14, paid_on: '2026-12-05', marked_at: '2026-12-05T10:00:00+05:30', reverses_payment_id: '' }
  ];
  const tr3 = R.recomputeCustomerWithTrace(inv1, pay3, '2026-12-05');
  assert.equal(tr3.paidOnByRef['CW001-1126'], '2026-12-05');

  // 4. Credit absorbed by a later invoice
  const invCredit = [
    { invoice_ref: 'CW005-1126', customer_id: 'CW005', month: '2026-11', amount_due: 800.11, created_at: '2026-12-01T06:00:00+05:30', line_items_json: '{}' },
    { invoice_ref: 'CW005-1226', customer_id: 'CW005', month: '2026-12', amount_due: 50.22, created_at: '2027-01-01T06:00:00+05:30', line_items_json: '{}' }
  ];
  const payCredit = [
    { payment_id: 'PK1', customer_id: 'CW005', invoice_ref: 'CW005-1126', amount: 900, paid_on: '2026-12-03', marked_at: '2026-12-03T10:00:00+05:30', reverses_payment_id: '' }
  ];
  const trCredit = R.recomputeCustomerWithTrace(invCredit, payCredit, '2027-01-02');
  assert.equal(trCredit.invoices[0].status, 'Paid');
  assert.equal(trCredit.invoices[1].status, 'Overpaid');
  assert.equal(trCredit.paidOnByRef['CW005-1126'], '2026-12-03');
  assert.equal(trCredit.paidOnByRef['CW005-1226'], '2026-12-03');

  // 5. History limited to 6 (newest first) + line items omit flags
  const sevenInvs = [];
  for (let m = 1; m <= 7; m++) {
    const mm = String(m).padStart(2, '0');
    sevenInvs.push({
      invoice_ref: `CW001-${mm}26`,
      customer_id: 'CW001',
      month: `2026-${mm}`,
      amount_due: 400.11,
      created_at: `2026-${mm}-01T06:00:00+05:30`,
      line_items_json: JSON.stringify({
        version: 1,
        lines: [{ vehicle_ids: ['V001'], label: '1 Car', active_days: 15, days_in_month: 30, prorated: true, amount: 200 }],
        flags: ['PAISE_REUSED']
      })
    });
  }
  const dues = R.buildDues({
    customer: { customer_id: 'CW001' },
    invoices: sevenInvs,
    payments: [],
    vehicles: [{ vehicle_id: 'V001', customer_id: 'CW001', number_plate: 'TS09EA4521' }],
    today: '2026-08-05'
  });
  assert.equal(dues.history.length, 6);
  assert.equal(dues.history[0].month, '2026-07');
  assert.equal(dues.history[5].month, '2026-02');
  assert.equal(dues.latest_invoice.month, '2026-07');
  assert.deepEqual(JSON.parse(JSON.stringify(dues.history[0].lines[0])), {
    label: '1 Car',
    plates: ['TS09EA4521'],
    amount: 200,
    prorated_note: 'Pro-rated (15 of 30 days)'
  });
  assert.equal('flags' in dues.history[0], false);
});

test('Golden set (Section 7): Ravi, Lakshmi, Suresh, Priya, Kiran Dec credit, Anitha stopped', () => {
  const R = loadReportCore();
  const customers = parseCsv('tests/fixtures/customers.csv');
  const vehicles = parseCsv('tests/fixtures/vehicles.csv').map((v) => ({ ...v, active: 'Y' }));
  const plans = [
    { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
    { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' },
    { plan_code: 'BIKE', label: '1 Bike', price: 200, active: 'Y' }
  ];
  const novGen = R.generateInvoices({
    customers,
    vehicles,
    plans,
    existingInvoices: [],
    settings: { invoice_prefix: 'CW' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  const novPayments = [
    { payment_id: 'P_RAVI', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: novGen.newInvoices.find((i) => i.customer_id === 'CW001').amount_due, paid_on: '2026-12-02', marked_at: '2026-12-02T09:00:00+05:30', reverses_payment_id: '' },
    { payment_id: 'P_LAKS', customer_id: 'CW002', invoice_ref: 'CW002-1126', amount: 250, paid_on: '2026-12-02', marked_at: '2026-12-02T09:05:00+05:30', reverses_payment_id: '' },
    { payment_id: 'P_PRIYA', customer_id: 'CW004', invoice_ref: 'CW004-1126', amount: novGen.newInvoices.find((i) => i.customer_id === 'CW004').amount_due, paid_on: '2026-12-03', marked_at: '2026-12-03T09:00:00+05:30', reverses_payment_id: '' },
    { payment_id: 'P_KIRAN', customer_id: 'CW005', invoice_ref: 'CW005-1126', amount: 900, paid_on: '2026-12-03', marked_at: '2026-12-03T09:10:00+05:30', reverses_payment_id: '' }
  ];

  // Check Nov statuses via buildDues
  const raviDues = R.buildDues({ customer: customers[0], invoices: novGen.newInvoices, payments: novPayments, vehicles, today: '2026-12-05' });
  assert.equal(raviDues.total_balance, 0);
  assert.equal(raviDues.latest_invoice.status, 'Paid');
  assert.equal(raviDues.latest_invoice.paid_on, '2026-12-02');

  const laksDues = R.buildDues({ customer: customers[1], invoices: novGen.newInvoices, payments: novPayments, vehicles, today: '2026-12-05' });
  assert.equal(laksDues.latest_invoice.status, 'Partial');
  assert.ok(laksDues.total_balance > 250);

  const surDues = R.buildDues({ customer: customers[2], invoices: novGen.newInvoices, payments: novPayments, vehicles, today: '2026-12-05' });
  assert.equal(surDues.latest_invoice.status, 'Unpaid');

  const priyaDues = R.buildDues({ customer: customers[3], invoices: novGen.newInvoices, payments: novPayments, vehicles, today: '2026-12-05' });
  assert.equal(priyaDues.latest_invoice.status, 'Paid');
  assert.equal(priyaDues.latest_invoice.amount_due > 200 && priyaDues.latest_invoice.amount_due < 201, true);

  // Kiran credit absorbed in Dec
  const decGen = R.generateInvoices({
    customers,
    vehicles,
    plans,
    existingInvoices: novGen.newInvoices,
    settings: { invoice_prefix: 'CW' },
    month: '2026-12',
    now: '2027-01-01T06:00:00+05:30'
  });
  const allInvs = novGen.newInvoices.concat(decGen.newInvoices);
  const kiranDues = R.buildDues({ customer: customers[4], invoices: allInvs, payments: novPayments, vehicles, today: '2027-01-02' });
  assert.equal(kiranDues.credit, 0);
  assert.equal(kiranDues.history[0].month, '2026-12');
  assert.equal(kiranDues.history[0].status, 'Partial');
  assert.ok(kiranDues.history[0].amount_received > 99 && kiranDues.history[0].amount_received < 100);

  // Anitha stopped with open balance still allowed
  const anitha = customers[5];
  const anithaInvs = novGen.newInvoices.filter((i) => i.customer_id === 'CW006');
  assert.equal(R.canViewReport(anitha, anithaInvs, '2027-02-15'), true);
});

test('canViewReport branches (active, inactive dues, inactive credit, 29 vs 31 days after end)', () => {
  const R = loadReportCore();
  assert.equal(R.canViewReport({ customer_id: 'C1', active: 'Y', end_date: '' }, [], '2026-12-05'), true);
  assert.equal(R.canViewReport(
    { customer_id: 'C2', active: 'N', end_date: '2026-01-01' },
    [{ customer_id: 'C2', balance: 400.14, status: 'Unpaid' }],
    '2026-12-05'
  ), true);
  assert.equal(R.canViewReport(
    { customer_id: 'C3', active: 'N', end_date: '2026-01-01' },
    [{ customer_id: 'C3', balance: -50, status: 'Overpaid' }],
    '2026-12-05'
  ), true);
  assert.equal(R.canViewReport(
    { customer_id: 'C4', active: 'N', end_date: '2026-11-06' },
    [{ customer_id: 'C4', balance: 0, status: 'Paid' }],
    '2026-12-05'
  ), true); // 29 days
  assert.equal(R.canViewReport(
    { customer_id: 'C4', active: 'N', end_date: '2026-11-05' },
    [{ customer_id: 'C4', balance: 0, status: 'Paid' }],
    '2026-12-05'
  ), true); // 30 days
  assert.equal(R.canViewReport(
    { customer_id: 'C4', active: 'N', end_date: '2026-11-04' },
    [{ customer_id: 'C4', balance: 0, status: 'Paid' }],
    '2026-12-05'
  ), false); // 31 days
  assert.equal(R.canViewReport(
    { customer_id: 'C5', active: 'N', end_date: '' },
    [],
    '2026-12-05'
  ), false);
  assert.equal(R.canViewReport(
    { customer_id: '', active: 'Y', end_date: '' },
    [],
    '2026-12-05'
  ), false);
  assert.equal(R.canViewReport(
    { customer_id: 'C6', active: 'N', end_date: '2026-01-01' },
    [{ customer_id: 'C6', balance: 'bad-text', status: 'Paid' }],
    '2026-12-05'
  ), false);
});

test('shapeReport emits only D-37 fields and zero forbidden keys or _hash strings', () => {
  const R = loadReportCore();
  const report = R.shapeReport({
    asOf: '2026-12-05T10:00:00+05:30',
    today: '2026-12-05',
    month: '2026-12',
    settings: {
      business_name: 'Sunrise Car Wash',
      owner_name: 'Anil',
      owner_vpa: 'anil@upi',
      whatsapp_number: '9876543210',
      default_country_code: '91',
      billing_day: 1,
      photo_retention_days: 90,
      owner_pin_hash: 'SECRET_HASH'
    },
    customer: {
      customer_id: 'CW001',
      name: 'Ravi Kumar',
      phone: '9000000001',
      flat_or_address: 'A-101 Secret Flat',
      notes: 'Internal owner note',
      report_token_hash: 'SECRET_TOKEN_HASH',
      start_date: '2026-11-01',
      end_date: '',
      active: 'Y'
    },
    vehicles: [
      { vehicle_id: 'V001', customer_id: 'CW001', type: 'car', number_plate: 'TS09EA4521', model: 'Swift', colour: 'White', active: 'Y' }
    ],
    washes: [
      { wash_id: 'W1', vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'W1', worker_name: 'Ramesh', washed_at: '2026-12-05T07:30:00+05:30', photo_file_id: 'DRIVE_SECRET_ID', photo_deleted: 'N', source: 'app' }
    ],
    invoices: [
      {
        invoice_ref: 'CW001-1126',
        customer_id: 'CW001',
        month: '2026-11',
        amount_due: 400.14,
        created_at: '2026-12-01T06:00:00+05:30',
        line_items_json: JSON.stringify({ version: 1, lines: [{ vehicle_ids: ['V001'], label: '1 Car', amount: 400 }], flags: ['PAISE_REUSED'] })
      }
    ],
    payments: []
  });

  const forbiddenKeys = new Set([
    'phone', 'flat_or_address', 'notes', 'worker_id', 'worker_name',
    'photo_file_id', 'report_token_hash', 'pin_hash', 'owner_pin_hash', 'flags'
  ]);
  const walk = (node) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        assert.equal(forbiddenKeys.has(k), false, `Forbidden key found: ${k}`);
        assert.equal(k.includes('_hash'), false, `Hash key found: ${k}`);
        walk(node[k]);
      }
    }
  };
  walk(report);

  const raw = JSON.stringify(report);
  assert.equal(raw.includes('9000000001'), false);
  assert.equal(raw.includes('Secret Flat'), false);
  assert.equal(raw.includes('Internal owner note'), false);
  assert.equal(raw.includes('DRIVE_SECRET_ID'), false);
  assert.equal(raw.includes('Ramesh'), false);
  assert.equal(raw.includes('PAISE_REUSED'), false);
  assert.equal(raw.includes('_hash'), false);
  assert.equal(report.contact.whatsapp_number_digits, '919876543210');
  assert.equal(report.pay.enabled, true);
  assert.equal(report.pay.vpa, 'anil@upi');
});

test('web/r/pay.js pure helpers & web/shared/upi.js buildUpiUri', () => {
  const pay = loadPayHelpers();
  const upi = loadUpiHelper();

  const target = pay.chooseDefaultPayTarget({
    total_balance: 750.25,
    open_invoices: [
      { invoice_ref: 'CW014-1125', balance: 400.14 },
      { invoice_ref: 'CW014-1225', balance: 350.11 }
    ]
  });
  assert.deepEqual(target, { amount: 400.14, ref: 'CW014-1125' });
  assert.equal(pay.chooseDefaultPayTarget({ total_balance: 0, open_invoices: [] }), null);

  assert.equal(
    pay.buildWhatsappPaidMessage(400.14, 'CW014-1125'),
    'Paid \u20B9400.14 for CW014-1125'
  );
  assert.equal(
    pay.buildWhatsappPaidMessage(400, 'CW014-1125'),
    'Paid \u20B9400.00 for CW014-1125'
  );

  assert.equal(pay.isMobileDevice('Mozilla/5.0 (Linux; Android 13; Mobile)', () => ({ matches: false })), true);
  assert.equal(pay.isMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', () => ({ matches: false })), true);
  assert.equal(pay.isMobileDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', () => ({ matches: false })), false);
  assert.equal(pay.isMobileDevice('Mozilla/5.0 (X11; Linux x86_64)', () => ({ matches: true })), true);

  const uri = upi.buildUpiUri({ vpa: 'owner@okaxis', name: 'Anil Kumar', amount: 400.1, ref: 'CW014-1125' });
  assert.ok(uri.startsWith('upi://pay?'));
  assert.ok(uri.includes('am=400.10'));
  assert.ok(uri.includes('tn=CW014-1125'));
  assert.ok(uri.includes('pn=Anil%20Kumar'));
  assert.ok(uri.includes('cu=INR'));
});

test('buildCalendar & shapeReport support logging_started_on (D-58)', () => {
  const R = loadReportCore();
  const vehicles = [{ vehicle_id: 'V1', customer_id: 'C1', number_plate: 'TS09EA1111', type: 'car', active: 'Y' }];

  // 1. Customer started before logging_started_on; wash before logging_started_on still shows washed
  const cal1 = R.buildCalendar({
    month: '2026-12',
    today: '2026-12-10',
    loggingStartedOn: '2026-12-06',
    customer: { customer_id: 'C1', start_date: '2026-12-03', end_date: '' },
    vehicles,
    washes: [{ wash_id: 'W1', vehicle_id: 'V1', customer_id: 'C1', washed_at: '2026-12-04T07:00:00+05:30', photo_file_id: 'F1', photo_deleted: 'N', source: 'app' }],
    retentionDays: 90
  });
  const days1 = cal1.vehicles[0].days;
  assert.equal(days1[0].state, 'not_active'); // Dec 1 (< start_date Dec 3)
  assert.equal(days1[1].state, 'not_active'); // Dec 2 (< start_date Dec 3)
  assert.equal(days1[2].state, 'not_recorded'); // Dec 3 (>= start_date, < logging_started_on Dec 6, no wash)
  assert.equal(days1[3].state, 'washed'); // Dec 4 (wash before logging_started_on stays washed)
  assert.equal(days1[4].state, 'not_recorded'); // Dec 5 (< logging_started_on Dec 6)
  assert.equal(days1[5].state, 'not_washed'); // Dec 6 (= logging_started_on)
  assert.equal(days1[9].state, 'not_washed'); // Dec 10 (= today)
  assert.equal(days1[10].state, 'future'); // Dec 11 (> today)

  // Summary counts days from max(start_date, logging_started_on) up to today (plus any pre-date wash if present)
  const nonRecordedCount = days1.filter((d) => d.state === 'not_recorded').length;
  assert.equal(nonRecordedCount, 2); // Dec 3 and Dec 5

  // 2. Customer started AFTER logging_started_on -> days before start_date are not_active, not not_recorded
  const cal2 = R.buildCalendar({
    month: '2026-12',
    today: '2026-12-10',
    loggingStartedOn: '2026-12-02',
    customer: { customer_id: 'C1', start_date: '2026-12-05', end_date: '' },
    vehicles,
    washes: [],
    retentionDays: 90
  });
  const days2 = cal2.vehicles[0].days;
  assert.equal(days2[0].state, 'not_active'); // Dec 1
  assert.equal(days2[2].state, 'not_active'); // Dec 3 (after logging_started_on, before start_date)
  assert.equal(days2[4].state, 'not_washed'); // Dec 5

  // 3. Month boundary: previous month (Nov) when logging_started_on = Dec 5 -> all active Nov days are not_recorded
  const calNov = R.buildCalendar({
    month: '2026-11',
    today: '2026-12-10',
    loggingStartedOn: '2026-12-05',
    customer: { customer_id: 'C1', start_date: '2026-11-01', end_date: '' },
    vehicles,
    washes: [],
    retentionDays: 90
  });
  assert.equal(calNov.vehicles[0].days.every((d) => d.state === 'not_recorded'), true);

  // 4. Blank logging_started_on -> identical to pre-D-58 behavior + shapeReport includes logging_started_on string
  const shapedBlank = R.shapeReport({
    asOf: '2026-12-10 08:00 IST',
    today: '2026-12-10',
    month: '2026-12',
    settings: { business_name: 'Test', owner_name: 'Owner', logging_started_on: '' },
    customer: { customer_id: 'C1', name: 'Test Cust', start_date: '2026-12-01' },
    vehicles,
    washes: [],
    invoices: [],
    payments: []
  });
  assert.equal(shapedBlank.logging_started_on, '');
  assert.equal(shapedBlank.calendar.vehicles[0].days[0].state, 'not_washed');

  const shapedSet = R.shapeReport({
    asOf: '2026-12-10 08:00 IST',
    today: '2026-12-10',
    month: '2026-12',
    settings: { business_name: 'Test', owner_name: 'Owner', logging_started_on: '2026-12-06' },
    customer: { customer_id: 'C1', name: 'Test Cust', start_date: '2026-12-01' },
    vehicles,
    washes: [],
    invoices: [],
    payments: []
  });
  assert.equal(shapedSet.logging_started_on, '2026-12-06');
  assert.equal(shapedSet.calendar.vehicles[0].days[0].state, 'not_recorded');
});

test('previewInvoices base amounts match BillingCore.generateInvoices on golden set (D-59)', () => {
  const R = loadReportCore();
  const customers = parseCsv('tests/fixtures/customers.csv');
  const vehicles = parseCsv('tests/fixtures/vehicles.csv').map((v) => ({ ...v, active: 'Y' }));
  const plans = [
    { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
    { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' }
  ];
  const prevOut = R.buildInvoicePreviewFromRun(
    R.generateInvoices({ customers, vehicles, plans, existingInvoices: [], settings: { invoice_prefix: 'CW' }, month: '2026-11', now: '2026-12-01T06:00:00+05:30' }),
    customers,
    '2026-11'
  );
  const runOut = R.generateInvoices({
    customers, vehicles, plans, existingInvoices: [], settings: { invoice_prefix: 'CW' }, month: '2026-11', now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(prevOut.totals.customer_count, runOut.newInvoices.length);
  assert.ok(prevOut.note && prevOut.note.toLowerCase().includes('paise'));
  for (let i = 0; i < runOut.newInvoices.length; i++) {
    assert.equal(Math.floor(prevOut.rows[i].amount_due_indicative), Math.floor(runOut.newInvoices[i].amount_due));
  }
});
