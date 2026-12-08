/**
 * File: tests/unit/safewrite.test.js
 * Purpose: Unit tests for Schema.gs formula-safe text columns and isSheetFormulaLike helper (D-49)
 * Owning phase: Phase 6b (v0.0.7)
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSchema() {
  const sandbox = { console, String, Array, Object, RegExp };
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.resolve(__dirname, '../../apps-script/Schema.gs'), 'utf8');
  vm.runInContext(code, sandbox, { filename: 'Schema.gs' });
  return sandbox;
}

test('isSheetFormulaLike detects leading formula triggers without altering plain values', () => {
  const S = loadSchema();
  assert.equal(S.isSheetFormulaLike('=1+1'), true);
  assert.equal(S.isSheetFormulaLike('=IMPORTXML("http://x","//a")'), true);
  assert.equal(S.isSheetFormulaLike('+1'), true);
  assert.equal(S.isSheetFormulaLike('-1'), true);
  assert.equal(S.isSheetFormulaLike('@SUM(1)'), true);
  assert.equal(S.isSheetFormulaLike('\t=A1'), true);
  assert.equal(S.isSheetFormulaLike('  =CMD'), true);

  assert.equal(S.isSheetFormulaLike('Ravi Kumar'), false);
  assert.equal(S.isSheetFormulaLike('A-101 Sunrise Apts'), false);
  assert.equal(S.isSheetFormulaLike('TS09EA4521'), false);
  assert.equal(S.isSheetFormulaLike(''), false);
  assert.equal(S.isSheetFormulaLike(400), false);
});

test('FREE_TEXT_COLUMNS covers all free-text fields and excludes numeric/date columns', () => {
  const S = loadSchema();
  assert.ok(S.FREE_TEXT_COLUMNS && typeof S.FREE_TEXT_COLUMNS === 'object');

  assert.ok(S.FREE_TEXT_COLUMNS.Customers.includes('name'));
  assert.ok(S.FREE_TEXT_COLUMNS.Customers.includes('phone'));
  assert.ok(S.FREE_TEXT_COLUMNS.Customers.includes('flat_or_address'));
  assert.ok(S.FREE_TEXT_COLUMNS.Customers.includes('notes'));
  assert.equal(S.FREE_TEXT_COLUMNS.Customers.includes('custom_price'), false);
  assert.equal(S.FREE_TEXT_COLUMNS.Customers.includes('start_date'), false);

  assert.ok(S.FREE_TEXT_COLUMNS.Vehicles.includes('number_plate'));
  assert.ok(S.FREE_TEXT_COLUMNS.Vehicles.includes('model'));
  assert.ok(S.FREE_TEXT_COLUMNS.Vehicles.includes('colour'));

  assert.ok(S.FREE_TEXT_COLUMNS.Payments.includes('utr'));
  assert.ok(S.FREE_TEXT_COLUMNS.Payments.includes('reason'));
  assert.equal(S.FREE_TEXT_COLUMNS.Payments.includes('amount'), false);

  assert.equal(S.FREE_TEXT_COLUMNS.Invoices.includes('amount_due'), false);
  assert.equal(S.FREE_TEXT_COLUMNS.Invoices.includes('balance'), false);
  assert.ok(S.FREE_TEXT_COLUMNS.Followups.includes('note'));
  assert.ok(S.FREE_TEXT_COLUMNS.Settings.includes('business_name'));
  assert.ok(S.FREE_TEXT_COLUMNS.Settings.includes('welcome_template'));
});
