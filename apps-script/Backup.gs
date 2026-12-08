/**
 * File: apps-script/Backup.gs
 * Purpose: Weekly verified Google Sheet backup to /CarWash/Backups + prune to newest 8 (N-6, D-42)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Editor/trigger-only (not in ROLE_PERMISSIONS); never prune if verification fails; keep backups private (S-8).
 */

var BACKUP_KEEP_COUNT = 8;

function getBackupsFolder_() {
  var root = DriveApp.getRootFolder();
  var cwIter = root.getFoldersByName('CarWash');
  var cwFolder = cwIter.hasNext() ? cwIter.next() : root.createFolder('CarWash');
  var bkIter = cwFolder.getFoldersByName('Backups');
  return bkIter.hasNext() ? bkIter.next() : cwFolder.createFolder('Backups');
}

function verifyBackupSpreadsheet_(sourceSs, backupSs) {
  var srcSheets = sourceSs.getSheets();
  var dstSheets = backupSs.getSheets();
  var dstByName = {};
  for (var i = 0; i < dstSheets.length; i++) {
    dstByName[dstSheets[i].getName()] = dstSheets[i];
  }

  for (var s = 0; s < srcSheets.length; s++) {
    var src = srcSheets[s];
    var name = src.getName();
    var dst = dstByName[name];
    if (!dst) {
      return { ok: false, reason: 'Missing tab: ' + name };
    }
    var srcLastRow = src.getLastRow();
    var dstLastRow = dst.getLastRow();
    if (srcLastRow !== dstLastRow) {
      return { ok: false, reason: 'Row count mismatch on ' + name + ' (' + srcLastRow + ' vs ' + dstLastRow + ')' };
    }
    if (srcLastRow >= 1) {
      var srcLastCol = Math.max(src.getLastColumn(), 1);
      var dstLastCol = Math.max(dst.getLastColumn(), 1);
      if (srcLastCol !== dstLastCol) {
        return { ok: false, reason: 'Header column count mismatch on ' + name };
      }
      var srcHdr = src.getRange(1, 1, 1, srcLastCol).getValues()[0].map(String);
      var dstHdr = dst.getRange(1, 1, 1, dstLastCol).getValues()[0].map(String);
      if (JSON.stringify(srcHdr) !== JSON.stringify(dstHdr)) {
        return { ok: false, reason: 'Header mismatch on ' + name };
      }
    }
  }
  return { ok: true };
}

function runWeeklyBackup() {
  var t0 = Date.now();
  SpreadsheetApp.flush();

  var sourceSs = getSS();
  var sourceId = sourceSs.getId();
  var backupsFolder = getBackupsFolder_();
  var stamp = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd-HHmmss');
  var backupName = 'CarWash-backup-' + stamp;

  var copyFile = DriveApp.getFileById(sourceId).makeCopy(backupName, backupsFolder);
  var copyId = copyFile.getId();

  var verify;
  try {
    var backupSs = SpreadsheetApp.openById(copyId);
    verify = verifyBackupSpreadsheet_(sourceSs, backupSs);
  } catch (err) {
    verify = { ok: false, reason: err && err.message ? err.message : String(err) };
  }

  if (!verify.ok) {
    try { copyFile.setTrashed(true); } catch (e) {}
    logAudit('system', 'TRIGGER', 'backup.fail', 'Settings', verify.reason, '');
    throw new Error('Weekly backup verification failed: ' + verify.reason);
  }

  // Verified! Prune older matching backups (keep newest 8)
  var fileList = [];
  var iter = backupsFolder.getFiles();
  while (iter.hasNext()) {
    var f = iter.next();
    if (!f.isTrashed()) {
      fileList.push({ id: f.getId(), name: f.getName() });
    }
  }
  var pruned = pruneBackups(fileList, BACKUP_KEEP_COUNT);
  for (var t = 0; t < pruned.toTrash.length; t++) {
    try {
      DriveApp.getFileById(pruned.toTrash[t].id).setTrashed(true);
    } catch (trashErr) {}
  }

  var backupAtIso = toIstIso_(Date.now());
  var settingsRows = readTable('Settings', { useCache: false });
  if (settingsRows.length > 0) {
    updateRow('Settings', 'owner_slug', settingsRows[0].owner_slug, { last_backup_at: backupAtIso });
  }

  var summary = {
    name: backupName,
    kept: pruned.toKeep.length,
    trashed: pruned.toTrash.length,
    elapsed_ms: Date.now() - t0
  };
  logAudit('system', 'TRIGGER', 'backup.ok', 'Settings', JSON.stringify(summary), '');
  Logger.log('runWeeklyBackup summary: ' + JSON.stringify(summary));
  return summary;
}
