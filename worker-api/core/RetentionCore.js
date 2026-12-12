/**
 * File: worker-api/core/RetentionCore.js
 * Purpose: Pure photo retention candidate selection, cursor math, backup pruning, staleness, windowed schedule, and DPDP erasure planning
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Pure functions only, no Apps Script services, time passed in. Reuse photoState, BillingCore, ReportCore, ManageCore.
 */

var BACKUP_NAME_RE = /^CarWash-backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})$/;
var BACKUP_STALE_MS = 10 * 86400000;
var CLEANUP_STALE_MS = 3 * 86400000;

function widenWindowPlan() {
  return [45, 120, 400];
}

function isRowSettled(row) {
  if (!row) return true;
  return String(row.photo_deleted) === 'Y' || !String(row.photo_file_id || '').trim();
}

function advanceCursor(settledFlags, currentCursor) {
  var cursor = Number(currentCursor || 2);
  var flags = settledFlags || [];
  var advance = 0;
  for (var i = 0; i < flags.length; i++) {
    if (!flags[i]) break;
    advance++;
  }
  return cursor + advance;
}

function validateCursor(cursor, lastRow, prevRowSettled) {
  var c = parseInt(cursor, 10);
  var last = parseInt(lastRow, 10);
  if (!isFinite(c) || c < 2) return 2;
  if (!isFinite(last) || last < 2 || c > last + 1) return 2;
  if (c > 2 && !prevRowSettled) return 2;
  return c;
}

function selectCleanupCandidates(params) {
  var rows = params.rows || [];
  var cursor = Number(params.cursor || 2);
  var todayYmd = reportNormalizeYmd_(params.today);
  var retentionDays = Number(params.retentionDays || 90);
  var marginDays = params.marginDays !== undefined ? Number(params.marginDays) : 3;

  var stopAfterYmd = addDaysYmd_(todayYmd, -retentionDays + marginDays);
  var candidateRowNumbers = [];
  var candidates = [];
  var settledFlags = [];
  var scannedUpTo = cursor - 1;
  var stoppedEarly = false;

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var rowNum = r.rowNumber !== undefined ? Number(r.rowNumber) : (cursor + i);
    var washedYmd = reportNormalizeYmd_(r.washed_at);

    if (washedYmd && /^\d{4}-\d{2}-\d{2}$/.test(washedYmd) && washedYmd > stopAfterYmd) {
      stoppedEarly = true;
      break;
    }

    scannedUpTo = rowNum;
    settledFlags.push(isRowSettled(r));

    var fileId = String(r.photo_file_id || '').trim();
    if (String(r.photo_deleted) !== 'Y' && fileId) {
      var pState = photoState({
        wash: {
          washed_at: washedYmd,
          photo_file_id: fileId,
          photo_deleted: r.photo_deleted
        },
        retentionDays: retentionDays,
        today: todayYmd
      });
      if (pState === 'removed') {
        candidateRowNumbers.push(rowNum);
        candidates.push({
          rowNumber: rowNum,
          photo_file_id: fileId,
          washed_at: washedYmd
        });
      }
    }
  }

  return {
    candidateRowNumbers: candidateRowNumbers,
    candidates: candidates,
    newCursor: advanceCursor(settledFlags, cursor),
    scannedUpTo: scannedUpTo,
    stoppedEarly: stoppedEarly
  };
}

function parseBackupTimestamp_(name) {
  var m = BACKUP_NAME_RE.exec(String(name || '').trim());
  if (!m) return null;
  var y = parseInt(m[1], 10);
  var mo = parseInt(m[2], 10);
  var d = parseInt(m[3], 10);
  var hh = parseInt(m[4], 10);
  var mm = parseInt(m[5], 10);
  var ss = parseInt(m[6], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  if (hh > 23 || mm > 59 || ss > 59) return null;
  return m[1] + m[2] + m[3] + m[4] + m[5] + m[6];
}

function pruneBackups(files, keep) {
  var parsedKeep = parseInt(keep, 10);
  var keepCount = Math.max(1, isNaN(parsedKeep) ? 8 : parsedKeep);
  var matching = [];
  var ignored = [];
  for (var i = 0; i < (files || []).length; i++) {
    var f = files[i];
    var tsKey = parseBackupTimestamp_(f && f.name);
    if (tsKey) {
      matching.push({ file: f, tsKey: tsKey });
    } else {
      ignored.push(f);
    }
  }

  matching.sort(function (a, b) {
    if (b.tsKey !== a.tsKey) return b.tsKey.localeCompare(a.tsKey);
    return String(a.file.id || '').localeCompare(String(b.file.id || ''));
  });

  var toKeep = matching.slice(0, keepCount).map(function (x) { return x.file; });
  var toTrash = matching.slice(keepCount).map(function (x) { return x.file; });
  return {
    toKeep: toKeep,
    toTrash: toTrash,
    ignored: ignored
  };
}

function parseIsoOrIstMs_(ts) {
  if (!ts) return NaN;
  if (ts instanceof Date) return ts.getTime();
  var s = String(ts).trim();
  if (!s) return NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST$/.test(s)) {
    return Date.parse(s.slice(0, 10) + 'T' + s.slice(11, 19) + '+05:30');
  }
  return Date.parse(s);
}

function backupStale(lastBackupAt, nowMs) {
  var ms = parseIsoOrIstMs_(lastBackupAt);
  if (!isFinite(ms)) return true;
  var now = typeof nowMs === 'number' ? nowMs : Date.parse(nowMs);
  return (now - ms) > BACKUP_STALE_MS;
}

function cleanupStale(lastCleanupAt, nowMs) {
  var ms = parseIsoOrIstMs_(lastCleanupAt);
  if (!isFinite(ms)) return true;
  var now = typeof nowMs === 'number' ? nowMs : Date.parse(nowMs);
  return (now - ms) > CLEANUP_STALE_MS;
}

function confirmTextMatches(customerId, confirmStr) {
  var cid = String(customerId || '').trim();
  if (!cid) return false;
  return String(confirmStr || '').trim() === ('ERASE ' + cid);
}

function buildErasePlan(params) {
  var customer = params.customer || {};
  var cid = String(customer.customer_id || '').trim();
  var custName = String(customer.name || '').trim();
  var custVehicles = (params.vehicles || []).filter(function (v) { return String(v.customer_id) === cid; });
  var vehicleIds = custVehicles.map(function (v) { return String(v.vehicle_id); });
  var plates = custVehicles.map(function (v) { return String(v.number_plate || '').trim(); }).filter(Boolean);

  var custWashes = (params.washes || []).filter(function (w) { return String(w.customer_id) === cid; });
  var washIds = custWashes.map(function (w) { return String(w.wash_id); });
  var washPhotoFileIds = [];
  for (var i = 0; i < custWashes.length; i++) {
    var fid = String(custWashes[i].photo_file_id || '').trim();
    if (fid && String(custWashes[i].photo_deleted) !== 'Y') {
      washPhotoFileIds.push(fid);
    }
  }

  var custFollowups = (params.followups || []).filter(function (f) { return String(f.customer_id) === cid; });
  var targetSet = {};
  if (cid) targetSet[cid] = true;
  for (var v = 0; v < vehicleIds.length; v++) {
    targetSet[vehicleIds[v]] = true;
  }
  var custAuditCount = 0;
  var auditRows = params.auditRows || [];
  for (var a = 0; a < auditRows.length; a++) {
    if (targetSet[String(auditRows[a].target || '')]) {
      custAuditCount++;
    }
  }

  var custInvoices = (params.invoices || []).filter(function (inv) { return String(inv.customer_id) === cid; });
  var openBalancePaise = 0;
  var creditPaise = 0;
  var retainedInvPiiCount = 0;
  var piiTerms = (custName ? [custName.toLowerCase()] : []).concat(plates.map(function (p) { return p.toLowerCase(); }));

  function containsPii(text) {
    var lower = String(text || '').toLowerCase();
    for (var t = 0; t < piiTerms.length; t++) {
      if (piiTerms[t] && lower.indexOf(piiTerms[t]) !== -1) return true;
    }
    return false;
  }

  for (var j = 0; j < custInvoices.length; j++) {
    var balPaise = safeReportPaise_(custInvoices[j].balance);
    if (balPaise > 0) openBalancePaise += balPaise;
    else if (balPaise < 0) creditPaise += (-balPaise);
    if (containsPii(custInvoices[j].line_items_json)) {
      retainedInvPiiCount++;
    }
  }

  var custPayments = (params.payments || []).filter(function (p) { return String(p.customer_id) === cid; });
  var paymentScreenshotFileIds = [];
  var retainedPayPiiCount = 0;
  for (var k = 0; k < custPayments.length; k++) {
    var sfid = String(custPayments[k].screenshot_file_id || '').trim();
    if (sfid) paymentScreenshotFileIds.push(sfid);
    if (containsPii(custPayments[k].reason) || containsPii(custPayments[k].utr)) {
      retainedPayPiiCount++;
    }
  }

  return {
    customer_id: cid,
    active: String(customer.active || ''),
    open_balance_paise: openBalancePaise,
    credit_paise: creditPaise,
    vehicle_ids: vehicleIds,
    wash_ids: washIds,
    wash_photo_file_ids: washPhotoFileIds,
    payment_screenshot_file_ids: paymentScreenshotFileIds,
    counts: {
      vehicles: vehicleIds.length,
      washes_total: custWashes.length,
      washes_with_photo: washPhotoFileIds.length,
      payment_screenshots: paymentScreenshotFileIds.length,
      followups: custFollowups.length,
      audit_rows: custAuditCount,
      retained_invoices: custInvoices.length,
      retained_payments: custPayments.length,
      retained_invoices_with_pii: retainedInvPiiCount,
      retained_payments_with_pii: retainedPayPiiCount
    }
  };
}
