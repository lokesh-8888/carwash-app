/**
 * File: tests/unit/pilotcore.test.js
 * Purpose: Unit tests for pure PilotCore.js daily pilot summary (D-60)
 * Owning phase: Phase 7 (v0.0.8)
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadPilotCore() {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  for (const rel of ['../../worker-api/core/ReportCore.js', '../../worker-api/core/PilotCore.js']) {
    const code = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: path.basename(rel) });
  }
  return sandbox;
}

test('buildPilotSummary handles IST day boundaries, late logs, deactivated vehicles, empty days, coverage, cap 50, and zero PII (D-60)', () => {
  const P = loadPilotCore();

  const customers = [
    { customer_id: 'C1', name: 'SECRET_CUST_ONE', phone: '9876500001', start_date: '2026-12-01', end_date: '' },
    { customer_id: 'C2', name: 'SECRET_CUST_TWO', phone: '9876500002', start_date: '2026-12-09', end_date: '' }, // starts on Dec 9
    { customer_id: 'C3', name: 'SECRET_CUST_THREE', phone: '9876500003', start_date: '2026-12-01', end_date: '' }
  ];

  // Build 56 active vehicles for C3 so missed_vehicle_ids tests the 50-item cap
  const vehicles = [
    { vehicle_id: 'V1', customer_id: 'C1', number_plate: 'TS09SECRET01', active: 'Y' },
    { vehicle_id: 'V2', customer_id: 'C1', number_plate: 'TS09SECRET02', active: 'N' }, // deactivated
    { vehicle_id: 'V3', customer_id: 'C2', number_plate: 'TS09SECRET03', active: 'Y' }  // not eligible on Dec 8
  ];
  for (let i = 1; i <= 55; i++) {
    vehicles.push({ vehicle_id: 'VM' + String(i).padStart(2, '0'), customer_id: 'C3', number_plate: 'TS09CAP' + String(i).padStart(4, '0'), active: 'Y' });
  }

  const washes = [
    // Dec 8 IST via UTC boundary: 2026-12-07T18:30:00Z == Dec 8 00:00 IST
    { wash_id: 'W1', vehicle_id: 'V1', customer_id: 'C1', worker_id: 'W1', washed_at: '2026-12-07T18:30:00Z', photo_file_id: 'P1', source: 'app' },
    // Same vehicle washed again on Dec 8 + blank photo
    { wash_id: 'W2', vehicle_id: 'V1', customer_id: 'C1', worker_id: 'W2', washed_at: '2026-12-08T10:00:00+05:30', photo_file_id: '', source: 'app' },
    // Late wash stored on Dec 8 23:59 IST (must count on Dec 8)
    { wash_id: 'W3', vehicle_id: 'V2', customer_id: 'C1', worker_id: 'W1', washed_at: '2026-12-08T23:59:00+05:30', photo_file_id: 'P3', source: 'late' },
    // Dec 9 wash (2026-12-09T01:00+05:30)
    { wash_id: 'W4', vehicle_id: 'V3', customer_id: 'C2', worker_id: 'W2', washed_at: '2026-12-09T01:00:00+05:30', photo_file_id: 'P4', source: 'app' }
  ];

  const out = P.buildPilotSummary({
    days: 3,
    todayYmd: '2026-12-09',
    customers,
    vehicles,
    washes
  });

  assert.equal(out.days.length, 3);
  assert.equal(out.days[0].day, '2026-12-07');
  assert.equal(out.days[0].total_washes, 0);
  assert.equal(out.days[0].active_vehicles, 56); // V1 + 55 VM*
  assert.equal(out.days[0].coverage_percent, 0);

  const dec8 = out.days[1];
  assert.equal(dec8.day, '2026-12-08');
  assert.equal(dec8.total_washes, 3);
  assert.equal(dec8.distinct_vehicles, 2); // V1 and deactivated V2
  assert.equal(dec8.active_vehicles, 56);
  assert.equal(dec8.late_log_count, 1);
  assert.equal(dec8.wash_again_count, 1);
  assert.equal(dec8.blank_photo_count, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(dec8.washes_by_worker)), { W1: 2, W2: 1 });
  // Coverage = 1 active vehicle washed (V1) out of 56 active = 1.8%
  assert.equal(dec8.coverage_percent, 1.8);

  const dec9 = out.days[2];
  assert.equal(dec9.day, '2026-12-09');
  assert.equal(dec9.active_vehicles, 57); // V1 + V3 + 55 VM*
  assert.equal(dec9.distinct_vehicles, 1);

  // Most recent COMPLETE day is Dec 8: 55 VM* missed -> capped at 50
  assert.equal(out.last_complete_day, '2026-12-08');
  assert.equal(out.missed_vehicle_total, 55);
  assert.equal(out.missed_vehicle_ids.length, 50);
  assert.equal(out.missed_vehicle_ids.includes('V1'), false);

  // Deep PII scan: zero names, phones, or plates anywhere in output
  const raw = JSON.stringify(out);
  for (const secret of ['SECRET_CUST_ONE', 'SECRET_CUST_TWO', 'SECRET_CUST_THREE', '9876500001', 'TS09SECRET01', 'TS09CAP0001']) {
    assert.equal(raw.includes(secret), false, `PII leaked: ${secret}`);
  }
});
