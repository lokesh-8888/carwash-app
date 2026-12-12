/**
 * File: tests/unit/integritycore.test.js
 * Purpose: Unit tests for IntegrityCore.gs and GoLive verdict logic (D-51, D-55)
 * Owning phase: Phase 6b (v0.0.7)
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadIntegrityStack() {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  for (const rel of [
    '../../apps-script/AuthCore.gs',
    '../../apps-script/BillingCore.gs',
    '../../apps-script/IntegrityCore.gs'
  ]) {
    const code = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: path.basename(rel) });
  }
  return sandbox;
}

function makeCleanData() {
  return {
    today: '2026-12-08',
    settings: [{ owner_slug: 'test1', business_name: 'Clean Wash' }],
    plans: [{ plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' }],
    customers: [
      { customer_id: 'CW001', name: 'Ravi Kumar', phone: '9000000001', active: 'Y', start_date: '2026-11-01', end_date: '' },
      { customer_id: 'CW006', name: 'Anitha Naidu', phone: '9000000006', active: 'N', start_date: '2026-10-01', end_date: '2026-11-30' }
    ],
    vehicles: [
      { vehicle_id: 'V001', customer_id: 'CW001', type: 'car', number_plate: 'TS09EA4521', active: 'Y' }
    ],
    workers: [
      { worker_id: 'W1', name: 'Ramesh', active: 'Y' }
    ],
    washes: [
      { wash_id: 'WSH1', vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'W1', washed_at: '2026-12-08T08:00:00+05:30' }
    ],
    invoices: [
      {
        invoice_ref: 'CW001-1126',
        customer_id: 'CW001',
        month: '2026-11',
        line_items_json: '{"version":1,"lines":[{"price":400}],"flags":[]}',
        amount_due: 400.01,
        created_at: '2026-12-01T05:00:00Z',
        sent_at: '',
        status: 'Paid',
        amount_received: 400.01,
        balance: 0,
        days_overdue: 0
      }
    ],
    payments: [
      { payment_id: 'PAY1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 400.01, paid_on: '2026-12-02', mode: 'UPI', utr: 'UTR1001', reverses_payment_id: '' }
    ]
  };
}

test('IntegrityCore passes clean golden-style data with zero PII in output', () => {
  const I = loadIntegrityStack();
  const clean = makeCleanData();
  const res = I.runIntegrityChecks(clean);
  assert.equal(res.errors.length, 0, JSON.stringify(res.errors));
  assert.equal(res.warnings.length, 0, JSON.stringify(res.warnings));
  const raw = JSON.stringify(res);
  assert.equal(raw.includes('Ravi Kumar'), false);
  assert.equal(raw.includes('Anitha Naidu'), false);
  assert.equal(raw.includes('9000000001'), false);
  assert.equal(raw.includes('TS09EA4521'), false);
});

test('IntegrityCore detects duplicate IDs, orphans, duplicate UTR, reversal bugs, invoice drift, duplicate plates, blank end_date, bad JSON, and settings count', () => {
  const I = loadIntegrityStack();

  // 1. Duplicate IDs across tables
  let d = makeCleanData();
  d.customers.push({ customer_id: 'CW001', name: 'Secret Name', phone: '9888888888', active: 'Y', end_date: '' });
  d.vehicles.push({ vehicle_id: 'V001', customer_id: 'CW001', number_plate: 'TS09ZZ9999', active: 'Y' });
  d.workers.push({ worker_id: 'W1', name: 'DupWorker', active: 'Y' });
  d.plans.push({ plan_code: 'CAR', label: 'Dup', price: 400, active: 'Y' });
  d.washes.push({ wash_id: 'WSH1', vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'W1' });
  d.payments.push({ payment_id: 'PAY1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 10, utr: 'UTR9999' });
  d.invoices.push({
    invoice_ref: 'CW001-1126', customer_id: 'CW001', month: '2026-11',
    line_items_json: '{}', amount_due: 100, status: 'Unpaid', amount_received: 0, balance: 100, days_overdue: 0
  });
  let r = I.runIntegrityChecks(d);
  assert.ok(r.errors.some((e) => e.check === 'duplicate_id' && e.id === 'CW001'));
  assert.ok(r.errors.some((e) => e.check === 'duplicate_id' && e.id === 'V001'));
  assert.ok(r.errors.some((e) => e.check === 'duplicate_id' && e.id === 'W1'));
  assert.ok(r.errors.some((e) => e.check === 'duplicate_id' && e.id === 'CAR'));
  assert.ok(r.errors.some((e) => e.check === 'duplicate_id' && e.id === 'WSH1'));
  assert.ok(r.errors.some((e) => e.check === 'duplicate_id' && e.id === 'PAY1'));
  assert.ok(r.errors.some((e) => e.check === 'duplicate_id' && e.id === 'CW001-1126'));
  // Ensure PII from duplicate row is never emitted
  assert.equal(JSON.stringify(r).includes('Secret Name'), false);
  assert.equal(JSON.stringify(r).includes('TS09ZZ9999'), false);

  // 2. Orphans (vehicle->customer, wash->veh/cust/worker, invoice->cust, payment->cust/ref)
  d = makeCleanData();
  d.vehicles.push({ vehicle_id: 'V999', customer_id: 'NOPE_C', number_plate: 'TS09OR0001' });
  d.washes.push({ wash_id: 'WSH_ORPH', vehicle_id: 'NOPE_V', customer_id: 'NOPE_C2', worker_id: 'NOPE_W' });
  d.invoices.push({ invoice_ref: 'NOPE-1126', customer_id: 'NOPE_C3', line_items_json: '{}', amount_due: 100, status: 'Unpaid', amount_received: 0, balance: 100, days_overdue: 0 });
  d.payments.push({ payment_id: 'PAY_ORPH', customer_id: 'NOPE_C4', invoice_ref: 'NOPE_INV', amount: 10, utr: '' });
  r = I.runIntegrityChecks(d);
  assert.ok(r.errors.some((e) => e.check === 'orphan_vehicle' && e.id === 'V999'));
  assert.ok(r.errors.some((e) => e.check === 'orphan_wash' && e.id === 'WSH_ORPH'));
  assert.ok(r.errors.some((e) => e.check === 'orphan_invoice' && e.id === 'NOPE-1126'));
  assert.ok(r.errors.some((e) => e.check === 'orphan_payment' && e.id === 'PAY_ORPH'));

  // 3. Duplicate non-reversal UTR (case-insensitive)
  d = makeCleanData();
  d.payments.push({ payment_id: 'PAY2', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 10, utr: 'utr1001', reverses_payment_id: '' });
  r = I.runIntegrityChecks(d);
  assert.ok(r.errors.some((e) => e.check === 'duplicate_utr' && e.id === 'PAY2'));

  // 4. Bad reversal (wrong negative amount + reversed twice)
  d = makeCleanData();
  d.payments.push({ payment_id: 'REV1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: -200, reverses_payment_id: 'PAY1' });
  d.payments.push({ payment_id: 'REV2', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: -400.01, reverses_payment_id: 'PAY1' });
  r = I.runIntegrityChecks(d);
  assert.ok(r.errors.some((e) => e.check === 'reversal_amount_mismatch' && e.id === 'REV1'));
  assert.ok(r.errors.some((e) => e.check === 'duplicate_reversal' && e.id === 'PAY1'));

  // 5. Derived invoice mismatch
  d = makeCleanData();
  d.invoices[0].status = 'Unpaid';
  r = I.runIntegrityChecks(d);
  assert.ok(r.errors.some((e) => e.check === 'invoice_derived_mismatch' && e.id === 'CW001-1126'));

  // 6. Duplicate plate, inactive missing end_date, unparseable JSON, bad settings count
  d = makeCleanData();
  d.vehicles.push({ vehicle_id: 'V002', customer_id: 'CW006', number_plate: 'ts-09 ea 4521' });
  d.customers[1].end_date = '';
  d.invoices[0].line_items_json = '{bad-json';
  d.settings = [];
  r = I.runIntegrityChecks(d);
  assert.ok(r.errors.some((e) => e.check === 'duplicate_plate' && e.id === 'V002'));
  assert.ok(r.errors.some((e) => e.check === 'inactive_missing_end_date' && e.id === 'CW006'));
  assert.ok(r.errors.some((e) => e.check === 'invalid_line_items_json' && e.id === 'CW001-1126'));
  assert.ok(r.errors.some((e) => e.check === 'settings_row_count'));

  // 7. OWNER wash and re-recorded UTR after reversal pass cleanly
  d = makeCleanData();
  d.washes.push({ wash_id: 'WA2', vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'OWNER' });
  d.payments.push({ payment_id: 'REV1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: -400.01, utr: '', reverses_payment_id: 'PAY1' });
  d.payments.push({ payment_id: 'PAY2', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 400.01, utr: 'UTR1001', reverses_payment_id: '' });
  r = I.runIntegrityChecks(d);
  assert.equal(r.errors.length, 0);
});

test('evaluateGoLiveChecks handles READY vs NOT READY failure combinations (D-55)', () => {
  const I = loadIntegrityStack();
  const nowMs = Date.parse('2026-12-08T10:00:00Z');
  const readyCtx = {
    env: 'prod',
    nowMs,
    ownerSlug: 'real-wash-1',
    businessName: 'Sri Ganesh Car Wash',
    ownerVpa: 'owner@bank',
    whatsappNumber: '9876543210',
    firstBillingMonth: '2026-12',
    retentionDays: 90,
    hasOwnerPinHash: true,
    ownerPinMatchesTestPin: false,
    activeWorkerHasTestPin: false,
    hasSampleCustomer: false,
    hasSeedAuditRow: false,
    hasAllManagedTriggers: true,
    lastBackupAt: '2026-12-07T03:00:00Z',
    hasBackupFile: true,
    hasSalt: true,
    hasSigningSecret: true,
    lastIntegrityAt: '2026-12-08T08:00:00Z',
    lastIntegrityErrors: 0,
    loggingStartedOn: '2026-12-01',
    reminderTemplate: 'Hi {name} {link}',
    welcomeTemplate: 'Welcome {name} {link}',
    workerLanguage: 'te'
  };

  const okRes = I.evaluateGoLiveChecks(readyCtx);
  assert.equal(okRes.ready, true);
  assert.equal(okRes.verdict, 'READY');
  assert.equal(okRes.failures.length, 0);
  assert.ok(okRes.reminder.includes('real-wash-1'));

  // Blank logging_started_on emits WARN (NOT FAIL), keeping ready === true
  const warnRes = I.evaluateGoLiveChecks({ ...readyCtx, loggingStartedOn: '' });
  assert.equal(warnRes.ready, true);
  assert.ok(warnRes.checks.some((c) => c.check === 'logging_started_on_blank' && c.status === 'WARN'));

  const badRes = I.evaluateGoLiveChecks({
    ...readyCtx,
    env: 'test',
    businessName: 'Your Car Wash',
    ownerPinMatchesTestPin: true,
    activeWorkerHasTestPin: true,
    hasSampleCustomer: true,
    hasSeedAuditRow: true,
    firstBillingMonth: '',
    lastBackupAt: '2026-11-01T00:00:00Z',
    lastIntegrityErrors: 2,
    reminderTemplate: '',
    welcomeTemplate: '',
    workerLanguage: 'fr'
  });
  assert.equal(badRes.ready, false);
  assert.match(badRes.verdict, /^NOT READY: \d+ failures$/);
  assert.ok(badRes.failures.includes('env_is_test'));
  assert.ok(badRes.failures.includes('business_name_default'));
  assert.ok(badRes.failures.includes('owner_pin_is_test_pin'));
  assert.ok(badRes.failures.includes('worker_pin_is_test_pin'));
  assert.ok(badRes.failures.includes('sample_customers_present'));
  assert.ok(badRes.failures.includes('seed_audit_row_present'));
  assert.ok(badRes.failures.includes('first_billing_month_blank'));
  assert.ok(badRes.failures.includes('backup_missing_or_stale'));
  assert.ok(badRes.failures.includes('integrity_check_stale_or_failed'));
  assert.ok(badRes.failures.includes('reminder_template_blank'));
  assert.ok(badRes.failures.includes('welcome_template_blank'));
  assert.ok(badRes.failures.includes('worker_language_invalid'));
});
