/**
 * File: scripts/bughunt-fuzz.js
 * Purpose: Seeded property-based fuzzing of all pure validators, parsers, and formatters (Section 3)
 * Rule: Read-only QA harness; loads real worker-api/core/*Core.js files via node:vm.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadAllCores() {
  const sandbox = {
    console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map,
    parseInt, parseFloat, isNaN, isFinite,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      MacAlgorithm: { HMAC_SHA_256: 'HMAC-SHA-256' },
      computeDigest: (alg, str) => Array.from(crypto.createHash('sha256').update(String(str), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      computeHmacSha256Signature: (msg, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(msg), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b))
    }
  };
  vm.createContext(sandbox);
  for (const f of ['AuthCore.js', 'BillingCore.js', 'ManageCore.js', 'ImportCore.js', 'ReportCore.js', 'WashCore.js']) {
    const code = fs.readFileSync(path.resolve(__dirname, '../worker-api/core', f), 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }
  return sandbox;
}

const C = loadAllCores();

const args = process.argv.slice(2);
const seedArg = args.find((a) => a.startsWith('--seed='));
const seed = seedArg ? parseInt(seedArg.split('=')[1], 10) : 20261212;
const rng = mulberry32(seed);

const findings = [];
function record(fn, property, input, actual, expected) {
  findings.push({ fn, property, input: String(input).slice(0, 120), actual: String(actual).slice(0, 200), expected });
}

// 1. normalisePhone idempotence & hostile inputs
const hostilePhones = [
  '9876543210', '+91 98765 43210', '09876543210', '919876543210',
  '009876543210', '9876543210.', '9.87654E+09', 9876543210,
  '౯౮౭౬౫౪౩౨౧౦', '９８７６５４３２１０', '98765O3210',
  '1234567890123456789012345678901234567890', ''
];
for (const p of hostilePhones) {
  try {
    const once = C.normalisePhone(p, '91');
    const twice = C.normalisePhone(once, '91');
    if (once !== twice) record('normalisePhone', 'idempotence', p, once + ' -> ' + twice, 'once === twice');
    if (once && !/^\d{10,15}$/.test(once)) record('normalisePhone', 'charset', p, once, '10-15 digits or empty');
  } catch (e) { /* expected on invalid */ }
}

// 2. normalisePlate idempotence & hostile inputs
const hostilePlates = [
  'ts 09 ea 1234', 'TS-09-EA-1234', 'ts09ea1234.', 'TSO9EA1234',
  '1E23', 1234, 'ＴＳ０９ＥＡ１２３４', 'TS09EA1234'.repeat(5), ''
];
for (const pl of hostilePlates) {
  try {
    const once = C.normalisePlate(pl);
    const twice = C.normalisePlate(once);
    if (once !== twice) record('normalisePlate', 'idempotence', pl, once + ' -> ' + twice, 'once === twice');
  } catch (e) { /* expected on invalid */ }
}

// 3. Date parsers (parseImportDate, validateSettingsPatch logging_started_on)
const oddDates = [
  '2026-02-29', '2028-02-29', '2026-04-31', '0000-01-01', '9999-12-31',
  '01/02/2026', '31/02/2026', '2026-11-05 ', 20261105, new Date('2026-11-05T00:00:00Z'),
  '2026-00-10', '2026-13-01', '2026-11-00'
];
for (const d of oddDates) {
  try {
    const parsed = C.parseImportDate(d);
    if (parsed && !/^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
      record('parseImportDate', 'format', d, parsed, 'YYYY-MM-DD');
    }
  } catch (e) { /* expected on invalid */ }
}
// Check year 0 / impossible date in logging_started_on
for (const ls of ['0000-01-01', '9999-12-31', '2026-02-29']) {
  try {
    const r = C.validateSettingsPatch({ logging_started_on: ls }, false, '2026-12-12');
    if (ls === '0000-01-01' || ls === '2026-02-29') {
      record('validateSettingsPatch', 'reject_invalid_date', ls, JSON.stringify(r), 'throws BAD_REQUEST');
    }
  } catch (e) { /* ok */ }
}

// 4. IST day boundary tests
const utcInstants = [
  '2026-12-31T18:29:59.999Z', // 2026-12-31 23:59:59.999 IST
  '2026-12-31T18:30:00.000Z', // 2027-01-01 00:00:00.000 IST
  '2026-01-01T00:00:00.000Z',
  '2026-01-01T23:59:59.999Z'
];
const expectedIst = ['2026-12-31', '2027-01-01', '2026-01-01', '2026-01-02'];
for (let i = 0; i < utcInstants.length; i++) {
  const got = C.istDay(Date.parse(utcInstants[i]));
  if (got !== expectedIst[i]) {
    record('istDay', 'ist_boundary', utcInstants[i], got, expectedIst[i]);
  }
}

// 5. Amounts (toPaise)
const weirdAmounts = [0.1 + 0.2, 1e21, '1,00,000.50', -0, '10.123', 'NaN', 'Infinity', '10e2', ' 100.50 '];
for (const a of weirdAmounts) {
  try {
    const p = C.toPaise(a);
    if (!Number.isInteger(p) || !Number.isSafeInteger(p)) {
      record('toPaise', 'safe_integer', a, p, 'safe integer or throw');
    }
  } catch (e) { /* expected on invalid */ }
}

// 6. Template placeholder replacement ($&, $$, $', nested braces)
const trickyName = "Ravi $& $$ $' {name} <b>";
try {
  const msg = C.buildReminderMessage({
    template: '{name} owes {amount} {link}',
    fields: { name: trickyName, amount: '₹400.01', ref: 'CW001-1226', link: 'https://example.com/?t=abc$&123' },
    ownerName: 'Verify payee'
  });
  if (!msg.includes(trickyName)) {
    record('buildReminderMessage', 'dollar_replacement_preserved', trickyName, msg, 'contains literal ' + trickyName);
  }
} catch (e) {
  record('buildReminderMessage', 'no_throw', trickyName, e.message, 'no throw');
}

try {
  const wMsg = C.buildWelcomeMessage({
    template: 'Hi {name} {business} {link}',
    fields: { name: trickyName, link: 'https://example.com/?t=abc$&123', business: 'CarWash $& Co' }
  });
  if (!wMsg.includes(trickyName)) {
    record('buildWelcomeMessage', 'dollar_replacement_preserved', trickyName, wMsg, 'contains literal ' + trickyName);
  }
} catch (e) {
  record('buildWelcomeMessage', 'no_throw', trickyName, e.message, 'no throw');
}

// 7. VPA validation & masking
const vpas = ['a@b', 'owner@upi', 'a@okaxis', '9876543210@ybl', 'bad vpa@upi', 'a@b@c', 'x@y.z'];
for (const v of vpas) {
  try {
    const valid = C.validateVpa(v);
    const masked = C.maskVpa(valid);
    if (!masked || typeof masked !== 'string') record('maskVpa', 'non_empty', v, masked, 'string');
  } catch (e) { /* expected on invalid */ }
}

// 8. buildCsv formula & special chars
const csvOut = C.buildCsv(['Name', 'Note'], [['=1+1', 'Hello "world"\nLine2 🚗 తెలుగు']]);
if (!csvOut.startsWith('\uFEFF')) record('buildCsv', 'bom_prefix', 'sample', csvOut.slice(0, 10), 'UTF-8 BOM');
if (csvOut.includes('"=1+1"') && !csvOut.includes("'=1+1")) {
  record('buildCsv', 'formula_guard', '=1+1', csvOut, "escaped '=1+1");
}

// 9. nextId with gaps, >999, non-numeric
try {
  const idAfter999 = C.nextId('CW', ['CW001', 'CW999', 'CW_BAD', 'OTHER005'], 3);
  if (idAfter999 !== 'CW1000') record('nextId', 'rollover_999', 'CW999', idAfter999, 'CW1000');
} catch (e) {
  record('nextId', 'no_throw', 'CW999', e.message, 'CW1000');
}

// 10. findWindowStartRow out-of-order rows
const oooRows = [
  '2026-11-10T10:00:00+05:30',
  '2026-11-01T10:00:00+05:30', // older row after newer? wait: out-of-order older row at bottom:
  '2026-12-05T10:00:00+05:30',
  '2026-12-06T10:00:00+05:30',
  '2026-11-15T10:00:00+05:30'  // single late/backdated row at the very end!
];
const winRes = C.findWindowStartRow(oooRows, '2026-12-01T00:00:00+05:30', 0);
if (winRes.startIndex > 2) {
  record('findWindowStartRow', 'out_of_order_bottom_row', JSON.stringify(oooRows), JSON.stringify(winRes), 'startIndex <= 2 so Dec rows are not dropped');
}

console.log(JSON.stringify({ seed, findingsCount: findings.length, findings }, null, 2));
