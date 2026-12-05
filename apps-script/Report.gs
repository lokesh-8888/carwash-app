/**
 * File: apps-script/Report.gs
 * Purpose: Customer report and wash-photo endpoints (D-31, D-34, D-35, D-37, S-11, S-17)
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: Read-only; no money data cached in CacheService; never return Drive fileId or another customer's data.
 */

function readWashesWindow_(windowStartIso) {
  var sheet = getSS().getSheetByName('Washes');
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var headers = SCHEMA.Washes;
  var washedAtColIdx = headers.indexOf('washed_at') + 1;
  var colMatrix = sheet.getRange(2, washedAtColIdx, lastRow - 1, 1).getValues();
  var washedAtCol = colMatrix.map(function (r) { return r[0]; });

  var win = findWindowStartRow(washedAtCol, windowStartIso, DEFAULT_WINDOW_MARGIN_MS);
  if (win.rowCount <= 0) return [];

  var matrix = sheet.getRange(win.sheetRow, 1, win.rowCount, headers.length).getValues();
  var rows = [];
  for (var r = 0; r < matrix.length; r++) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = matrix[r][c];
    }
    obj.washed_at = normalizeWashTimestamp_(obj.washed_at);
    rows.push(obj);
  }
  return rows;
}

function findWashById_(washId) {
  var sheet = getSS().getSheetByName('Washes');
  if (!sheet) return null;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;

  var headers = SCHEMA.Washes;
  var idIdx = headers.indexOf('wash_id');
  var idMatrix = sheet.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
  for (var r = idMatrix.length - 1; r >= 0; r--) {
    if (String(idMatrix[r][0]) === washId) {
      var rowArr = sheet.getRange(r + 2, 1, 1, headers.length).getValues()[0];
      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = rowArr[c];
      }
      obj.washed_at = normalizeWashTimestamp_(obj.washed_at);
      return obj;
    }
  }
  return null;
}

function customerReport(actor, payload) {
  var todayYmd = todayIstYmd_();
  var win;
  try {
    win = monthWindow(payload && payload.month, todayYmd);
  } catch (err) {
    rethrowCoreError_(err);
  }

  var settingsRows = readTable('Settings');
  var settings = settingsRows.length ? settingsRows[0] : {};
  var cid = String(actor.customer.customer_id || '').trim();
  if (!cid) {
    throw new AppError_('UNAUTHENTICATED', 'Link not valid.', false);
  }
  var vehicles = readTable('Vehicles').filter(function (v) {
    return String(v.customer_id) === cid;
  });
  var normCustomer = Object.assign({}, actor.customer, {
    start_date: normalizeYmd_(actor.customer.start_date),
    end_date: normalizeYmd_(actor.customer.end_date)
  });

  var invoices = readTable('Invoices', { useCache: false })
    .filter(function (inv) { return String(inv.customer_id) === cid; })
    .map(function (inv) {
      return Object.assign({}, inv, {
        month: normalizeMonth_(inv.month),
        created_at: normalizeIso_(inv.created_at)
      });
    });

  var payments = readTable('Payments', { useCache: false })
    .filter(function (p) { return String(p.customer_id) === cid; })
    .map(function (p) {
      return Object.assign({}, p, {
        paid_on: normalizeYmd_(p.paid_on),
        marked_at: normalizeIso_(p.marked_at)
      });
    });

  var washes = readWashesWindow_(win.startDate + 'T00:00:00+05:30')
    .filter(function (w) { return String(w.customer_id) === cid; });

  return shapeReport({
    asOf: nowIstString(),
    today: todayYmd,
    month: win.month,
    settings: settings,
    customer: normCustomer,
    vehicles: vehicles,
    washes: washes,
    invoices: invoices,
    payments: payments
  });
}

function customerWashPhoto(actor, payload) {
  var washId = String((payload && payload.washId) || '').trim();
  if (!washId) {
    throw new AppError_('BAD_REQUEST', 'washId is required.', false);
  }

  var matchedWash = findWashById_(washId);
  if (!matchedWash || String(matchedWash.customer_id) !== String(actor.id)) {
    throw new AppError_('NOT_FOUND', 'Photo not found.', false);
  }

  var settingsRows = readTable('Settings');
  var settings = settingsRows.length ? settingsRows[0] : {};
  var retentionDays = Number(settings.photo_retention_days || 90);
  var todayYmd = todayIstYmd_();
  var washedYmd = reportNormalizeYmd_(matchedWash.washed_at);

  var pState = photoState({
    wash: {
      photo_deleted: matchedWash.photo_deleted,
      photo_file_id: matchedWash.photo_file_id,
      washed_at: washedYmd
    },
    retentionDays: retentionDays,
    today: todayYmd
  });

  var fileId = String(matchedWash.photo_file_id || '').trim();
  if (pState === 'removed' || !fileId) {
    throw new AppError_('NOT_FOUND', 'Photo removed.', false);
  }

  var file;
  try {
    file = DriveApp.getFileById(fileId);
    if (file.isTrashed()) {
      throw new AppError_('NOT_FOUND', 'Photo removed.', false);
    }
  } catch (e) {
    if (e && e.code) throw e;
    throw new AppError_('NOT_FOUND', 'Photo removed.', false);
  }

  var blob = null;
  var isThumbnail = false;
  if (payload && payload.thumbnail === true) {
    blob = file.getThumbnail();
    if (blob) isThumbnail = true;
  }
  if (!blob) {
    blob = file.getBlob();
  }

  var mimeType = blob.getContentType() || 'image/jpeg';
  var bytes = blob.getBytes();
  return {
    wash_id: String(matchedWash.wash_id),
    isThumbnail: isThumbnail,
    sizeBytes: bytes.length,
    dataUrl: 'data:' + mimeType + ';base64,' + Utilities.base64Encode(bytes)
  };
}
