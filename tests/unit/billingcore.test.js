/**
 * File: tests/unit/billingcore.test.js
 * Purpose: Unit tests for worker-api/core/BillingCore.js (money, D-7, D-8, D-12, golden set)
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

test('integer paise math avoids floating-point drift', () => {
  assert.equal(B.toPaise(400.14) + B.toPaise(0.01), 40015);
  assert.equal(B.fromPaise(40015), 400.15);
  assert.equal(100 * B.toPaise(0.1), 1000);
  assert.equal(B.fromPaise(100 * B.toPaise(0.1)), 10);
});

test('makeInvoiceRef formats 3-digit and 4-digit customer IDs', () => {
  assert.equal(B.makeInvoiceRef('CW', 'CW001', '2026-11'), 'CW001-1126');
  assert.equal(B.makeInvoiceRef('CW', 'CW014', '2025-11'), 'CW014-1125');
  assert.equal(B.makeInvoiceRef('CW', 'CW1001', '2026-12'), 'CW1001-1226');
});

test('D-7 invoice line model handles bundles, leftovers, custom plans, custom_price, and NO_PRICE', () => {
  const plans = [
    { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
    { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' },
    { plan_code: 'BIKE', label: '1 Bike', price: 200, active: 'Y' },
    { plan_code: 'SUV', label: '1 SUV', price: 600, active: 'Y' }
  ];

  // CAR_BIKE with 2 cars + 1 bike => 1 bundle (500) + 1 leftover CAR (400) = 900
  const vehicles = [
    { vehicle_id: 'V1', customer_id: 'C1', type: 'car', active: 'Y' },
    { vehicle_id: 'V2', customer_id: 'C1', type: 'car', active: 'Y' },
    { vehicle_id: 'V3', customer_id: 'C1', type: 'bike', active: 'Y' },
    { vehicle_id: 'V4', customer_id: 'C2', type: 'bike', active: 'Y' },
    { vehicle_id: 'V5', customer_id: 'C3', type: 'car', active: 'Y' },
    { vehicle_id: 'V6', customer_id: 'C3', type: 'car', active: 'Y' }
  ];

  const r1 = B.buildLines({ customer_id: 'C1', plan_code: 'CAR_BIKE', start_date: '2026-11-01', end_date: '', active: 'Y' }, vehicles, plans, '2026-11');
  assert.equal(r1.totalRupees, 900);
  assert.equal(r1.lines.length, 2);

  // CAR plan on a bike => uses BIKE plan price (200)
  const r2 = B.buildLines({ customer_id: 'C2', plan_code: 'CAR', start_date: '2026-11-01', end_date: '', active: 'Y' }, vehicles, plans, '2026-11');
  assert.equal(r2.totalRupees, 200);

  // custom_price overrides per line (2 cars at 350 each = 700)
  const r3 = B.buildLines({ customer_id: 'C3', plan_code: 'CAR', custom_price: 350, start_date: '2026-11-01', end_date: '', active: 'Y' }, vehicles, plans, '2026-11');
  assert.equal(r3.totalRupees, 700);

  // Missing price (BIKE inactive) -> NO_PRICE flag, no invoice
  const badPlans = plans.map((p) => p.plan_code === 'BIKE' ? { ...p, price: '', active: 'N' } : p);
  const gen = B.generateInvoices({
    customers: [{ customer_id: 'C2', plan_code: 'BIKE', start_date: '2026-11-01', end_date: '', active: 'Y' }],
    vehicles,
    plans: badPlans,
    existingInvoices: [],
    settings: { invoice_prefix: 'CW' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(gen.newInvoices.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(gen.summary.flagged)), [{ customer_id: 'C2', flag: 'NO_PRICE' }]);
});

test('D-8 unique paise allocates 99 unique values for 150 identical-price customers and flags 51 PAISE_REUSED', () => {
  const plans = [{ plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' }];
  const customers = [];
  const vehicles = [];
  for (let i = 1; i <= 150; i++) {
    const cid = 'CW' + String(i).padStart(3, '0');
    customers.push({ customer_id: cid, plan_code: 'CAR', start_date: '2026-11-01', end_date: '', active: 'Y' });
    vehicles.push({ vehicle_id: 'V' + i, customer_id: cid, type: 'car', active: 'Y' });
  }

  const gen1 = B.generateInvoices({
    customers,
    vehicles,
    plans,
    existingInvoices: [],
    settings: { invoice_prefix: 'CW' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(gen1.newInvoices.length, 150);
  assert.equal(gen1.summary.paise_reused, 51);

  const uniquePaise = new Set(gen1.newInvoices.map((inv) => Math.round((inv.amount_due - 400) * 100)));
  assert.equal(uniquePaise.size, 99);
  for (const p of uniquePaise) {
    assert.ok(p >= 1 && p <= 99);
  }

  // Deterministic on repeat
  const gen2 = B.generateInvoices({
    customers,
    vehicles,
    plans,
    existingInvoices: [],
    settings: { invoice_prefix: 'CW' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  assert.deepEqual(gen1.newInvoices.map((i) => i.amount_due), gen2.newInvoices.map((i) => i.amount_due));
});

test('BR-1 snapshot unchanged after Plans price change and idempotent on re-run', () => {
  const plansNov = [{ plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' }];
  const customers = [{ customer_id: 'CW001', plan_code: 'CAR', start_date: '2026-11-01', end_date: '', active: 'Y' }];
  const vehicles = [{ vehicle_id: 'V1', customer_id: 'CW001', type: 'car', active: 'Y' }];

  const first = B.generateInvoices({
    customers, vehicles, plans: plansNov, existingInvoices: [],
    settings: { invoice_prefix: 'CW' }, month: '2026-11', now: '2026-12-01T06:00:00+05:30'
  });
  const plansDec = [{ plan_code: 'CAR', label: '1 Car', price: 450, active: 'Y' }];
  const rerun = B.generateInvoices({
    customers, vehicles, plans: plansDec, existingInvoices: first.newInvoices,
    settings: { invoice_prefix: 'CW' }, month: '2026-11', now: '2026-12-02T06:00:00+05:30'
  });
  assert.equal(rerun.newInvoices.length, 0);
  assert.equal(rerun.summary.skipped_existing, 1);
  assert.equal(Math.floor(first.newInvoices[0].amount_due), 400);
});

test('recomputeCustomer handles unpaid, partial, paid, overpaid, credit absorption, targeted invoice_ref, and reversals', () => {
  const inv1 = { invoice_ref: 'CW001-1126', customer_id: 'CW001', month: '2026-11', amount_due: 400.14, created_at: '2026-12-01T06:00:00+05:30' };
  const inv2 = { invoice_ref: 'CW001-1226', customer_id: 'CW001', month: '2026-12', amount_due: 400.22, created_at: '2027-01-01T06:00:00+05:30' };

  // Unpaid with days_overdue
  const rUnpaid = B.recomputeCustomer([inv1], [], '2026-12-06');
  assert.equal(rUnpaid[0].status, 'Unpaid');
  assert.equal(rUnpaid[0].days_overdue, 5);

  // Partial 200 on 400.14 -> balance 200.14
  const p1 = { payment_id: 'P1', customer_id: 'CW001', invoice_ref: '', amount: 200, marked_at: '2026-12-02T10:00:00+05:30' };
  const rPartial = B.recomputeCustomer([inv1], [p1], '2026-12-06');
  assert.equal(rPartial[0].status, 'Partial');
  assert.equal(rPartial[0].balance, 200.14);

  // Overpaid 500 on 400.14 -> Overpaid, balance -99.86
  const p2 = { payment_id: 'P2', customer_id: 'CW001', invoice_ref: '', amount: 300, marked_at: '2026-12-02T10:00:00+05:30' };
  const rOver = B.recomputeCustomer([inv1], [p1, p2], '2026-12-06');
  assert.equal(rOver[0].status, 'Overpaid');
  assert.equal(rOver[0].balance, -99.86);

  // Credit absorbed by inv2 -> inv1 Paid, inv2 Partial
  const rAbsorbed = B.recomputeCustomer([inv1, inv2], [p1, p2], '2027-01-02');
  assert.equal(rAbsorbed[0].status, 'Paid');
  assert.equal(rAbsorbed[1].status, 'Partial');
  assert.equal(rAbsorbed[1].amount_received, 99.86);

  // Reversal of P2 restores Partial
  const rev2 = { payment_id: 'R2', customer_id: 'CW001', invoice_ref: '', amount: -300, reverses_payment_id: 'P2', marked_at: '2026-12-03T10:00:00+05:30' };
  const rRev = B.recomputeCustomer([inv1], [p1, p2, rev2], '2026-12-06');
  assert.equal(rRev[0].status, 'Partial');
  assert.equal(rRev[0].balance, 200.14);
});

test('validatePayment & buildReversal enforce UTR uniqueness, limits, date, duplicate requestId, and reversal rules', () => {
  const invoices = [{ invoice_ref: 'CW001-1126', customer_id: 'CW001', amount_due: 400.14 }];
  const existing = [{
    payment_id: 'REQ_12345678', customer_id: 'CW001', invoice_ref: 'CW001-1126',
    amount: 400.14, mode: 'UPI', utr: 'UTR123456', paid_on: '2026-12-02'
  }];

  // Duplicate requestId
  const dupReq = B.validatePayment({ customerId: 'CW001', amount: 400.14, mode: 'UPI', requestId: 'REQ_12345678' }, existing, invoices, '2026-12-04');
  assert.equal(dupReq.duplicate, true);

  // Duplicate UTR (case-insensitive, trimmed)
  assert.throws(() => B.validatePayment({ customerId: 'CW001', amount: 100, mode: 'UPI', utr: ' utr123456 ' }, existing, invoices, '2026-12-04'));

  // Future paid_on rejected
  assert.throws(() => B.validatePayment({ customerId: 'CW001', amount: 100, mode: 'cash', paidOn: '2026-12-05' }, existing, invoices, '2026-12-04'));

  // Wrong customer invoice_ref rejected
  assert.throws(() => B.validatePayment({ customerId: 'CW002', amount: 100, mode: 'cash', invoiceRef: 'CW001-1126' }, existing, invoices, '2026-12-04'));

  // Reversal succeeds once, fails second time
  const rev = B.buildReversal(existing[0], existing, 'Wrong entry', '2026-12-04');
  assert.equal(rev.amount, -400.14);
  assert.equal(rev.reverses_payment_id, 'REQ_12345678');
  assert.throws(() => B.buildReversal(existing[0], existing.concat([rev]), 'Again', '2026-12-04'));
});

test('Golden set (Section 7): Nov 2026 invoices + payments + Dec 2026 credit absorption', () => {
  const customers = parseCsv('tests/fixtures/customers.csv');
  const vehicles = parseCsv('tests/fixtures/vehicles.csv').map((v) => ({ ...v, active: 'Y' }));
  const plans = [
    { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
    { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' }
  ];
  const golden = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../tests/fixtures/golden-set.json'), 'utf8'));

  const nov = B.generateInvoices({
    customers, vehicles, plans, existingInvoices: [],
    settings: { invoice_prefix: 'CW' }, month: '2026-11', now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(nov.newInvoices.length, 6);

  const byId = new Map(nov.newInvoices.map((inv) => [inv.customer_id, inv]));
  for (const g of golden.invoices) {
    const inv = byId.get(g.customerId);
    assert.ok(inv, 'Missing invoice for ' + g.customerId);
    assert.equal(inv.invoice_ref, g.invoiceRef);
    assert.equal(Math.floor(inv.amount_due), g.baseAmount);
    const paise = Math.round((inv.amount_due - g.baseAmount) * 100);
    assert.ok(paise >= 1 && paise <= 99);
  }

  // Test payments from golden set
  const payments = [
    { payment_id: 'P1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: byId.get('CW001').amount_due, marked_at: '2026-12-02T10:00:00+05:30' },
    { payment_id: 'P2', customer_id: 'CW002', invoice_ref: 'CW002-1126', amount: 250, marked_at: '2026-12-02T10:01:00+05:30' },
    { payment_id: 'P4', customer_id: 'CW004', invoice_ref: 'CW004-1126', amount: byId.get('CW004').amount_due, marked_at: '2026-12-02T10:02:00+05:30' },
    { payment_id: 'P5', customer_id: 'CW005', invoice_ref: 'CW005-1126', amount: 900, marked_at: '2026-12-02T10:03:00+05:30' }
  ];

  for (const g of golden.invoices) {
    const custInvs = nov.newInvoices.filter((i) => i.customer_id === g.customerId);
    const custPays = payments.filter((p) => p.customer_id === g.customerId);
    const res = B.recomputeCustomer(custInvs, custPays, '2026-12-05');
    assert.equal(res[0].status, g.expectedStatus, 'Status mismatch for ' + g.customerId);
  }

  // December 2026: Anitha (CW006) gets NO Dec invoice; Kiran's credit absorbed
  const dec = B.generateInvoices({
    customers, vehicles, plans, existingInvoices: nov.newInvoices,
    settings: { invoice_prefix: 'CW' }, month: '2026-12', now: '2027-01-01T06:00:00+05:30'
  });
  assert.equal(dec.newInvoices.some((i) => i.customer_id === 'CW006'), false);
  const kiranInvs = nov.newInvoices.concat(dec.newInvoices).filter((i) => i.customer_id === 'CW005');
  const kiranRes = B.recomputeCustomer(kiranInvs, payments.filter((p) => p.customer_id === 'CW005'), '2027-01-02');
  assert.equal(kiranRes[0].status, 'Paid');
  assert.equal(kiranRes[1].status, 'Partial');
});

test('validatePayment allows re-recording UTR of a reversed payment', () => {
  const B = loadBillingCore();
  const existingPayments = [
    { payment_id: 'PAY1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 400, utr: 'UTR999111', reverses_payment_id: '', request_id: 'r1' },
    { payment_id: 'REV1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: -400, utr: '', reverses_payment_id: 'PAY1', request_id: 'r2' }
  ];
  const validated = B.validatePayment(
    { customerId: 'CW001', invoiceRef: 'CW001-1126', amount: 400, mode: 'UPI', utr: 'utr999111', paidOn: '2026-12-01', requestId: 'req_reversal_3' },
    existingPayments,
    [{ invoice_ref: 'CW001-1126', customer_id: 'CW001' }],
    '2026-12-05'
  );
  assert.equal(validated.duplicate, false);
  assert.equal(validated.payment.utr, 'UTR999111');
});

test('generateInvoices respects .01 already taken on an open existing invoice (M07)', () => {
  const B = loadBillingCore();
  const res = B.generateInvoices({
    customers: [{ customer_id: 'CW904', name: 'ZZTEST-Paise', plan_code: 'CAR', custom_price: '', active: 'Y', start_date: '2026-11-01', end_date: '' }],
    vehicles: [{ vehicle_id: 'V5', customer_id: 'CW904', number_plate: 'TS09ZZ5555', type: 'car', active: 'Y' }],
    plans: [{ plan_code: 'CAR', label: 'Car', price: 400, active: 'Y' }],
    existingInvoices: Array.from({ length: 98 }, (_, i) => ({
      invoice_ref: 'CW' + String(i + 1).padStart(3, '0') + '-1126',
      customer_id: 'CW' + String(i + 1).padStart(3, '0'),
      month: '2026-11',
      amount_due: 400 + (i + 2) / 100,
      status: 'Unpaid'
    })),
    settings: { invoice_prefix: 'CW', first_billing_month: '2026-11' },
    month: '2026-11',
    now: '2026-12-01T06:00:00+05:30'
  });
  assert.equal(res.newInvoices.length, 1);
  assert.equal(res.newInvoices[0].amount_due, 400.01);
});
