/**
 * File: tests/unit/retentioncore.test.js
 * Purpose: Unit tests for RetentionCore.js & windowed Washes reads (D-32, D-39, D-41, D-42, D-46)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Pure unit tests only; never read real clock.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadRetentionStack() {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  const files = [
    '../../worker-api/core/BillingCore.js',
    '../../worker-api/core/DashboardCore.js',
    '../../worker-api/core/ManageCore.js',
    '../../worker-api/core/ReportCore.js',
    '../../worker-api/core/RetentionCore.js'
  ];
  for (const rel of files) {
    const code = fs.readFileSync(path.resolve(__dirname, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: path.basename(rel) });
  }
  return sandbox;
}

test('widenWindowPlan and findWindowStartRow handle margin, empty, all, none, out-of-order, and 150k rows < 500ms', () => {
  const R = loadRetentionStack();
  assert.deepEqual(JSON.parse(JSON.stringify(R.widenWindowPlan())), [45, 120, 400]);

  const winStart = '2026-12-01T00:00:00+05:30';
  const margin = 3 * 86400000;

  // Row exactly at margin (2026-11-28T00:00:00+05:30 = cutoff) -> included
  const atMargin = ['2026-11-27T23:59:59+05:30', '2026-11-28T00:00:00+05:30', '2026-12-05T08:00:00+05:30'];
  const mRes = R.findWindowStartRow(atMargin, winStart, margin);
  assert.equal(mRes.startIndex, 1);
  assert.equal(mRes.rowCount, 2);

  // Empty, all, none, out-of-order
  assert.equal(R.findWindowStartRow([], winStart, margin).rowCount, 0);
  assert.equal(R.findWindowStartRow(['2026-12-01T08:00:00+05:30'], winStart, margin).startIndex, 0);
  assert.equal(R.findWindowStartRow(['2026-11-01T08:00:00+05:30'], winStart, margin).rowCount, 0);

  // 150,000 synthetic rows: 148,500 old + 1,500 recent -> must complete < 500ms
  const big = new Array(150000);
  for (let i = 0; i < 148500; i++) {
    big[i] = '2026-06-01T08:00:00+05:30';
  }
  for (let i = 148500; i < 150000; i++) {
    big[i] = '2026-12-05T08:00:00+05:30';
  }
  const t0 = Date.now();
  const bigRes = R.findWindowStartRow(big, winStart, margin);
  const elapsed = Date.now() - t0;
  assert.equal(bigRes.startIndex, 148500);
  assert.equal(bigRes.rowCount, 1500);
  assert.ok(elapsed < 500, `150k findWindowStartRow took ${elapsed}ms (>= 500ms)`);
});

test('selectCleanupCandidates matches DashboardCore.photoState across date table (89, 90, 91, IST boundaries, out-of-order, deleted, blank)', () => {
  const R = loadRetentionStack();
  const today = '2026-12-08';

  const datePairs = [
    { washed_at: '2026-09-10T08:00:00+05:30', expectedState: 'available' }, // 89d
    { washed_at: '2026-09-09T08:00:00+05:30', expectedState: 'available' }, // 90d
    { washed_at: '2026-09-08T08:00:00+05:30', expectedState: 'removed' },   // 91d
    { washed_at: '2026-09-08T18:29:00.000Z', expectedState: 'available' }, // 2026-09-08 23:59 IST -> 90d? Wait: Sep 8 23:59 IST is Sep 8 (91d!) -> removed!
    { washed_at: '2026-09-08T18:35:00.000Z', expectedState: 'available' }  // 2026-09-09 00:05 IST -> 90d -> available!
  ];
  // Fix 4th item expectedState: 2026-09-08 18:29Z == 2026-09-08 23:59 IST -> age 91 -> removed
  datePairs[3].expectedState = 'removed';

  const rows = datePairs.map((dp, idx) => ({
    rowNumber: idx + 2,
    washed_at: dp.washed_at,
    photo_file_id: 'FILE_' + idx,
    photo_deleted: 'N'
  }));
  // Add blank file id and photo_deleted='Y' rows and a newer row far past cutoff+3d
  rows.push({ rowNumber: 7, washed_at: '2026-09-01T08:00:00+05:30', photo_file_id: '', photo_deleted: 'N' });
  rows.push({ rowNumber: 8, washed_at: '2026-09-01T08:00:00+05:30', photo_file_id: 'FILE_Y', photo_deleted: 'Y' });
  rows.push({ rowNumber: 9, washed_at: '2026-09-15T08:00:00+05:30', photo_file_id: 'FILE_NEW', photo_deleted: 'N' });

  const sel = R.selectCleanupCandidates({
    rows,
    cursor: 2,
    today,
    retentionDays: 90,
    marginDays: 3
  });

  // Only row 4 (Sep 8 IST), row 5 (Sep 8 23:59 IST) should be candidates!
  assert.deepEqual(JSON.parse(JSON.stringify(sel.candidateRowNumbers)), [4, 5]);
  // Verify exact agreement with DashboardCore.photoState for every date row
  for (let i = 0; i < datePairs.length; i++) {
    const pState = R.photoState({
      wash: {
        washed_at: R.reportNormalizeYmd_(datePairs[i].washed_at),
        photo_file_id: 'FILE_' + i,
        photo_deleted: 'N'
      },
      retentionDays: 90,
      today
    });
    assert.equal(pState, datePairs[i].expectedState);
    assert.equal(sel.candidateRowNumbers.includes(i + 2), pState === 'removed');
  }
});

test('advanceCursor and validateCursor handle settled prefix, row removal, and cursor beyond lastRow', () => {
  const R = loadRetentionStack();
  assert.equal(R.advanceCursor([true, true, false, true], 2), 4);
  assert.equal(R.advanceCursor([false, true], 5), 5);
  assert.equal(R.advanceCursor([true, true], 5), 7);

  assert.equal(R.validateCursor(1, 10, true), 2);
  assert.equal(R.validateCursor(11, 10, true), 11);
  assert.equal(R.validateCursor(11, 10, false), 2);
  assert.equal(R.validateCursor(15, 10, true), 2);
  assert.equal(R.validateCursor(6, 10, false), 2);
  assert.equal(R.validateCursor(6, 10, true), 6);
  assert.equal(R.validateCursor(2, 10, false), 2);
});

test('pruneBackups handles 3, 8, 9, 20 files, non-matching names, bad names, and keep >= 1', () => {
  const R = loadRetentionStack();
  const mk = (n) => Array.from({ length: n }, (_, i) => ({
    id: 'id_' + i,
    name: `CarWash-backup-2026-12-${String((i % 28) + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}0000`
  }));

  assert.equal(R.pruneBackups(mk(3), 8).toTrash.length, 0);
  assert.equal(R.pruneBackups(mk(8), 8).toTrash.length, 0);

  const p9 = R.pruneBackups(mk(9), 8);
  assert.equal(p9.toKeep.length, 8);
  assert.equal(p9.toTrash.length, 1);

  const p20 = R.pruneBackups(mk(20), 8);
  assert.equal(p20.toKeep.length, 8);
  assert.equal(p20.toTrash.length, 12);

  // Mixed + bad unparseable names must be left untouched
  const mixed = mk(10).concat([
    { id: 'other1', name: 'Random Notes.gsheet' },
    { id: 'bad_date', name: 'CarWash-backup-2026-99-99-120000' }
  ]);
  const pm = R.pruneBackups(mixed, 8);
  assert.equal(pm.toTrash.length, 2);
  assert.equal(pm.toTrash.some((f) => f.id === 'other1' || f.id === 'bad_date'), false);

  // Never keep below 1
  const pMin = R.pruneBackups(mk(3), 0);
  assert.equal(pMin.toKeep.length, 1);
  assert.equal(pMin.toTrash.length, 2);
});

test('backupStale (10d) and cleanupStale (3d) exact boundary checks', () => {
  const R = loadRetentionStack();
  const now = Date.parse('2026-12-08T10:00:00+05:30');

  assert.equal(R.backupStale('', now), true);
  assert.equal(R.backupStale(new Date(now - 10 * 86400000).toISOString(), now), false);
  assert.equal(R.backupStale(new Date(now - 10 * 86400000 - 1000).toISOString(), now), true);

  assert.equal(R.cleanupStale('', now), true);
  assert.equal(R.cleanupStale(new Date(now - 3 * 86400000).toISOString(), now), false);
  assert.equal(R.cleanupStale(new Date(now - 3 * 86400000 - 1000).toISOString(), now), true);
});

test('buildErasePlan & confirmTextMatches emit counts and IDs only (no names or plates)', () => {
  const R = loadRetentionStack();
  assert.equal(R.confirmTextMatches('CW006', 'ERASE CW006'), true);
  assert.equal(R.confirmTextMatches('CW006', 'ERASE cw006'), false);
  assert.equal(R.confirmTextMatches('', 'ERASE '), false);

  const plan = R.buildErasePlan({
    customer: { customer_id: 'CW006', name: 'Anitha Naidu', active: 'N' },
    vehicles: [
      { vehicle_id: 'V008', customer_id: 'CW006', number_plate: 'TS09MN8890' },
      { vehicle_id: 'V009', customer_id: 'CW006', number_plate: 'TS09MP8891' }
    ],
    washes: [
      { wash_id: 'W1', customer_id: 'CW006', photo_file_id: 'PF1', photo_deleted: 'N' },
      { wash_id: 'W2', customer_id: 'CW006', photo_file_id: 'PF2', photo_deleted: 'Y' }
    ],
    followups: [
      { followup_id: 'F1', customer_id: 'CW006', note: 'Call Anitha' }
    ],
    auditRows: [
      { audit_id: 'A1', target: 'CW006', detail: 'updated Anitha' },
      { audit_id: 'A2', target: 'V008', detail: 'plate TS09MN8890' }
    ],
    invoices: [
      { invoice_ref: 'CW006-1126', customer_id: 'CW006', balance: 0, status: 'Paid', line_items_json: '{"plate":"TS09MN8890"}' }
    ],
    payments: [
      { payment_id: 'P1', customer_id: 'CW006', screenshot_file_id: 'SCR1', reason: 'Paid by Anitha Naidu', utr: 'UTR1' }
    ]
  });

  const raw = JSON.stringify(plan);
  assert.equal(raw.includes('Anitha'), false);
  assert.equal(raw.includes('Naidu'), false);
  assert.equal(raw.includes('TS09MN8890'), false);
  assert.equal(raw.includes('TS09MP8891'), false);
  assert.equal(plan.counts.vehicles, 2);
  assert.equal(plan.counts.washes_with_photo, 1);
  assert.equal(plan.counts.payment_screenshots, 1);
  assert.equal(plan.counts.followups, 1);
  assert.equal(plan.counts.audit_rows, 2);
  assert.equal(plan.counts.retained_invoices_with_pii, 1);
  assert.equal(plan.counts.retained_payments_with_pii, 1);
});
