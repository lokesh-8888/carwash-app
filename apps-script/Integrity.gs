/**
 * File: apps-script/Integrity.gs
 * Purpose: Editor-only data-integrity runner across a Spreadsheet (D-51)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: NOT in ROLE_PERMISSIONS; reads each tab once (Washes in 10,000-row chunks limited to 400 days).
 */

var INTEGRITY_WASH_CHUNK = 10000;
var INTEGRITY_WASH_DAYS = 400;

function readTableFromSpreadsheet_(ss, tabName) {
  var headers = SCHEMA[tabName];
  if (!headers) return [];
  var sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getValues();
  var sheetHeaders = values[0];
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var obj = {};
    var hasAny = false;
    for (var c = 0; c < sheetHeaders.length; c++) {
      var cellVal = values[r][c];
      if (cellVal !== '' && cellVal !== null && cellVal !== undefined) {
        hasAny = true;
      }
      obj[String(sheetHeaders[c])] = cellVal;
    }
    if (hasAny) {
      rows.push(obj);
    }
  }
  return rows;
}

function readWindowedWashesChunked_(ss, todayYmd) {
  var sheet = ss.getSheetByName('Washes');
  if (!sheet || sheet.getLastRow() < 2) return [];
  var lastRow = sheet.getLastRow();
  var headers = SCHEMA.Washes;
  var washedIdx = headers.indexOf('washed_at') + 1;
  var sinceYmd = addDaysYmd_(todayYmd, -INTEGRITY_WASH_DAYS);
  var sinceIso = sinceYmd + 'T00:00:00+05:30';

  // Scan timestamp column in chunks from bottom upward to find the earliest in-window row
  var firstNewRow = lastRow + 1;
  for (var endR = lastRow; endR >= 2; endR -= INTEGRITY_WASH_CHUNK) {
    var sR = Math.max(2, endR - INTEGRITY_WASH_CHUNK + 1);
    var cnt = endR - sR + 1;
    var tsVals = sheet.getRange(sR, washedIdx, cnt, 1).getValues();
    var allOlder = true;
    for (var i = cnt - 1; i >= 0; i--) {
      var tsStr = normalizeWashTimestamp_(tsVals[i][0]);
      var ymd = reportNormalizeYmd_(tsStr);
      if (!ymd || ymd >= sinceYmd) {
        allOlder = false;
        firstNewRow = Math.min(firstNewRow, sR + i);
      }
    }
    if (allOlder) {
      break;
    }
  }
  if (firstNewRow > lastRow) return [];
  var startRow = firstNewRow;

  var out = [];
  for (var r = startRow; r <= lastRow; r += INTEGRITY_WASH_CHUNK) {
    var take = Math.min(INTEGRITY_WASH_CHUNK, lastRow - r + 1);
    var block = sheet.getRange(r, 1, take, headers.length).getValues();
    for (var b = 0; b < block.length; b++) {
      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = block[b][c];
      }
      obj.washed_at = normalizeWashTimestamp_(obj.washed_at);
      out.push(obj);
    }
  }
  return out;
}

function runIntegrityChecksOnSpreadsheet_(ss, todayYmd) {
  var settings = readTableFromSpreadsheet_(ss, 'Settings');
  var plans = readTableFromSpreadsheet_(ss, 'Plans');
  var customers = readTableFromSpreadsheet_(ss, 'Customers');
  var vehicles = readTableFromSpreadsheet_(ss, 'Vehicles');
  var workers = readTableFromSpreadsheet_(ss, 'Workers');
  var washes = readWindowedWashesChunked_(ss, todayYmd);
  var invoices = readTableFromSpreadsheet_(ss, 'Invoices').map(function (inv) {
    return Object.assign({}, inv, {
      month: normalizeMonth_(inv.month),
      created_at: normalizeIso_(inv.created_at)
    });
  });
  var payments = readTableFromSpreadsheet_(ss, 'Payments').map(function (p) {
    return Object.assign({}, p, {
      paid_on: normalizeYmd_(p.paid_on),
      marked_at: normalizeIso_(p.marked_at)
    });
  });

  return runIntegrityChecks({
    today: todayYmd,
    settings: settings,
    plans: plans,
    customers: customers,
    vehicles: vehicles,
    workers: workers,
    washes: washes,
    invoices: invoices,
    payments: payments
  });
}

function runIntegrityCheck() {
  var ss = getSS();
  var todayYmd = todayIstYmd_();
  var res = runIntegrityChecksOnSpreadsheet_(ss, todayYmd);

  var verdict = res.errors.length === 0 ? 'PASS' : 'FAIL';
  Logger.log('runIntegrityCheck ' + verdict + ': ' + JSON.stringify(res.counts));
  if (res.errors.length > 0) {
    Logger.log('Errors: ' + JSON.stringify(res.errors));
  }
  if (res.warnings.length > 0) {
    Logger.log('Warnings: ' + JSON.stringify(res.warnings));
  }

  setScriptProp('LAST_INTEGRITY_AT', nowIsoString());
  setScriptProp('LAST_INTEGRITY_ERRORS', String(res.errors.length));
  logAudit('system', 'EDITOR', 'integrityCheck', verdict, JSON.stringify(res.counts), '');
  return res;
}
