/**
 * File: tests/unit/importcore.test.js
 * Purpose: Unit tests for ImportCore.js, welcome template, and first_billing_month (D-43, D-44, D-45)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Pure unit tests only; fake ZZIMPORT- data only.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadImportStack() {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  const files = [
    '../../worker-api/core/AuthCore.js',
    '../../worker-api/core/BillingCore.js',
    '../../worker-api/core/ManageCore.js',
    '../../worker-api/core/ImportCore.js'
  ];
  for (const rel of files) {
    const code = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: path.basename(rel) });
  }
  return sandbox;
}

function parseSimpleCsvObjects(relPath) {
  const raw = fs.readFileSync(path.resolve(__dirname, '../../', relPath), 'utf8').trim();
  const lines = raw.split(/\r?\n/);
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const cols = line.split(',');
    const obj = {};
    headers.forEach((h, i) => { obj[h] = cols[i] !== undefined ? cols[i] : ''; });
    return obj;
  });
}

const PLANS = [
  { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
  { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' },
  { plan_code: 'BIKE', label: '1 Bike', price: '', active: 'N' }
];

test('parseImportDate handles YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY (day-first), and rejects impossible dates', () => {
  const I = loadImportStack();
  assert.equal(I.parseImportDate('2026-12-05'), '2026-12-05');
  assert.equal(I.parseImportDate('03/04/2026'), '2026-04-03'); // 3 April, day-first
  assert.equal(I.parseImportDate('15-11-2026'), '2026-11-15');
  assert.equal(I.parseImportDate('29/02/2024'), '2024-02-29'); // leap year valid

  assert.throws(() => I.parseImportDate('31/02/2026'), /BAD_REQUEST/);
  assert.throws(() => I.parseImportDate('29/02/2026'), /BAD_REQUEST/);
  assert.throws(() => I.parseImportDate('2026-13-01'), /BAD_REQUEST/);
});

test('validateImportBatch succeeds on import-sample.csv with grouping, blank refs, defaultStartDate, warnings, and no PII in audit summary', () => {
  const I = loadImportStack();
  const rows = parseSimpleCsvObjects('tests/fixtures/import-sample.csv');

  const res = I.validateImportBatch({
    rows,
    defaultStartDate: '2026-12-01',
    plans: PLANS,
    existingCustomers: [
      { customer_id: 'CW001', name: 'Ravi Kumar', phone: '9000000001' }
    ],
    existingVehicles: [
      { vehicle_id: 'V001', customer_id: 'CW001', number_plate: 'TS09EA4521' }
    ],
    settings: { invoice_prefix: 'CW', default_country_code: '91' },
    today: '2026-12-08'
  });

  assert.equal(res.errors.length, 0);
  assert.equal(res.counts.customers, 7);
  assert.equal(res.counts.vehicles, 12);
  // Warnings: Charan missing phone + Gopal start_date 10/12/2026 in future
  assert.ok(res.warnings.some((w) => w.field === 'phone'));
  assert.ok(res.warnings.some((w) => w.field === 'start_date'));

  // Preview date formatting check ("3 Apr 2026" or "03 Apr 2026" -> prompt says "15 Nov 2026")
  const divyaPrev = res.preview.find((p) => p.customer.indexOf('Divya') !== -1);
  assert.equal(divyaPrev.start_label, '3 Apr 2026');

  // Audit detail contains NO names or phones
  const auditDetail = I.buildImportAuditDetail(res.importKey, res.counts);
  assert.equal(auditDetail.includes('Aarav'), false);
  assert.equal(auditDetail.includes('9876543101'), false);
  assert.equal(auditDetail.includes(res.importKey), true);

  // importKey deterministic and sensitive to any cell change
  const resSame = I.validateImportBatch({
    rows,
    defaultStartDate: '2026-12-01',
    plans: PLANS,
    existingCustomers: [{ customer_id: 'CW001', name: 'Ravi Kumar', phone: '9000000001' }],
    existingVehicles: [{ vehicle_id: 'V001', customer_id: 'CW001', number_plate: 'TS09EA4521' }],
    settings: { invoice_prefix: 'CW', default_country_code: '91' },
    today: '2026-12-08'
  });
  assert.equal(resSame.importKey, res.importKey);

  const mutated = rows.map((r) => ({ ...r }));
  mutated[0].colour = 'Black';
  const resMut = I.validateImportBatch({
    rows: mutated,
    defaultStartDate: '2026-12-01',
    plans: PLANS,
    existingCustomers: [],
    existingVehicles: [],
    settings: { invoice_prefix: 'CW', default_country_code: '91' },
    today: '2026-12-08'
  });
  assert.notEqual(resMut.importKey, res.importKey);
});

test('validateImportBatch catches all errors in import-bad.csv, existing plates, inactive plan, 10-veh limit, 700-row limit, custom_price bounds, and duplicate name+phone warning', () => {
  const I = loadImportStack();
  const badRows = parseSimpleCsvObjects('tests/fixtures/import-bad.csv');

  const resBad = I.validateImportBatch({
    rows: badRows,
    defaultStartDate: '2026-12-01',
    plans: PLANS,
    existingCustomers: [],
    existingVehicles: [],
    settings: { invoice_prefix: 'CW', default_country_code: '91' },
    today: '2026-12-08'
  });
  assert.ok(resBad.errors.length >= 9);

  // Existing plate + inactive plan + duplicate name+phone warning
  const resMix = I.validateImportBatch({
    rows: [
      { customer_ref: 'X1', name: 'ZZIMPORT-InactPlan', phone: '9876543999', plan_code: 'BIKE', start_date: '2026-12-01', vehicle_type: 'bike', number_plate: 'TS09IN0001' },
      { customer_ref: 'X2', name: 'Ravi Kumar', phone: '9000000001', plan_code: 'CAR', start_date: '2026-12-01', vehicle_type: 'car', number_plate: 'TS09EA4521' }
    ],
    defaultStartDate: '',
    plans: PLANS,
    existingCustomers: [{ customer_id: 'CW001', name: 'Ravi Kumar', phone: '9000000001' }],
    existingVehicles: [{ vehicle_id: 'V001', customer_id: 'CW001', number_plate: 'TS09EA4521' }],
    settings: { invoice_prefix: 'CW', default_country_code: '91' },
    today: '2026-12-08'
  });
  assert.ok(resMix.errors.some((e) => e.field === 'plan_code'));
  assert.ok(resMix.errors.some((e) => e.field === 'number_plate' && e.message.includes('Ravi Kumar')));
  assert.ok(resMix.warnings.some((w) => w.field === 'name'));

  // 11 vehicles for 1 customer -> error
  const eleven = Array.from({ length: 11 }, (_, i) => ({
    customer_ref: 'G1',
    name: i === 0 ? 'ZZIMPORT-Eleven' : '',
    plan_code: i === 0 ? 'CAR' : '',
    start_date: i === 0 ? '2026-12-01' : '',
    vehicle_type: 'car',
    number_plate: 'TS09EL' + String(1000 + i)
  }));
  const res11 = I.validateImportBatch({ rows: eleven, defaultStartDate: '', plans: PLANS, existingCustomers: [], existingVehicles: [], settings: {}, today: '2026-12-08' });
  assert.ok(res11.errors.some((e) => e.message.toLowerCase().includes('10')));

  // > 700 rows -> error
  const over700 = Array.from({ length: 701 }, (_, i) => ({
    customer_ref: '',
    name: 'ZZIMPORT-R' + i,
    plan_code: 'CAR',
    start_date: '2026-12-01',
    vehicle_type: 'car',
    number_plate: 'TS09M' + String(10000 + i)
  }));
  const res701 = I.validateImportBatch({ rows: over700, defaultStartDate: '', plans: PLANS, existingCustomers: [], existingVehicles: [], settings: {}, today: '2026-12-08' });
  assert.ok(res701.errors.some((e) => e.message.includes('700')));

  // custom_price boundary: 100000.01 rejected
  const resPrice = I.validateImportBatch({
    rows: [{ customer_ref: '', name: 'ZZIMPORT-Hi', plan_code: 'CAR', custom_price: '100000.01', start_date: '2026-12-01', vehicle_type: 'car', number_plate: 'TS09HP0001' }],
    defaultStartDate: '', plans: PLANS, existingCustomers: [], existingVehicles: [], settings: {}, today: '2026-12-08'
  });
  assert.ok(resPrice.errors.some((e) => e.field === 'custom_price'));
});

test('ID continuation after CW999, welcome template/message, deriveFollowups ignores welcome, and first_billing_month guard', () => {
  const I = loadImportStack();
  assert.equal(I.nextId('CW', ['CW001', 'CW999'], 3), 'CW1000');

  // Welcome template validation & message
  assert.throws(() => I.validateWelcomeTemplate('Hello {bad_key}'), /BAD_REQUEST/);
  const msg = I.buildWelcomeMessage({
    template: I.DEFAULT_WELCOME_TEMPLATE,
    fields: { name: 'Ravi', business: 'Sunrise Wash', owner_name: 'Anil', link: 'https://x.test/r/?t=abc&o=test1' }
  });
  assert.ok(msg.includes('Ravi') && msg.includes('Sunrise Wash') && msg.includes('https://x.test/r/?t=abc&o=test1'));
  assert.equal(/\{[a-z_]+\}/.test(msg), false);

  // deriveFollowups & latestReminder ignore kind="welcome"
  const folRows = [
    { followup_id: 'WEL1', customer_id: 'CW001', kind: 'welcome', note: 'Welcome sent', next_followup_date: '2026-12-09', created_at: '2026-12-08T10:00:00Z' }
  ];
  assert.equal(I.deriveFollowups(folRows, '2026-12-08').length, 0);
  assert.equal(I.latestReminder(folRows, 'CW001'), null);

  // first_billing_month guard
  assert.equal(I.isMonthBeforeFirstBilling('2026-11', ''), false);
  assert.equal(I.isMonthBeforeFirstBilling('2026-12', '2026-12'), false);
  assert.equal(I.isMonthBeforeFirstBilling('2026-11', '2026-12'), true);

  // validateSettingsPatch accepts welcome_template & first_billing_month, rejects future month
  const pOk = I.validateSettingsPatch({ first_billing_month: '2026-12', welcome_template: 'Hi {name} {link}' }, false, '2026-12-08');
  assert.equal(pOk.first_billing_month, '2026-12');
  assert.throws(() => I.validateSettingsPatch({ first_billing_month: '2027-01' }, false, '2026-12-08'), /BAD_REQUEST/);
  assert.throws(() => I.validateSettingsPatch({ last_backup_at: '2026-12-08' }, false, '2026-12-08'), /BAD_REQUEST/);
});
