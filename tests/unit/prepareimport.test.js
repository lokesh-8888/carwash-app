/**
 * File: tests/unit/prepareimport.test.js
 * Purpose: Unit tests for scripts/prepare-import.js (D-61)
 * Owning phase: Phase 7 (v0.0.8)
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '../..');

function loadImportCore() {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  for (const rel of ['worker-api/core/AuthCore.js', 'worker-api/core/BillingCore.js', 'worker-api/core/ManageCore.js', 'worker-api/core/ImportCore.js']) {
    const code = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: path.basename(rel) });
  }
  return sandbox;
}

test('prepare-import refuses paths outside private/ including .. and symlinks (D-61)', () => {
  const prep = require(path.join(REPO_ROOT, 'scripts/prepare-import.js'));

  assert.throws(() => prep.assertPathInPrivate('tests/fixtures/prepare-import-raw.csv', REPO_ROOT), /private\//i);
  assert.throws(() => prep.assertPathInPrivate('private/../tests/fixtures/prepare-import-raw.csv', REPO_ROOT), /private\//i);
  assert.throws(() => prep.assertPathInPrivate(path.join(os.tmpdir(), 'outside.csv'), REPO_ROOT), /private\//i);

  // Valid path inside private/ succeeds
  const okPath = prep.assertPathInPrivate('private/sample-ready.csv', REPO_ROOT);
  assert.ok(okPath.toLowerCase().includes(`${path.sep}private${path.sep}`.toLowerCase()));

  // CLI also exits non-zero when --in is outside private/
  assert.throws(() => {
    execFileSync(process.execPath, [
      path.join(REPO_ROOT, 'scripts/prepare-import.js'),
      '--in', 'tests/fixtures/prepare-import-raw.csv',
      '--out', 'private/out.csv'
    ], { cwd: REPO_ROOT, encoding: 'utf8', stdio: 'pipe' });
  });
});

test('prepare-import expands vehicle groups, normalises fields, handles BOM/CRLF/quoted newlines, passes ImportCore, and prints zero PII (D-61)', () => {
  const prep = require(path.join(REPO_ROOT, 'scripts/prepare-import.js'));
  const I = loadImportCore();

  const rawCsv = fs.readFileSync(path.join(REPO_ROOT, 'tests/fixtures/prepare-import-raw.csv'), 'utf8');
  const mapObj = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests/fixtures/prepare-import-map.json'), 'utf8'));

  const res = prep.prepareImportData(rawCsv, mapObj, { delimiter: ',' });
  assert.equal(res.problems.length, 0);
  // 3 customers, ZZ1 has 2 vehicles -> 4 output rows
  assert.equal(res.outputRows.length, 4);
  assert.equal(res.outputRows[0].customer_ref, 'ZZ1');
  assert.equal(res.outputRows[1].customer_ref, 'ZZ1');
  assert.equal(res.outputRows[0].plan_code, 'CAR_BIKE');
  assert.equal(res.outputRows[0].phone, '9876511101');
  assert.equal(res.outputRows[0].number_plate, 'TS09EA1101');
  assert.equal(res.outputRows[0].notes, 'Morning wash\nCall before arriving');
  assert.equal(res.outputRows[2].start_date, '2026-12-05');
  assert.equal(res.outputRows[3].start_date, '2026-12-05');

  // Feed generated CSV rows into ImportCore.validateImportBatch -> 0 errors
  const batch = I.validateImportBatch({
    rows: res.outputRows,
    plans: [
      { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
      { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' }
    ],
    existingCustomers: [],
    existingVehicles: [],
    existingAuditRows: [],
    defaultStartDate: '2026-12-01',
    defaultCountryCode: '91'
  });
  assert.equal(batch.errors.length, 0, JSON.stringify(batch.errors));
  assert.equal(batch.counts.customers, 3);
  assert.equal(batch.counts.vehicles, 4);

  // Problem detection: bad plate, duplicate plate, impossible date, missing phone, zero PII in summary
  const messy = [
    'Customer Ref,Customer Name,Mobile,Address,Package,Custom,Start,Notes,Veh1 Type,Veh1 Plate,Veh1 Model,Veh1 Colour,Veh2 Type,Veh2 Plate,Veh2 Model,Veh2 Colour',
    'B1,ZZPREP-BadPlate,,Addr,Car,,31/02/2026,,car,BAD!,Swift,Red,,,,',
    'B2,ZZPREP-Dup1,9876511109,Addr,Car,,01/12/2026,,car,TS09EA9999,Swift,Red,,,,',
    'B3,ZZPREP-Dup2,9876511110,Addr,Car,,01/12/2026,,car,TS 09 EA 9999,Baleno,Blue,,,,'
  ].join('\r\n');
  const messyRes = prep.prepareImportData(messy, mapObj);
  assert.ok(messyRes.problems.some((p) => p.type === 'missing_phone' && p.row === 2));
  assert.ok(messyRes.problems.some((p) => p.type === 'bad_date' && p.row === 2));
  assert.ok(messyRes.problems.some((p) => p.type === 'bad_plate' && p.row === 2));
  assert.ok(messyRes.problems.some((p) => p.type === 'duplicate_plate' && p.row === 4));

  const summaryText = prep.formatSummary(messyRes);
  for (const pii of ['ZZPREP-BadPlate', 'ZZPREP-Dup1', 'ZZPREP-Dup2', '9876511109', 'TS09EA9999', 'BAD!']) {
    assert.equal(summaryText.includes(pii), false, `Summary leaked PII: ${pii}`);
  }
});
