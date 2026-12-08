/**
 * File: apps-script/Retention.gs
 * Purpose: 90-day photo cleanup (D-39), system-only append-only exceptions (D-40), and DPDP erasure (D-32)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: NONE of these functions may be in ROLE_PERMISSIONS; D-40 writers are hard-coded to their exact tab & column.
 */

var CLEANUP_BATCH_SIZE = 500;
var CLEANUP_SCAN_CHUNK = 5000;
var CLEANUP_TIME_BUDGET_MS = Math.round(4.5 * 60 * 1000);

function assertD40Target_(opts, allowedTab, allowedCol) {
  if (!opts) return;
  if (opts.tab && opts.tab !== allowedTab) {
    throw new AppError_('NOT_ALLOWED', 'Only ' + allowedTab + ' tab is allowed.', false);
  }
  if (opts.column && opts.column !== allowedCol) {
    throw new AppError_('NOT_ALLOWED', 'Only ' + allowedTab + '.' + allowedCol + ' may be modified.', false);
  }
}

/**
 * Contiguous-span updater for Washes.photo_deleted (requires caller to hold script lock).
 */
function markPhotosDeletedUnlocked_(sheet, sortedUniqueRows) {
  if (!sheet || sheet.getLastRow() < 2 || !sortedUniqueRows || sortedUniqueRows.length === 0) {
    return { markedCount: 0 };
  }
  var lastRow = sheet.getLastRow();
  var colIdx = SCHEMA.Washes.indexOf('photo_deleted') + 1;
  var filtered = [];
  for (var i = 0; i < sortedUniqueRows.length; i++) {
    if (sortedUniqueRows[i] >= 2 && sortedUniqueRows[i] <= lastRow) {
      filtered.push(sortedUniqueRows[i]);
    }
  }
  if (filtered.length === 0) return { markedCount: 0 };

  var marked = 0;
  var runStart = filtered[0];
  var runEnd = filtered[0];

  function flushRun(sRow, eRow) {
    var len = eRow - sRow + 1;
    var vals = sheet.getRange(sRow, colIdx, len, 1).getValues();
    var changed = 0;
    for (var idx = 0; idx < vals.length; idx++) {
      if (String(vals[idx][0]) !== 'Y') {
        vals[idx][0] = 'Y';
        changed++;
      }
    }
    if (changed > 0) {
      sheet.getRange(sRow, colIdx, len, 1).setValues(vals);
      marked += changed;
    }
  }

  for (var j = 1; j < filtered.length; j++) {
    if (filtered[j] <= runEnd + 64) {
      runEnd = filtered[j];
    } else {
      flushRun(runStart, runEnd);
      runStart = filtered[j];
      runEnd = filtered[j];
    }
  }
  flushRun(runStart, runEnd);

  if (marked > 0) {
    SpreadsheetApp.flush();
  }
  return { markedCount: marked };
}

/**
 * D-40 Exception 1: Washes.photo_deleted N -> Y (one-way). System-only.
 */
function markPhotosDeleted(rowNumbers, opts) {
  assertD40Target_(opts, 'Washes', 'photo_deleted');
  var uniqueRows = [];
  var seen = {};
  for (var i = 0; i < (rowNumbers || []).length; i++) {
    var rn = Number(rowNumbers[i]);
    if (isFinite(rn) && rn >= 2 && !seen[rn]) {
      seen[rn] = true;
      uniqueRows.push(rn);
    }
  }
  if (uniqueRows.length === 0) return { markedCount: 0 };
  uniqueRows.sort(function (a, b) { return a - b; });

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName('Washes');
    return markPhotosDeletedUnlocked_(sheet, uniqueRows);
  });
}

/**
 * D-40 Exception 2: Followups.note -> "[erased]" and blank next_followup_date for customerId. System-only.
 */
function scrubFollowups(customerId, opts) {
  assertD40Target_(opts, 'Followups', 'note');
  var cid = String(customerId || '').trim();
  if (!cid) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName('Followups');
    if (!sheet || sheet.getLastRow() < 2) return { scrubbedCount: 0 };
    var headers = SCHEMA.Followups;
    var values = sheet.getDataRange().getValues();
    var cidIdx = headers.indexOf('customer_id');
    var noteIdx = headers.indexOf('note');
    var nextIdx = headers.indexOf('next_followup_date');

    var minChanged = -1;
    var maxChanged = -1;
    var count = 0;
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][cidIdx]) === cid) {
        values[r][noteIdx] = '[erased]';
        values[r][nextIdx] = '';
        if (minChanged === -1) minChanged = r;
        maxChanged = r;
        count++;
      }
    }
    if (count > 0) {
      var noteCol = noteIdx + 1;
      var nextCol = nextIdx + 1;
      var noteSpan = [];
      var nextSpan = [];
      for (var k = minChanged; k <= maxChanged; k++) {
        noteSpan.push([values[k][noteIdx]]);
        nextSpan.push([values[k][nextIdx]]);
      }
      sheet.getRange(minChanged + 1, noteCol, noteSpan.length, 1).setValues(noteSpan);
      sheet.getRange(minChanged + 1, nextCol, nextSpan.length, 1).setValues(nextSpan);
      SpreadsheetApp.flush();
    }
    return { scrubbedCount: count };
  });
}

/**
 * D-40 Exception 3: Audit.detail -> "[erased]" for targetIds (excluding erasure rows themselves). System-only.
 */
function scrubAuditDetail(targetIds, opts) {
  assertD40Target_(opts, 'Audit', 'detail');
  var targetSet = {};
  for (var i = 0; i < (targetIds || []).length; i++) {
    var tid = String(targetIds[i] || '').trim();
    if (tid) targetSet[tid] = true;
  }
  if (Object.keys(targetSet).length === 0) return { scrubbedCount: 0 };

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName('Audit');
    if (!sheet || sheet.getLastRow() < 2) return { scrubbedCount: 0 };
    var headers = SCHEMA.Audit;
    var values = sheet.getDataRange().getValues();
    var actionIdx = headers.indexOf('action');
    var targetIdx = headers.indexOf('target');
    var detailIdx = headers.indexOf('detail');

    var minChanged = -1;
    var maxChanged = -1;
    var count = 0;
    for (var r = 1; r < values.length; r++) {
      var act = String(values[r][actionIdx]);
      if (act === 'eraseCustomer') continue;
      if (targetSet[String(values[r][targetIdx])]) {
        values[r][detailIdx] = '[erased]';
        if (minChanged === -1) minChanged = r;
        maxChanged = r;
        count++;
      }
    }
    if (count > 0) {
      var span = [];
      for (var k = minChanged; k <= maxChanged; k++) {
        span.push([values[k][detailIdx]]);
      }
      sheet.getRange(minChanged + 1, detailIdx + 1, span.length, 1).setValues(span);
      SpreadsheetApp.flush();
    }
    return { scrubbedCount: count };
  });
}

/**
 * D-40 Exception 4: Delete Washes rows whose wash_id starts with "VOLTEST-" or "PHOTOTEST-" (ENV=test only).
 */
function removeTestWashRows(prefix, opts) {
  assertD40Target_(opts, 'Washes', 'wash_id');
  if (getScriptProp('ENV') !== 'test') {
    throw new AppError_('NOT_ALLOWED', 'removeTestWashRows aborted: ENV must equal "test".', false);
  }
  var pfx = String(prefix || '').trim();
  if (pfx !== 'VOLTEST-' && pfx !== 'PHOTOTEST-') {
    throw new AppError_('NOT_ALLOWED', 'removeTestWashRows allows only VOLTEST- or PHOTOTEST- prefixes.', false);
  }

  var maxChunk = (opts && opts.maxRowsPerRun) ? Number(opts.maxRowsPerRun) : 30000;
  var t0 = Date.now();

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName('Washes');
    if (!sheet || sheet.getLastRow() < 2) return { deletedCount: 0, remaining: false };

    var lastRow = sheet.getLastRow();
    var idCol = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    var spans = [];
    var totalMatched = 0;

    var r = idCol.length - 1;
    while (r >= 0) {
      if (String(idCol[r][0]).indexOf(pfx) === 0) {
        var endIdx = r;
        while (r >= 0 && String(idCol[r][0]).indexOf(pfx) === 0) {
          r--;
        }
        var startIdx = r + 1;
        var count = endIdx - startIdx + 1;
        spans.push({ startRow: startIdx + 2, count: count });
        totalMatched += count;
      } else {
        r--;
      }
    }

    var deleted = 0;
    for (var s = 0; s < spans.length; s++) {
      if (deleted >= maxChunk || (Date.now() - t0) > 240000) break;
      var sp = spans[s];
      var take = Math.min(sp.count, maxChunk - deleted);
      var delStart = sp.startRow + (sp.count - take);
      sheet.deleteRows(delStart, take);
      deleted += take;
    }
    if (deleted > 0) SpreadsheetApp.flush();

    return { deletedCount: deleted, remaining: totalMatched > deleted };
  });
}

function resetCleanupCursor() {
  setScriptProp('CLEANUP_CURSOR', '2');
  logAudit('system', 'EDITOR', 'resetCleanupCursor', 'Washes', 'cursor=2', '');
  return { cursor: 2 };
}

function isDriveMissingError_(err) {
  var msg = err && err.message ? String(err.message) : String(err || '');
  return /no item with the given id|not found|does not exist/i.test(msg);
}

function runPhotoCleanup() {
  var t0 = Date.now();
  var sheet = getSS().getSheetByName('Washes');
  var settingsRows = readTable('Settings', { useCache: false });
  var retentionDays = settingsRows.length && settingsRows[0].photo_retention_days
    ? Number(settingsRows[0].photo_retention_days) : 90;
  var todayYmd = todayIstYmd_();

  if (!sheet || sheet.getLastRow() < 2) {
    setScriptProp('CLEANUP_CURSOR', '2');
    setScriptProp('LAST_CLEANUP_AT', toIstIso_(Date.now()));
    logAudit('system', 'TRIGGER', 'runPhotoCleanup', 'Washes', JSON.stringify({ trashed: 0, marked: 0, skipped: 0, elapsed_ms: Date.now() - t0, budget_ended: false }), '');
    return { trashed: 0, marked: 0, skipped: 0, cursor: 2, budgetEnded: false };
  }

  var lastRow = sheet.getLastRow();
  var headers = SCHEMA.Washes;
  var washedCol = headers.indexOf('washed_at') + 1;   // col 5
  var fidCol = headers.indexOf('photo_file_id') + 1;  // col 6
  var delCol = headers.indexOf('photo_deleted') + 1;  // col 7

  var storedCursor = parseInt(getScriptProp('CLEANUP_CURSOR') || '2', 10);
  var prevSettled = true;
  if (storedCursor > 2 && storedCursor <= lastRow + 1) {
    var prevArr = sheet.getRange(storedCursor - 1, fidCol, 1, 2).getValues()[0];
    prevSettled = isRowSettled({ photo_file_id: prevArr[0], photo_deleted: prevArr[1] });
  }
  var cursor = validateCursor(storedCursor, lastRow, prevSettled);

  var allCandidates = [];
  var rowsScanned = 0;
  var scanRow = cursor;
  var highestScannedRow = cursor - 1;
  var nextCursor = cursor;
  var prefixAllSettled = true;

  while (scanRow <= lastRow) {
    var chunkCount = Math.min(CLEANUP_SCAN_CHUNK, lastRow - scanRow + 1);
    var block = sheet.getRange(scanRow, washedCol, chunkCount, 3).getValues();
    var mapped = [];
    for (var i = 0; i < block.length; i++) {
      var rObj = {
        rowNumber: scanRow + i,
        washed_at: normalizeWashTimestamp_(block[i][0]),
        photo_file_id: block[i][1],
        photo_deleted: block[i][2]
      };
      mapped.push(rObj);
    }

    var sel = selectCleanupCandidates({
      rows: mapped,
      cursor: scanRow,
      today: todayYmd,
      retentionDays: retentionDays,
      marginDays: 3
    });
    if (sel.scannedUpTo > highestScannedRow) {
      highestScannedRow = sel.scannedUpTo;
    }
    rowsScanned += Math.max(0, sel.scannedUpTo - scanRow + 1);
    if (prefixAllSettled) {
      nextCursor = sel.newCursor;
      if (sel.newCursor <= sel.scannedUpTo) prefixAllSettled = false;
    }
    for (var c = 0; c < sel.candidates.length; c++) {
      allCandidates.push(sel.candidates[c]);
    }
    if (sel.stoppedEarly) break;
    scanRow += chunkCount;
  }

  // O(1) tail check (last CLEANUP_BATCH_SIZE rows) catches backdated/late rows appended after newer rows
  if (highestScannedRow < lastRow) {
    var tailStart = Math.max(highestScannedRow + 1, lastRow - CLEANUP_BATCH_SIZE + 1);
    var tailCount = lastRow - tailStart + 1;
    var tailBlock = sheet.getRange(tailStart, washedCol, tailCount, 3).getValues();
    for (var ti = 0; ti < tailBlock.length; ti++) {
      var tFileId = String(tailBlock[ti][1] || '').trim();
      if (String(tailBlock[ti][2]) === 'Y' || !tFileId) continue;
      var tWashed = normalizeWashTimestamp_(tailBlock[ti][0]);
      var tState = photoState({
        wash: {
          washed_at: reportNormalizeYmd_(tWashed),
          photo_file_id: tFileId,
          photo_deleted: tailBlock[ti][2]
        },
        retentionDays: retentionDays,
        today: todayYmd
      });
      if (tState === 'removed') {
        allCandidates.push({
          rowNumber: tailStart + ti,
          washed_at: tWashed,
          photo_file_id: tFileId,
          photo_deleted: String(tailBlock[ti][2] || 'N')
        });
      }
    }
  }

  var trashedCount = 0;
  var markedTotal = 0;
  var skippedCount = Math.max(0, rowsScanned - allCandidates.length);
  var budgetEnded = false;
  var transientError = false;
  var markedSet = {};

  for (var b = 0; b < allCandidates.length; b += CLEANUP_BATCH_SIZE) {
    if ((Date.now() - t0) >= CLEANUP_TIME_BUDGET_MS) {
      budgetEnded = true;
      break;
    }
    var batch = allCandidates.slice(b, b + CLEANUP_BATCH_SIZE);
    var batchDoneRows = [];
    for (var k = 0; k < batch.length; k++) {
      if ((Date.now() - t0) >= CLEANUP_TIME_BUDGET_MS) {
        budgetEnded = true;
        break;
      }
      var cand = batch[k];
      try {
        var f = DriveApp.getFileById(cand.photo_file_id);
        if (!f.isTrashed()) {
          f.setTrashed(true);
        }
        trashedCount++;
        batchDoneRows.push(cand.rowNumber);
        markedSet[cand.rowNumber] = true;
      } catch (driveErr) {
        if (isDriveMissingError_(driveErr)) {
          batchDoneRows.push(cand.rowNumber);
          markedSet[cand.rowNumber] = true;
        } else {
          transientError = true;
          break;
        }
      }
    }
    if (batchDoneRows.length > 0) {
      var mRes = markPhotosDeleted(batchDoneRows);
      markedTotal += mRes.markedCount;
    }
    if (budgetEnded || transientError) break;
  }

  // Advance cursor over any newly marked rows in contiguous prefix starting from nextCursor
  if (markedTotal > 0 && nextCursor <= lastRow) {
    var checkCount = Math.min(CLEANUP_SCAN_CHUNK, lastRow - nextCursor + 1);
    if (checkCount > 0) {
      var recheck = sheet.getRange(nextCursor, fidCol, checkCount, 2).getValues();
      var flags = recheck.map(function (row) {
        return isRowSettled({ photo_file_id: row[0], photo_deleted: row[1] });
      });
      nextCursor = advanceCursor(flags, nextCursor);
    }
  }

  setScriptProp('CLEANUP_CURSOR', String(nextCursor));
  setScriptProp('LAST_CLEANUP_AT', toIstIso_(Date.now()));
  var elapsed = Date.now() - t0;
  var summary = {
    files_trashed: trashedCount,
    rows_marked: markedTotal,
    rows_skipped: skippedCount,
    elapsed_ms: elapsed,
    budget_ended: budgetEnded,
    transient_error: transientError
  };
  logAudit('system', 'TRIGGER', 'runPhotoCleanup', 'Washes', JSON.stringify(summary), '');
  Logger.log('runPhotoCleanup summary: ' + JSON.stringify(summary));
  return summary;
}

function loadEraseContext_(customerId) {
  var cid = String(customerId || '').trim();
  if (!cid) {
    throw new Error('ERASE_CUSTOMER_ID Script Property is required.');
  }
  var customers = readTable('Customers', { useCache: false });
  var cust = customers.find(function (c) { return String(c.customer_id) === cid; });
  if (!cust) {
    throw new Error('Customer not found: ' + cid);
  }
  var vehicles = readTable('Vehicles', { useCache: false }).filter(function (v) { return String(v.customer_id) === cid; });

  // Stream-scan Washes customer_id column in chunks to avoid loading 150k+ full rows into memory (D-41)
  var washes = [];
  var wSheet = getSS().getSheetByName('Washes');
  if (wSheet && wSheet.getLastRow() >= 2) {
    var wHeaders = SCHEMA.Washes;
    var wIdCol = wHeaders.indexOf('wash_id') + 1;
    var wCustCol = wHeaders.indexOf('customer_id') + 1;
    var wFidCol = wHeaders.indexOf('photo_file_id') + 1;
    var wDelCol = wHeaders.indexOf('photo_deleted') + 1;
    var wLastRow = wSheet.getLastRow();
    var chunkSize = 25000;
    for (var startR = 2; startR <= wLastRow; startR += chunkSize) {
      var take = Math.min(chunkSize, wLastRow - startR + 1);
      var custBlock = wSheet.getRange(startR, wCustCol, take, 1).getValues();
      for (var cr = 0; cr < custBlock.length; cr++) {
        if (String(custBlock[cr][0]) === cid) {
          var absRow = startR + cr;
          var rVals = wSheet.getRange(absRow, 1, 1, Math.max(wIdCol, wCustCol, wFidCol, wDelCol)).getValues()[0];
          washes.push({
            wash_id: rVals[wIdCol - 1],
            customer_id: rVals[wCustCol - 1],
            photo_file_id: rVals[wFidCol - 1],
            photo_deleted: rVals[wDelCol - 1]
          });
        }
      }
    }
  }

  var followups = readTable('Followups', { useCache: false }).filter(function (f) { return String(f.customer_id) === cid; });
  var auditRows = readTable('Audit', { useCache: false });
  var invoices = readTable('Invoices', { useCache: false }).filter(function (inv) { return String(inv.customer_id) === cid; });
  var payments = readTable('Payments', { useCache: false }).filter(function (p) { return String(p.customer_id) === cid; });

  return buildErasePlan({
    customer: cust,
    vehicles: vehicles,
    washes: washes,
    followups: followups,
    auditRows: auditRows,
    invoices: invoices,
    payments: payments
  });
}

function eraseDryRun() {
  var cid = String(getScriptProp('ERASE_CUSTOMER_ID') || '').trim();
  var plan = loadEraseContext_(cid);
  if (plan.active === 'Y') {
    throw new Error('Refusing erasure: customer ' + cid + ' is still active (stop customer first).');
  }
  var allowOpen = String(getScriptProp('ERASE_ALLOW_OPEN_BALANCE') || '').trim().toLowerCase() === 'yes';
  if ((plan.open_balance_paise > 0 || plan.credit_paise > 0) && !allowOpen) {
    throw new Error('Refusing erasure: customer ' + cid + ' has open balance/credit (set ERASE_ALLOW_OPEN_BALANCE=yes to override).');
  }
  Logger.log('eraseDryRun plan (counts only): ' + JSON.stringify(plan.counts) + ' open_balance_paise=' + plan.open_balance_paise + ' credit_paise=' + plan.credit_paise);
  return plan;
}

function eraseExecute() {
  var cid = String(getScriptProp('ERASE_CUSTOMER_ID') || '').trim();
  var confirmProp = String(getScriptProp('ERASE_CONFIRM') || '').trim();
  if (!confirmTextMatches(cid, confirmProp)) {
    throw new Error('Refusing eraseExecute: ERASE_CONFIRM must equal "ERASE ' + cid + '".');
  }

  var plan = eraseDryRun();

  // 1. Trash Drive files outside LockService; abort on non-missing errors before mutating Sheet
  var allFileIds = plan.wash_photo_file_ids.concat(plan.payment_screenshot_file_ids);
  for (var f = 0; f < allFileIds.length; f++) {
    var fid = String(allFileIds[f] || '').trim();
    if (!fid) continue;
    try {
      var driveFile = DriveApp.getFileById(fid);
      if (!driveFile.isTrashed()) {
        driveFile.setTrashed(true);
      }
    } catch (driveErr) {
      if (!isDriveMissingError_(driveErr)) {
        throw driveErr;
      }
    }
  }

  // 2. Anonymise customer and vehicles + D-40 marks under LockService (single non-nested lock)
  withScriptLock_(function () {
    var customers = readTable('Customers', { useCache: false });
    var curCust = customers.find(function (c) { return String(c.customer_id) === cid; });
    var nextVer = Number((curCust && curCust.token_version) || 0) + 1;

    var custSheet = getSS().getSheetByName('Customers');
    var cHeaders = SCHEMA.Customers;
    var cValues = custSheet.getDataRange().getValues();
    var cIdIdx = cHeaders.indexOf('customer_id');
    for (var r = 1; r < cValues.length; r++) {
      if (String(cValues[r][cIdIdx]) === cid) {
        var row = cValues[r].slice();
        row[cHeaders.indexOf('name')] = 'Erased ' + cid;
        row[cHeaders.indexOf('phone')] = '';
        row[cHeaders.indexOf('flat_or_address')] = '';
        row[cHeaders.indexOf('notes')] = '';
        row[cHeaders.indexOf('report_token_hash')] = '';
        row[cHeaders.indexOf('token_version')] = nextVer;
        custSheet.getRange(r + 1, 1, 1, cHeaders.length).setValues([row]);
        clearTableCache('Customers');
        break;
      }
    }

    var vehSheet = getSS().getSheetByName('Vehicles');
    if (vehSheet && vehSheet.getLastRow() >= 2) {
      var vHeaders = SCHEMA.Vehicles;
      var vValues = vehSheet.getDataRange().getValues();
      var vCustIdx = vHeaders.indexOf('customer_id');
      var vIdIdx = vHeaders.indexOf('vehicle_id');
      var vPlateIdx = vHeaders.indexOf('number_plate');
      var vModelIdx = vHeaders.indexOf('model');
      var vColIdx = vHeaders.indexOf('colour');
      var vActIdx = vHeaders.indexOf('active');
      var vChanged = false;
      for (var vr = 1; vr < vValues.length; vr++) {
        if (String(vValues[vr][vCustIdx]) === cid) {
          vValues[vr][vPlateIdx] = 'ERASED' + String(vValues[vr][vIdIdx]);
          vValues[vr][vModelIdx] = '';
          vValues[vr][vColIdx] = '';
          vValues[vr][vActIdx] = 'N';
          vChanged = true;
        }
      }
      if (vChanged) {
        vehSheet.getRange(2, 1, vValues.length - 1, vHeaders.length).setValues(vValues.slice(1));
        clearTableCache('Vehicles');
      }
    }

    // Mark wash photos deleted via contiguous unlocked helper (already inside LockService)
    var wSheet = getSS().getSheetByName('Washes');
    if (wSheet && wSheet.getLastRow() >= 2) {
      var wHeaders = SCHEMA.Washes;
      var wCustCol = wHeaders.indexOf('customer_id') + 1;
      var wLastRow = wSheet.getLastRow();
      var washRowNums = [];
      var wChunk = 25000;
      for (var ws = 2; ws <= wLastRow; ws += wChunk) {
        var wTake = Math.min(wChunk, wLastRow - ws + 1);
        var wCustVals = wSheet.getRange(ws, wCustCol, wTake, 1).getValues();
        for (var wr = 0; wr < wCustVals.length; wr++) {
          if (String(wCustVals[wr][0]) === cid) washRowNums.push(ws + wr);
        }
      }
      if (washRowNums.length > 0) {
        markPhotosDeletedUnlocked_(wSheet, washRowNums);
      }
    }
    SpreadsheetApp.flush();
  });

  scrubFollowups(cid);
  scrubAuditDetail([cid].concat(plan.vehicle_ids));

  // Clear Script Properties afterwards
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('ERASE_CUSTOMER_ID');
  props.deleteProperty('ERASE_CONFIRM');

  logAudit('system', 'EDITOR', 'eraseCustomer', cid, JSON.stringify(plan.counts), '');
  Logger.log('eraseExecute complete for ' + cid + ': ' + JSON.stringify(plan.counts));
  return plan;
}
