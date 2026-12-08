/**
 * File: apps-script/Restore.gs
 * Purpose: Editor-only backup verification, restore switch, and undo-restore tooling (D-51, S-6)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: NOT in ROLE_PERMISSIONS; reads inputs from Script Properties (RESTORE_SHEET_ID, RESTORE_CONFIRM, RESTORE_FORCE, PREVIOUS_SHEET_ID).
 */

function verifyBackupForSheetId_(backupSheetId, opts) {
  var bid = String(backupSheetId || '').trim();
  if (!bid) {
    throw new Error('RESTORE_SHEET_ID Script Property is required.');
  }
  var backupSs = SpreadsheetApp.openById(bid);
  var allowMissingLive = Boolean(opts && opts.allowMissingLive);
  var liveSs = null;
  try {
    liveSs = getSS();
  } catch (liveErr) {
    if (!allowMissingLive) {
      throw liveErr;
    }
  }

  var errors = [];
  var rowDiffs = [];
  var tabNames = Object.keys(SCHEMA);

  for (var i = 0; i < tabNames.length; i++) {
    var name = tabNames[i];
    var expectedHdr = SCHEMA[name];
    var bSheet = backupSs.getSheetByName(name);
    var lSheet = liveSs ? liveSs.getSheetByName(name) : null;
    var bRows = bSheet ? Math.max(0, bSheet.getLastRow() - 1) : -1;
    var lRows = lSheet ? Math.max(0, lSheet.getLastRow() - 1) : -1;
    rowDiffs.push({ tab: name, liveRows: lRows, backupRows: bRows });

    if (!bSheet) {
      errors.push({ check: 'missing_tab', id: name });
      continue;
    }
    var lastCol = Math.max(bSheet.getLastColumn(), 1);
    var actualHdr = bSheet.getLastRow() >= 1
      ? bSheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String)
      : [];
    if (actualHdr.length !== expectedHdr.length || JSON.stringify(actualHdr) !== JSON.stringify(expectedHdr)) {
      errors.push({ check: 'header_mismatch', id: name });
    }
  }

  if (liveSs) {
    var liveSettings = readTableFromSpreadsheet_(liveSs, 'Settings');
    var backupSettings = readTableFromSpreadsheet_(backupSs, 'Settings');
    var lSlug = liveSettings.length ? String(liveSettings[0].owner_slug || '').trim() : '';
    var bSlug = backupSettings.length ? String(backupSettings[0].owner_slug || '').trim() : '';
    if (lSlug && bSlug && lSlug !== bSlug) {
      errors.push({ check: 'owner_slug_mismatch', id: 'backup=' + bSlug + ', live=' + lSlug });
    }
  }

  var integrity = runIntegrityChecksOnSpreadsheet_(backupSs, todayIstYmd_());
  var allErrors = errors.concat(integrity.errors);
  var ok = allErrors.length === 0;

  return {
    ok: ok,
    backupSheetId: bid,
    last6: bid.slice(-6),
    rowDiffs: rowDiffs,
    errors: allErrors,
    warnings: integrity.warnings,
    counts: integrity.counts
  };
}

function verifyBackup() {
  var bid = String(getScriptProp('RESTORE_SHEET_ID') || '').trim();
  var res = verifyBackupForSheetId_(bid);
  var status = res.ok ? 'PASS' : 'FAIL';
  Logger.log('verifyBackup ' + status + ' (last6=' + res.last6 + '): counts=' + JSON.stringify(res.counts));
  Logger.log('Row diffs (live vs backup): ' + JSON.stringify(res.rowDiffs));
  if (!res.ok) {
    Logger.log('Backup errors: ' + JSON.stringify(res.errors));
  } else {
    Logger.log('To apply restore, set RESTORE_CONFIRM = "RESTORE ' + res.last6 + '" and run applyRestore().');
  }
  return res;
}

function appendRestoreAuditToSheet_(ss, actionName, detailObj) {
  var sheet = ss.getSheetByName('Audit');
  if (!sheet) return;
  var headers = SCHEMA.Audit;
  var rowObj = {
    audit_id: generateId('AUD'),
    at: nowIstString(),
    actor_role: 'system',
    actor_id: 'EDITOR',
    action: actionName,
    target: 'Settings',
    detail: JSON.stringify(detailObj),
    device_id: ''
  };
  var matrixRow = headers.map(function (h) {
    return Object.prototype.hasOwnProperty.call(rowObj, h) && rowObj[h] !== undefined ? rowObj[h] : '';
  });
  var startRow = Math.max(sheet.getLastRow() + 1, 2);
  applyTextFormatToRange_(sheet, 'Audit', startRow, 1);
  sheet.getRange(startRow, 1, 1, headers.length).setValues([matrixRow]);
  SpreadsheetApp.flush();
}

function clearRestoreProps_(props) {
  props.deleteProperty('RESTORE_SHEET_ID');
  props.deleteProperty('RESTORE_CONFIRM');
  props.deleteProperty('RESTORE_FORCE');
}

function applyRestore() {
  var props = PropertiesService.getScriptProperties();
  var bid = String(props.getProperty('RESTORE_SHEET_ID') || '').trim();
  if (!bid) {
    throw new Error('RESTORE_SHEET_ID Script Property is required.');
  }
  var confirm = String(props.getProperty('RESTORE_CONFIRM') || '').trim();
  var expectedConfirm = 'RESTORE ' + bid.slice(-6);
  if (confirm !== expectedConfirm) {
    throw new Error('Refusing applyRestore: RESTORE_CONFIRM must equal "' + expectedConfirm + '".');
  }

  var force = String(props.getProperty('RESTORE_FORCE') || '').trim() === 'yes';
  return withScriptLock_(function () {
    var verify = verifyBackupForSheetId_(bid, { allowMissingLive: force });
    if (!verify.ok && !force) {
      throw new Error('Refusing applyRestore: backup failed verification (' + verify.errors.length + ' errors). Set RESTORE_FORCE=yes to override.');
    }

    var currentId = String(props.getProperty('SHEET_ID') || '');
    if (currentId) {
      props.setProperty('PREVIOUS_SHEET_ID', currentId);
    }
    props.setProperty('SHEET_ID', bid);
    clearAllTableCaches(currentId);

    var restoredSs = SpreadsheetApp.openById(bid);
    appendRestoreAuditToSheet_(restoredSs, 'restore', verify.counts);
    props.setProperty('LAST_RESTORE_AT', nowIsoString());
    clearRestoreProps_(props);

    Logger.log('applyRestore complete. Active SHEET_ID switched (last6=' + bid.slice(-6) + '). Reminder: entries created after this backup are NOT present.');
    return { ok: true, restoredLast6: bid.slice(-6), counts: verify.counts };
  });
}

function undoRestore() {
  var props = PropertiesService.getScriptProperties();
  var prevId = String(props.getProperty('PREVIOUS_SHEET_ID') || '').trim();
  if (!prevId) {
    throw new Error('PREVIOUS_SHEET_ID Script Property is missing.');
  }
  var confirm = String(props.getProperty('RESTORE_CONFIRM') || '').trim();
  var expectedConfirm = 'RESTORE ' + prevId.slice(-6);
  if (confirm !== expectedConfirm) {
    throw new Error('Refusing undoRestore: RESTORE_CONFIRM must equal "' + expectedConfirm + '".');
  }

  var force = String(props.getProperty('RESTORE_FORCE') || '').trim() === 'yes';
  return withScriptLock_(function () {
    var verify = verifyBackupForSheetId_(prevId, { allowMissingLive: force });
    if (!verify.ok && !force) {
      throw new Error('Refusing undoRestore: previous Sheet failed verification (' + verify.errors.length + ' errors).');
    }

    var curId = String(props.getProperty('SHEET_ID') || '');
    props.setProperty('SHEET_ID', prevId);
    props.deleteProperty('PREVIOUS_SHEET_ID');
    clearAllTableCaches(curId);

    var prevSs = SpreadsheetApp.openById(prevId);
    appendRestoreAuditToSheet_(prevSs, 'undoRestore', verify.counts);
    clearRestoreProps_(props);

    Logger.log('undoRestore complete. Restored previous SHEET_ID (last6=' + prevId.slice(-6) + ').');
    return { ok: true, restoredLast6: prevId.slice(-6), counts: verify.counts };
  });
}
