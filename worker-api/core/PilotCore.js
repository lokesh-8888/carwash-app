/**
 * File: worker-api/core/PilotCore.js
 * Purpose: Pure daily pilot wash summary (counts and IDs only, zero PII) (D-60)
 * Owning phase: Phase 7 (v0.0.8)
 * Rule: Pure functions only, no Apps Script services, time passed in via todayYmd.
 */

function pilotAddDaysYmd_(ymd, deltaDays) {
  var parts = String(ymd || '').split('-');
  var dt = new Date(Date.UTC(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10) + deltaDays));
  var m = dt.getUTCMonth() + 1;
  var d = dt.getUTCDate();
  return dt.getUTCFullYear() + '-' + (m < 10 ? '0' + m : String(m)) + '-' + (d < 10 ? '0' + d : String(d));
}

function clampPilotDays_(raw) {
  var n = parseInt(raw, 10);
  if (!isFinite(n) || n < 1) return 7;
  if (n > 31) return 31;
  return n;
}

function buildPilotSummary(params) {
  var p = params || {};
  var daysCount = clampPilotDays_(p.days === undefined || p.days === null || p.days === '' ? 7 : p.days);
  var todayYmd = reportNormalizeYmd_(p.todayYmd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    throw new Error('BAD_REQUEST: Valid todayYmd is required.');
  }

  var customers = p.customers || [];
  var custById = {};
  for (var c = 0; c < customers.length; c++) {
    var cu = customers[c];
    var cid = String(cu.customer_id || '').trim();
    if (!cid) continue;
    custById[cid] = {
      start_date: reportNormalizeYmd_(cu.start_date),
      end_date: reportNormalizeYmd_(cu.end_date)
    };
  }

  var vehicles = (p.vehicles || []).map(function (v) {
    return {
      vehicle_id: String(v.vehicle_id || '').trim(),
      customer_id: String(v.customer_id || '').trim(),
      active: String(v.active || '').trim()
    };
  });

  var washesByDay = {};
  var washes = p.washes || [];
  for (var w = 0; w < washes.length; w++) {
    var wash = washes[w];
    var parts = reportIstParts_(wash.washed_at);
    if (!parts || !parts.ymd) continue;
    if (!washesByDay[parts.ymd]) washesByDay[parts.ymd] = [];
    washesByDay[parts.ymd].push({
      vehicle_id: String(wash.vehicle_id || '').trim(),
      worker_id: String(wash.worker_id || '').trim(),
      source: String(wash.source || '').trim(),
      photo_file_id: String(wash.photo_file_id || '').trim()
    });
  }

  var startYmd = pilotAddDaysYmd_(todayYmd, -(daysCount - 1));
  var dayRows = [];
  var lastCompleteDay = pilotAddDaysYmd_(todayYmd, -1);
  var missedIds = [];
  var missedTotal = 0;

  for (var offset = 0; offset < daysCount; offset++) {
    var day = pilotAddDaysYmd_(startYmd, offset);
    var eligibleIds = [];
    var eligibleSet = {};
    for (var vi = 0; vi < vehicles.length; vi++) {
      var veh = vehicles[vi];
      if (!veh.vehicle_id || veh.active !== 'Y') continue;
      var cust = custById[veh.customer_id];
      if (!cust) continue;
      if (cust.start_date && day < cust.start_date) continue;
      if (cust.end_date && day > cust.end_date) continue;
      eligibleIds.push(veh.vehicle_id);
      eligibleSet[veh.vehicle_id] = true;
    }

    var list = washesByDay[day] || [];
    var vehSeen = {};
    var activeWashed = {};
    var byWorker = {};
    var lateCount = 0;
    var washAgainCount = 0;
    var blankPhotoCount = 0;

    for (var wi = 0; wi < list.length; wi++) {
      var item = list[wi];
      if (item.vehicle_id) {
        if (Object.prototype.hasOwnProperty.call(vehSeen, item.vehicle_id)) {
          washAgainCount += 1;
        } else {
          vehSeen[item.vehicle_id] = true;
        }
        if (Object.prototype.hasOwnProperty.call(eligibleSet, item.vehicle_id)) {
          activeWashed[item.vehicle_id] = true;
        }
      }
      var wid = item.worker_id || 'UNKNOWN';
      byWorker[wid] = (byWorker[wid] || 0) + 1;
      if (item.source === 'late') lateCount += 1;
      if (!item.photo_file_id) blankPhotoCount += 1;
    }

    var activeCount = eligibleIds.length;
    var activeWashedCount = Object.keys(activeWashed).length;
    var coveragePct = activeCount > 0 ? Math.round((activeWashedCount / activeCount) * 1000) / 10 : 0;

    dayRows.push({
      day: day,
      total_washes: list.length,
      distinct_vehicles: Object.keys(vehSeen).length,
      active_vehicles: activeCount,
      coverage_percent: coveragePct,
      washes_by_worker: byWorker,
      late_log_count: lateCount,
      wash_again_count: washAgainCount,
      blank_photo_count: blankPhotoCount
    });

    if (day === lastCompleteDay) {
      for (var mi = 0; mi < eligibleIds.length; mi++) {
        var eid = eligibleIds[mi];
        if (!Object.prototype.hasOwnProperty.call(vehSeen, eid)) {
          missedTotal += 1;
          if (missedIds.length < 50) {
            missedIds.push(eid);
          }
        }
      }
    }
  }

  return {
    start_day: startYmd,
    today: todayYmd,
    days_requested: daysCount,
    days: dayRows,
    last_complete_day: lastCompleteDay,
    missed_vehicle_total: missedTotal,
    missed_vehicle_ids: missedIds
  };
}
