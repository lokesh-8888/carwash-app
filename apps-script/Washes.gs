/**
 * File: apps-script/Washes.gs
 * Purpose: Worker wash-logging and today/yesterday vehicle list endpoints
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Washes is append-only; keep slow Drive upload OUTSIDE LockService (D-14).
 */

function normalizeWashTimestamp_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, 'Asia/Kolkata', "yyyy-MM-dd'T'HH:mm:ss'+05:30'");
  }
  return String(val).trim();
}

function readWashesNormalized_() {
  return readTable('Washes', { useCache: false }).map(function (w) {
    return Object.assign({}, w, { washed_at: normalizeWashTimestamp_(w.washed_at) });
  });
}

function countWorkerWashesForDay_(washes, workerId, dayIstStr) {
  var count = 0;
  for (var i = 0; i < washes.length; i++) {
    if (String(washes[i].worker_id) === String(workerId) && washRowIstDay_(washes[i].washed_at) === dayIstStr) {
      count++;
    }
  }
  return count;
}

function workerListToday(actor, payload) {
  var nowMs = Date.now();
  var dayIstStr = (payload && payload.day === 'yesterday') ? yesterdayIst(nowMs) : istDay(nowMs);
  var vehicles = readTable('Vehicles');
  var customers = readTable('Customers');
  var washes = readWashesSince(dayIstStr + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS);

  var built = buildTodayList({
    vehicles: vehicles,
    customers: customers,
    washesToday: washes,
    workerId: actor.id,
    dayIst: dayIstStr
  });

  return {
    day: dayIstStr,
    server_time: nowIstString(),
    my_count: built.my_count,
    vehicles: built.vehicles
  };
}

function workerMyCount(actor) {
  var dayIstStr = istDay(Date.now());
  var washes = readWashesSince(dayIstStr + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS);
  return {
    day: dayIstStr,
    my_count: countWorkerWashesForDay_(washes, actor.id, dayIstStr)
  };
}

function workerLogWash(actor, payload) {
  var valid;
  try {
    valid = validateLogWash(payload);
  } catch (err) {
    rethrowCoreError_(err);
  }

  // Verify active vehicle and active customer
  var vehicles = readTable('Vehicles');
  var customers = readTable('Customers');
  var activeCustIds = {};
  for (var c = 0; c < customers.length; c++) {
    if (String(customers[c].active) === 'Y') {
      activeCustIds[String(customers[c].customer_id)] = true;
    }
  }
  var matchedVeh = null;
  for (var v = 0; v < vehicles.length; v++) {
    var veh = vehicles[v];
    if (String(veh.vehicle_id) === valid.vehicleId && String(veh.active) === 'Y' && activeCustIds[String(veh.customer_id)]) {
      matchedVeh = veh;
      break;
    }
  }
  if (!matchedVeh) {
    throw new AppError_('NOT_FOUND', 'Vehicle not found or inactive.', false);
  }

  var nowMs = Date.now();
  var resolved = resolveWashedAt({
    day: valid.day,
    capturedAt: valid.capturedAt,
    now: nowMs
  });

  // Pre-upload duplicate check (outside lock; CacheService + 14-day window per D-41)
  var cachedPre = getIdempCached_('logWash', valid.washId);
  if (cachedPre) {
    return {
      wash_id: String(cachedPre.wash_id),
      washed_at: cachedPre.washed_at,
      duplicate: true,
      my_count: Number(cachedPre.my_count || 0)
    };
  }
  var dedupSinceIso = addDaysYmd_(istDay(nowMs), -14) + 'T00:00:00+05:30';
  var preWashes = readWashesSince(dedupSinceIso, DEFAULT_WINDOW_MARGIN_MS);
  var preDup = decideDuplicate({
    existingWashes: preWashes,
    washId: valid.washId,
    vehicleId: valid.vehicleId,
    dayIst: resolved.dayIst,
    confirmAgain: valid.confirmAgain
  });

  if (preDup.decision === 'DUPLICATE_ID') {
    return {
      wash_id: String(preDup.existing.wash_id),
      washed_at: preDup.existing.washed_at,
      duplicate: true,
      my_count: countWorkerWashesForDay_(preWashes, actor.id, resolved.dayIst)
    };
  }
  if (preDup.decision === 'ALREADY_WASHED') {
    throw new AppError_('ALREADY_WASHED', 'Already washed at ' + preDup.existingWashedAt, false);
  }

  // Upload photo OUTSIDE LockService (D-14)
  var folderMonth = resolved.dayIst.slice(0, 7);
  var uploaded = uploadPrivateJpegPhoto(valid.photoBase64, valid.washId + '.jpg', folderMonth);

  var trashUploadedAfter = false;
  var finalResult;
  try {
    finalResult = withScriptLock_(function () {
      var cachedLocked = getIdempCached_('logWash', valid.washId);
      if (cachedLocked) {
        trashUploadedAfter = true;
        return {
          wash_id: String(cachedLocked.wash_id),
          washed_at: cachedLocked.washed_at,
          duplicate: true,
          my_count: Number(cachedLocked.my_count || 0)
        };
      }

      var lockedWashes = readWashesSince(dedupSinceIso, DEFAULT_WINDOW_MARGIN_MS);
      var dup2 = decideDuplicate({
        existingWashes: lockedWashes,
        washId: valid.washId,
        vehicleId: valid.vehicleId,
        dayIst: resolved.dayIst,
        confirmAgain: valid.confirmAgain
      });

      if (dup2.decision === 'DUPLICATE_ID') {
        trashUploadedAfter = true;
        var dupCount = countWorkerWashesForDay_(lockedWashes, actor.id, resolved.dayIst);
        putIdempCached_('logWash', valid.washId, {
          wash_id: String(dup2.existing.wash_id),
          washed_at: dup2.existing.washed_at,
          my_count: dupCount
        });
        return {
          wash_id: String(dup2.existing.wash_id),
          washed_at: dup2.existing.washed_at,
          duplicate: true,
          my_count: dupCount
        };
      }
      if (dup2.decision === 'ALREADY_WASHED') {
        throw new AppError_('ALREADY_WASHED', 'Already washed at ' + dup2.existingWashedAt, false);
      }

      var row = {
        wash_id: valid.washId,
        vehicle_id: valid.vehicleId,
        customer_id: String(matchedVeh.customer_id),
        worker_id: actor.id,
        washed_at: resolved.washedAt,
        photo_file_id: uploaded.fileId,
        photo_deleted: 'N',
        source: resolved.source
      };

      var headers = SCHEMA.Washes;
      var sheet = getSS().getSheetByName('Washes');
      var matrixRow = headers.map(function (h) {
        var raw = Object.prototype.hasOwnProperty.call(row, h) && row[h] !== undefined ? row[h] : '';
        return sanitizeCellForSheet_('Washes', h, raw);
      });
      var startRow = Math.max(sheet.getLastRow() + 1, 2);
      applyTextFormatToRange_(sheet, 'Washes', startRow, 1);
      sheet.getRange(startRow, 1, 1, headers.length).setValues([matrixRow]);
      SpreadsheetApp.flush();

      var newCount = countWorkerWashesForDay_(lockedWashes, actor.id, resolved.dayIst) + 1;
      putIdempCached_('logWash', valid.washId, {
        wash_id: row.wash_id,
        washed_at: row.washed_at,
        my_count: newCount
      });

      return {
        wash_id: row.wash_id,
        washed_at: row.washed_at,
        duplicate: false,
        my_count: newCount
      };
    });
    if (trashUploadedAfter) {
      trashDriveFile_(uploaded.fileId);
    }
  } catch (err) {
    trashDriveFile_(uploaded.fileId);
    if (err && err.code) {
      throw err;
    }
    throw new AppError_('SERVER_ERROR', 'Could not save wash. Please try again.', true);
  }

  // Audit only for late, clock_adjusted, or confirmAgain
  if (!finalResult.duplicate && (valid.day === 'yesterday' || resolved.adjusted || valid.confirmAgain)) {
    var notes = [];
    if (valid.day === 'yesterday') notes.push('late submitted_at=' + nowIstString());
    if (resolved.adjusted) notes.push('clock_adjusted');
    if (valid.confirmAgain) notes.push('confirmAgain');
    logAudit(actor.role, actor.id, 'worker.logWash', valid.vehicleId, notes.join('; '), actor.deviceId);
  }

  return finalResult;
}
