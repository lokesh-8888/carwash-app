/**
 * File: worker-api/core/WashCore.js
 * Purpose: Pure wash-logging logic (IST day/yesterday, washId validation, D-15 washed_at, D-16 duplicate rules, today list)
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Pure functions only, no Apps Script services, so Node can test it. Time ("now") is always passed in.
 */

var IST_OFFSET_MS = 330 * 60 * 1000;
var MAX_FUTURE_MS = 5 * 60 * 1000;
var MAX_PAST_MS = 36 * 60 * 60 * 1000;

function toIstIso_(ms) {
  var d = new Date(ms + IST_OFFSET_MS);
  var y = d.getUTCFullYear();
  var m = String(d.getUTCMonth() + 1).padStart ? String(d.getUTCMonth() + 1).padStart(2, '0') : ('0' + (d.getUTCMonth() + 1)).slice(-2);
  var day = ('0' + d.getUTCDate()).slice(-2);
  var hh = ('0' + d.getUTCHours()).slice(-2);
  var mm = ('0' + d.getUTCMinutes()).slice(-2);
  var ss = ('0' + d.getUTCSeconds()).slice(-2);
  return y + '-' + m + '-' + day + 'T' + hh + ':' + mm + ':' + ss + '+05:30';
}

function istDay(dateMs) {
  return toIstIso_(dateMs).slice(0, 10);
}

function yesterdayIst(nowMs) {
  var today = istDay(nowMs);
  var utcMidnight = Date.parse(today + 'T00:00:00Z');
  var prev = new Date(utcMidnight - 86400000);
  return prev.toISOString().slice(0, 10);
}

function isValidWashId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id);
}

function resolveWashedAt(params) {
  var day = params.day === 'yesterday' ? 'yesterday' : 'today';
  var nowMs = typeof params.now === 'number' ? params.now : Date.parse(params.now);

  if (day === 'yesterday') {
    return {
      washedAt: yesterdayIst(nowMs) + 'T23:59:00+05:30',
      adjusted: false,
      source: 'late',
      dayIst: yesterdayIst(nowMs)
    };
  }

  var capMs = params.capturedAt ? Date.parse(String(params.capturedAt)) : NaN;
  if (!isFinite(capMs) || capMs > nowMs + MAX_FUTURE_MS || capMs < nowMs - MAX_PAST_MS) {
    return {
      washedAt: toIstIso_(nowMs),
      adjusted: true,
      source: 'app',
      dayIst: istDay(nowMs)
    };
  }

  return {
    washedAt: toIstIso_(capMs),
    adjusted: false,
    source: 'app',
    dayIst: istDay(capMs)
  };
}

function washRowIstDay_(washedAtVal) {
  var s = String(washedAtVal || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && s.indexOf('Z') === -1 && s.indexOf('GMT') === -1) {
    return s.slice(0, 10);
  }
  var ms = Date.parse(s);
  return isFinite(ms) ? istDay(ms) : s.slice(0, 10);
}

function decideDuplicate(params) {
  var existingWashes = params.existingWashes || [];
  var washId = String(params.washId || '');
  var vehicleId = String(params.vehicleId || '');
  var dayIstStr = String(params.dayIst || '');
  var confirmAgain = Boolean(params.confirmAgain);

  for (var i = 0; i < existingWashes.length; i++) {
    if (String(existingWashes[i].wash_id) === washId) {
      return { decision: 'DUPLICATE_ID', existing: existingWashes[i] };
    }
  }

  if (!confirmAgain) {
    for (var j = 0; j < existingWashes.length; j++) {
      var w = existingWashes[j];
      if (String(w.vehicle_id) === vehicleId && washRowIstDay_(w.washed_at) === dayIstStr) {
        return { decision: 'ALREADY_WASHED', existingWashedAt: String(w.washed_at) };
      }
    }
  }

  return { decision: 'NEW' };
}

function buildTodayList(params) {
  var vehicles = params.vehicles || [];
  var customers = params.customers || [];
  var washesToday = params.washesToday || [];
  var workerId = String(params.workerId || '');
  var dayIstStr = String(params.dayIst || '');

  var activeCustomerFirstName = {};
  for (var i = 0; i < customers.length; i++) {
    var c = customers[i];
    if (String(c.active) === 'Y') {
      var firstName = String(c.name || '').trim().split(/\s+/)[0] || '';
      activeCustomerFirstName[String(c.customer_id)] = firstName;
    }
  }

  var washedByVehicle = {};
  var myCount = 0;
  for (var j = 0; j < washesToday.length; j++) {
    var w = washesToday[j];
    if (washRowIstDay_(w.washed_at) !== dayIstStr) continue;
    var vid = String(w.vehicle_id);
    if (!washedByVehicle[vid] || String(w.washed_at) > washedByVehicle[vid]) {
      washedByVehicle[vid] = String(w.washed_at);
    }
    if (String(w.worker_id) === workerId) {
      myCount++;
    }
  }

  var unwashed = [];
  var washed = [];
  for (var k = 0; k < vehicles.length; k++) {
    var v = vehicles[k];
    var cid = String(v.customer_id);
    if (String(v.active) !== 'Y' || !Object.prototype.hasOwnProperty.call(activeCustomerFirstName, cid)) {
      continue;
    }
    var plate = String(v.number_plate || '');
    var isWashed = Object.prototype.hasOwnProperty.call(washedByVehicle, String(v.vehicle_id));
    var item = {
      vehicle_id: String(v.vehicle_id),
      type: String(v.type),
      plate_last4: plate.slice(-4),
      customer_display_name: activeCustomerFirstName[cid],
      washed: isWashed,
      washed_at: isWashed ? washedByVehicle[String(v.vehicle_id)] : ''
    };
    if (isWashed) {
      washed.push(item);
    } else {
      unwashed.push(item);
    }
  }

  return {
    vehicles: unwashed.concat(washed),
    my_count: myCount
  };
}

function validateLogWash(input) {
  if (!input || !isValidWashId(String(input.washId || ''))) {
    throw new Error('BAD_REQUEST: washId must be 16-64 chars (A-Za-z0-9_-).');
  }
  if (!String(input.vehicleId || '').trim()) {
    throw new Error('BAD_REQUEST: vehicleId is required.');
  }
  if (!String(input.photoBase64 || '').trim()) {
    throw new Error('BAD_REQUEST: photoBase64 is required.');
  }
  var day = input.day === undefined ? 'today' : String(input.day);
  if (day !== 'today' && day !== 'yesterday') {
    throw new Error('BAD_REQUEST: day must be "today" or "yesterday".');
  }
  return {
    washId: String(input.washId),
    vehicleId: String(input.vehicleId).trim(),
    photoBase64: String(input.photoBase64).trim(),
    capturedAt: input.capturedAt ? String(input.capturedAt) : '',
    day: day,
    confirmAgain: Boolean(input.confirmAgain)
  };
}
