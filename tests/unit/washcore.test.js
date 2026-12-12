/**
 * File: tests/unit/washcore.test.js
 * Purpose: Unit tests for worker-api/core/WashCore.js (run with node --test)
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Pure unit tests only; never read real clock (pass "now").
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadWashCore() {
  const filePath = path.resolve(__dirname, '../../worker-api/core/WashCore.js');
  const code = fs.readFileSync(filePath, 'utf8');
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'WashCore.js' });
  return sandbox;
}

const W = loadWashCore();

test('istDay handles UTC-to-IST boundary (23:59 and 00:00 IST)', () => {
  // 2026-12-04T18:29:59Z === 2026-12-04 23:59:59 IST
  assert.equal(W.istDay(Date.parse('2026-12-04T18:29:59Z')), '2026-12-04');
  // 2026-12-04T18:30:00Z === 2026-12-05 00:00:00 IST
  assert.equal(W.istDay(Date.parse('2026-12-04T18:30:00Z')), '2026-12-05');
});

test('yesterdayIst handles month boundary and year boundary', () => {
  assert.equal(W.yesterdayIst(Date.parse('2026-12-01T09:00:00+05:30')), '2026-11-30');
  assert.equal(W.yesterdayIst(Date.parse('2026-01-01T00:05:00+05:30')), '2025-12-31');
});

test('isValidWashId enforces 16-64 chars [A-Za-z0-9_-]', () => {
  assert.equal(W.isValidWashId('w_1234567890abcdef'), true);
  assert.equal(W.isValidWashId('short'), false);
  assert.equal(W.isValidWashId('bad chars!1234567890'), false);
  assert.equal(W.isValidWashId('a'.repeat(65)), false);
});

test('resolveWashedAt handles today, future clock, 36h edge, and yesterday late logging', () => {
  const now = Date.parse('2026-12-04T10:00:00+05:30');

  // Valid recent capturedAt
  const ok = W.resolveWashedAt({ day: 'today', capturedAt: '2026-12-04T09:58:00+05:30', now });
  assert.equal(ok.adjusted, false);
  assert.equal(ok.source, 'app');

  // Future > 5 min -> adjusted to now
  const fut = W.resolveWashedAt({ day: 'today', capturedAt: '2026-12-04T10:06:00+05:30', now });
  assert.equal(fut.adjusted, true);

  // Exact 36-hour edge -> still accepted
  const edge36 = W.resolveWashedAt({ day: 'today', capturedAt: '2026-12-02T22:00:00+05:30', now });
  assert.equal(edge36.adjusted, false);

  // Older than 36 hours -> adjusted
  const old = W.resolveWashedAt({ day: 'today', capturedAt: '2026-12-02T21:59:00+05:30', now });
  assert.equal(old.adjusted, true);

  // Yesterday -> yesterday 23:59:00 IST, source = late
  const yest = W.resolveWashedAt({ day: 'yesterday', capturedAt: '2026-12-04T09:59:00+05:30', now });
  assert.equal(yest.washedAt, '2026-12-03T23:59:00+05:30');
  assert.equal(yest.source, 'late');
});

test('decideDuplicate handles NEW, DUPLICATE_ID, ALREADY_WASHED, confirmAgain, and late washes', () => {
  const existing = [
    { wash_id: 'wash_1111111111111111', vehicle_id: 'V001', washed_at: '2026-12-04T07:00:00+05:30' },
    { wash_id: 'wash_2222222222222222', vehicle_id: 'V002', washed_at: '2026-12-03T23:59:00+05:30' }
  ];

  assert.equal(W.decideDuplicate({
    existingWashes: existing, washId: 'wash_3333333333333333', vehicleId: 'V003', dayIst: '2026-12-04', confirmAgain: false
  }).decision, 'NEW');

  assert.equal(W.decideDuplicate({
    existingWashes: existing, washId: 'wash_1111111111111111', vehicleId: 'V003', dayIst: '2026-12-04', confirmAgain: false
  }).decision, 'DUPLICATE_ID');

  const dupVeh = W.decideDuplicate({
    existingWashes: existing, washId: 'wash_4444444444444444', vehicleId: 'V001', dayIst: '2026-12-04', confirmAgain: false
  });
  assert.equal(dupVeh.decision, 'ALREADY_WASHED');
  assert.equal(dupVeh.existingWashedAt, '2026-12-04T07:00:00+05:30');

  assert.equal(W.decideDuplicate({
    existingWashes: existing, washId: 'wash_4444444444444444', vehicleId: 'V001', dayIst: '2026-12-04', confirmAgain: true
  }).decision, 'NEW');

  // Late wash for V002 already washed on 2026-12-03 -> ALREADY_WASHED
  assert.equal(W.decideDuplicate({
    existingWashes: existing, washId: 'wash_5555555555555555', vehicleId: 'V002', dayIst: '2026-12-03', confirmAgain: false
  }).decision, 'ALREADY_WASHED');
});

test('buildTodayList sorts washed last, excludes inactive, protects S-13, and computes my_count', () => {
  const customers = [
    { customer_id: 'CW001', name: 'Ravi Kumar', phone: '9000000001', flat_or_address: 'A-101', active: 'Y' },
    { customer_id: 'CW002', name: 'Lakshmi Devi', phone: '9000000002', flat_or_address: 'A-204', active: 'Y' },
    { customer_id: 'CW006', name: 'Anitha Naidu', phone: '9000000006', flat_or_address: 'C-210', active: 'N' }
  ];
  const vehicles = [
    { vehicle_id: 'V001', customer_id: 'CW001', type: 'car', number_plate: 'TS09EA4521', active: 'Y' },
    { vehicle_id: 'V002', customer_id: 'CW002', type: 'car', number_plate: 'TS08FB1190', active: 'Y' },
    { vehicle_id: 'V003', customer_id: 'CW002', type: 'bike', number_plate: 'TS08GC7734', active: 'N' },
    { vehicle_id: 'V008', customer_id: 'CW006', type: 'car', number_plate: 'TS09MN8890', active: 'Y' }
  ];
  // V001 washed by OTHER worker W2; V002 not washed
  const washesToday = [
    { wash_id: 'w1', vehicle_id: 'V001', worker_id: 'W2', washed_at: '2026-12-04T07:00:00+05:30' }
  ];

  const out = W.buildTodayList({
    vehicles, customers, washesToday, workerId: 'W1', dayIst: '2026-12-04'
  });

  // Only V001 and V002 (V003 inactive vehicle, V008 inactive customer)
  assert.equal(out.vehicles.length, 2);
  // V002 (unwashed) first, V001 (washed by W2) last
  assert.equal(out.vehicles[0].vehicle_id, 'V002');
  assert.equal(out.vehicles[0].washed, false);
  assert.equal(out.vehicles[1].vehicle_id, 'V001');
  assert.equal(out.vehicles[1].washed, true);
  // my_count counts only W1's washes (0)
  assert.equal(out.my_count, 0);
  // S-13: no phone, flat_or_address, or full number_plate
  const json = JSON.stringify(out);
  assert.equal(json.includes('9000000001'), false);
  assert.equal(json.includes('A-101'), false);
  assert.equal(json.includes('TS09EA4521'), false);
  assert.equal(out.vehicles[1].plate_last4, '4521');
});
