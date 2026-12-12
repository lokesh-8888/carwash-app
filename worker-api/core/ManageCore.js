/**
 * File: worker-api/core/ManageCore.js
 * Purpose: Pure management, validation, derived report-token, reminder, follow-up, and CSV export logic
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Pure functions only, no Apps Script services, time and HMAC/randomness passed in.
 */

var BASE62_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
var ALLOWED_REMINDER_PLACEHOLDERS = ['name', 'amount', 'ref', 'link', 'business', 'month'];
var DEFAULT_REMINDER_TEMPLATE = 'Hello {name}, your car wash bill of {amount} is due (ref {ref}). Pay by UPI or see your washes here: {link}';
var ALLOWED_WELCOME_PLACEHOLDERS = ['name', 'business', 'owner_name', 'link'];
var DEFAULT_WELCOME_TEMPLATE = 'Hello {name}, {business} now sends your daily wash record and monthly bill on this page: {link} — Your name, phone, address, vehicle number and wash photos are used only for the wash service and billing. Reply here if you want your data deleted.';

function normalisePhone(raw, countryCode) {
  var s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!s) return '';
  var cc = String(countryCode || '91').replace(/\D/g, '') || '91';
  var digits = s.replace(/\D/g, '');
  if (digits.length > 10 && digits.indexOf(cc) === 0 && digits.length === 10 + cc.length) {
    digits = digits.slice(cc.length);
  } else if (digits.length === 11 && digits.charAt(0) === '0') {
    digits = digits.slice(1);
  }
  if (!/^\d{10}$/.test(digits)) {
    throw new Error('BAD_REQUEST: Phone must be 10 digits (or blank).');
  }
  return digits;
}

function normalisePlate(raw) {
  var cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{6,12}$/.test(cleaned)) {
    throw new Error('BAD_REQUEST: Number plate must be 6-12 alphanumeric characters.');
  }
  return cleaned;
}

function nextId(prefix, existingIds, pad) {
  var p = String(prefix || '');
  var width = pad || 3;
  var maxNum = 0;
  for (var i = 0; i < (existingIds || []).length; i++) {
    var id = String(existingIds[i] || '');
    if (p && id.indexOf(p) !== 0) continue;
    var tail = id.slice(p.length);
    if (/^\d+$/.test(tail)) {
      var n = parseInt(tail, 10);
      if (n > maxNum) maxNum = n;
    }
  }
  var nextStr = String(maxNum + 1);
  while (nextStr.length < width) nextStr = '0' + nextStr;
  return p + nextStr;
}

function canEditStartDate(invoicesOfCustomer) {
  return !invoicesOfCustomer || invoicesOfCustomer.length === 0;
}

function validateMoneyOptional_(val, label) {
  if (val === '' || val === null || val === undefined) return '';
  var s = String(val).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) {
    throw new Error('BAD_REQUEST: ' + label + ' must have at most 2 decimals.');
  }
  var n = Number(s);
  if (!isFinite(n) || n < 0.01 || n > 100000) {
    throw new Error('BAD_REQUEST: ' + label + ' must be between 0.01 and 100000.');
  }
  return Number(n.toFixed(2));
}

function validateCustomerInput(fields, plans, countryCode) {
  var name = String((fields && fields.name) || '').trim();
  if (name.length < 2 || name.length > 80) {
    throw new Error('BAD_REQUEST: Name must be 2-80 characters.');
  }
  var phone = normalisePhone(fields.phone, countryCode);
  var address = String(fields.flat_or_address || '').trim();
  if (address.length > 120) throw new Error('BAD_REQUEST: Address max 120 characters.');
  var notes = String(fields.notes || '').trim();
  if (notes.length > 500) throw new Error('BAD_REQUEST: Notes max 500 characters.');

  var planCode = String(fields.plan_code || '').trim();
  var planOk = (plans || []).some(function (p) {
    return String(p.plan_code) === planCode && String(p.active) === 'Y';
  });
  if (!planOk) throw new Error('BAD_REQUEST: Plan must exist and be active.');

  var customPrice = validateMoneyOptional_(fields.custom_price, 'custom_price');
  var startDate = String(fields.start_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    throw new Error('BAD_REQUEST: start_date must be YYYY-MM-DD.');
  }
  var endDate = String(fields.end_date || '').trim();
  if (endDate && (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate)) {
    throw new Error('BAD_REQUEST: end_date must be >= start_date.');
  }
  var active = fields.active === undefined ? 'Y' : String(fields.active).trim();
  if (active !== 'Y' && active !== 'N') throw new Error('BAD_REQUEST: active must be Y or N.');
  if (active === 'N' && !endDate) {
    throw new Error('BAD_REQUEST: Inactive customer requires an end_date.');
  }

  return {
    name: name,
    phone: phone,
    flat_or_address: address,
    plan_code: planCode,
    custom_price: customPrice,
    start_date: startDate,
    end_date: endDate,
    active: active,
    notes: notes
  };
}

function validateVehicleInput(fields, existingVehicles, customers, ignoreVehicleId) {
  var type = String((fields && fields.type) || '').trim();
  if (type !== 'car' && type !== 'bike') {
    throw new Error('BAD_REQUEST: Vehicle type must be car or bike.');
  }
  var plate = normalisePlate(fields.number_plate);
  var model = String(fields.model || '').trim();
  var colour = String(fields.colour || '').trim();
  if (model.length > 40) throw new Error('BAD_REQUEST: Model max 40 characters.');
  if (colour.length > 20) throw new Error('BAD_REQUEST: Colour max 20 characters.');

  var custNameById = {};
  for (var c = 0; c < (customers || []).length; c++) {
    custNameById[String(customers[c].customer_id)] = String(customers[c].name || customers[c].customer_id);
  }
  for (var i = 0; i < (existingVehicles || []).length; i++) {
    var v = existingVehicles[i];
    if (ignoreVehicleId && String(v.vehicle_id) === String(ignoreVehicleId)) continue;
    if (String(v.number_plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === plate) {
      var ownerLabel = custNameById[String(v.customer_id)] || String(v.customer_id);
      throw new Error('BAD_REQUEST: Plate ' + plate + ' already belongs to ' + ownerLabel + '.');
    }
  }

  return { type: type, number_plate: plate, model: model, colour: colour };
}

function validatePlanInput(fields, existingPlans, isCreate) {
  var code = String((fields && fields.plan_code) || '').trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,20}$/.test(code)) {
    throw new Error('BAD_REQUEST: plan_code must be 2-20 chars (A-Z0-9_).');
  }
  if (isCreate && (existingPlans || []).some(function (p) { return String(p.plan_code) === code; })) {
    throw new Error('BAD_REQUEST: Plan code already exists.');
  }
  var label = String(fields.label || '').trim();
  if (!label || label.length > 40) throw new Error('BAD_REQUEST: Label must be 1-40 characters.');
  var active = fields.active === undefined ? 'Y' : String(fields.active).trim();
  if (active !== 'Y' && active !== 'N') throw new Error('BAD_REQUEST: active must be Y or N.');
  var price = validateMoneyOptional_(fields.price, 'price');
  if (active === 'Y' && price === '') {
    throw new Error('BAD_REQUEST: Active plan requires a price.');
  }
  return { plan_code: code, label: label, price: price, active: active };
}

function validateWorkerInput(fields, existingWorkers, countryCode) {
  var name = String((fields && fields.name) || '').trim();
  if (name.length < 2 || name.length > 60) {
    throw new Error('BAD_REQUEST: Worker name must be 2-60 characters.');
  }
  var dup = (existingWorkers || []).some(function (w) {
    return String(w.name || '').trim().toLowerCase() === name.toLowerCase();
  });
  if (dup) throw new Error('BAD_REQUEST: A worker with that name already exists.');
  var phone = normalisePhone(fields.phone, countryCode);
  var pin = fields.pin !== undefined && fields.pin !== '' ? String(fields.pin).trim() : '';
  if (pin && !/^\d{4}$/.test(pin)) {
    throw new Error('BAD_REQUEST: Worker PIN must be 4 digits.');
  }
  return { name: name, phone: phone, pin: pin };
}

function validateReminderTemplate(tpl) {
  var s = String(tpl || '');
  if (s.length > 600) {
    throw new Error('BAD_REQUEST: Reminder template max 600 characters.');
  }
  var matches = s.match(/\{([^}]*)\}/g) || [];
  for (var i = 0; i < matches.length; i++) {
    var key = matches[i].slice(1, -1);
    if (ALLOWED_REMINDER_PLACEHOLDERS.indexOf(key) === -1) {
      throw new Error('BAD_REQUEST: Unknown placeholder {' + key + '} in reminder template.');
    }
  }
  return s;
}

function validateWelcomeTemplate(tpl) {
  var s = String(tpl || '');
  if (s.length > 600) {
    throw new Error('BAD_REQUEST: Welcome template max 600 characters.');
  }
  var matches = s.match(/\{([^}]*)\}/g) || [];
  for (var i = 0; i < matches.length; i++) {
    var key = matches[i].slice(1, -1);
    if (ALLOWED_WELCOME_PLACEHOLDERS.indexOf(key) === -1) {
      throw new Error('BAD_REQUEST: Unknown placeholder {' + key + '} in welcome template.');
    }
  }
  return s;
}

function validateFirstBillingMonth(val, todayYmd) {
  var s = String(val === null || val === undefined ? '' : val).trim();
  if (!s) return '';
  if (!/^\d{4}-\d{2}$/.test(s)) {
    throw new Error('BAD_REQUEST: first_billing_month must be YYYY-MM or blank.');
  }
  var m = parseInt(s.slice(5, 7), 10);
  if (m < 1 || m > 12) {
    throw new Error('BAD_REQUEST: Invalid month in first_billing_month.');
  }
  if (todayYmd && /^\d{4}-\d{2}/.test(String(todayYmd))) {
    var curMonth = String(todayYmd).slice(0, 7);
    if (s > curMonth) {
      throw new Error('BAD_REQUEST: first_billing_month cannot be in the future.');
    }
  }
  return s;
}

function validateSettingsPatch(patch, hasInvoices, todayYmd, fallbackCountryCode) {
  var allowed = {
    business_name: true, owner_name: true, whatsapp_number: true, logo_url: true,
    billing_day: true, reminder_days: true, reminder_template: true,
    worker_language: true, photo_retention_days: true, default_country_code: true,
    invoice_prefix: true, welcome_template: true, first_billing_month: true, logging_started_on: true
  };
  var keys = Object.keys(patch || {});
  if (keys.length === 0) throw new Error('BAD_REQUEST: Empty settings patch.');

  var out = {};
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (/_hash$/i.test(k) || !Object.prototype.hasOwnProperty.call(allowed, k)) {
      throw new Error('BAD_REQUEST: Field "' + k + '" cannot be edited in settings.');
    }
    var val = patch[k];
    if (k === 'invoice_prefix') {
      if (hasInvoices) throw new Error('BAD_REQUEST: invoice_prefix cannot be changed after invoices exist.');
      var pfx = String(val || '').trim().toUpperCase();
      if (!/^[A-Z]{1,6}$/.test(pfx)) throw new Error('BAD_REQUEST: invoice_prefix must be 1-6 letters.');
      out[k] = pfx;
    } else if (k === 'logo_url') {
      var u = String(val || '').trim();
      if (u && !/^https:\/\//i.test(u)) throw new Error('BAD_REQUEST: logo_url must start with https:// or be blank.');
      out[k] = u;
    } else if (k === 'billing_day') {
      var bd = Number(val);
      if (!Number.isInteger(bd) || bd < 1 || bd > 28) throw new Error('BAD_REQUEST: billing_day must be 1-28.');
      out[k] = bd;
    } else if (k === 'photo_retention_days') {
      var pr = Number(val);
      if (!Number.isInteger(pr) || pr < 7 || pr > 365) throw new Error('BAD_REQUEST: photo_retention_days must be 7-365.');
      out[k] = pr;
    } else if (k === 'worker_language') {
      var wl = String(val || '').trim();
      if (wl !== 'te' && wl !== 'en') throw new Error('BAD_REQUEST: worker_language must be te or en.');
      out[k] = wl;
    } else if (k === 'default_country_code') {
      var cc = String(val || '').trim();
      if (!/^\d{1,4}$/.test(cc)) throw new Error('BAD_REQUEST: default_country_code must be 1-4 digits.');
      out[k] = cc;
    } else if (k === 'reminder_days') {
      var parts = String(val || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      if (parts.length === 0 || parts.some(function (x) { return !/^\d+$/.test(x) || Number(x) < 1 || Number(x) > 120; })) {
        throw new Error('BAD_REQUEST: reminder_days must be comma-separated whole numbers.');
      }
      out[k] = parts.join(',');
    } else if (k === 'reminder_template') {
      out[k] = validateReminderTemplate(val);
    } else if (k === 'welcome_template') {
      out[k] = validateWelcomeTemplate(val);
    } else if (k === 'first_billing_month') {
      out[k] = validateFirstBillingMonth(val, todayYmd);
    } else if (k === 'logging_started_on') {
      var ls = String(val === null || val === undefined ? '' : val).trim();
      if (!ls) {
        out[k] = '';
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ls)) {
          throw new Error('BAD_REQUEST: logging_started_on must be YYYY-MM-DD or blank.');
        }
        var lsParts = ls.split('-');
        var lsY = parseInt(lsParts[0], 10);
        var lsM = parseInt(lsParts[1], 10);
        var lsD = parseInt(lsParts[2], 10);
        var dtCheck = new Date(Date.UTC(lsY, lsM - 1, lsD));
        if (dtCheck.getUTCFullYear() !== lsY || (dtCheck.getUTCMonth() + 1) !== lsM || dtCheck.getUTCDate() !== lsD) {
          throw new Error('BAD_REQUEST: logging_started_on is not a valid calendar date.');
        }
        out[k] = ls;
      }
    } else if (k === 'whatsapp_number') {
      out[k] = normalisePhone(val, patch.default_country_code || fallbackCountryCode || '91');
    } else {
      out[k] = String(val || '').trim().slice(0, 120);
    }
  }
  return out;
}

function bytesToBase62_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    out += BASE62_ALPHABET.charAt((bytes[i] & 0xff) % 62);
  }
  return out;
}

function deriveReportToken(hmacBytesFn, customerId, version) {
  var msg = 'report:' + String(customerId) + ':' + String(Number(version || 0));
  var digest = hmacBytesFn(msg);
  return bytesToBase62_(digest).slice(0, 12);
}

function validateVpa(vpa) {
  var s = String(vpa || '').trim();
  if (!/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,30}$/.test(s)) {
    throw new Error('BAD_REQUEST: Invalid UPI ID format.');
  }
  return s;
}

function maskVpa(vpa) {
  var s = String(vpa || '').trim();
  var at = s.indexOf('@');
  if (at < 0) return '***';
  var user = s.slice(0, at);
  var handle = s.slice(at);
  return user.slice(0, 2) + '***' + handle;
}

function buildReminderMessage(params) {
  var tpl = String((params && params.template) || '').trim() || DEFAULT_REMINDER_TEMPLATE;
  validateReminderTemplate(tpl);
  var fields = (params && params.fields) || {};
  var body = tpl.replace(/\{([a-z]+)\}/g, function (m, k) {
    return Object.prototype.hasOwnProperty.call(fields, k) ? String(fields[k]) : m;
  });
  var ownerName = String((params && params.ownerName) || 'the owner').trim();
  var s2Line = 'Please check the name shown is ' + ownerName + ' before paying.';
  return body + '\n' + s2Line;
}

function deriveFollowups(rows, todayYmd) {
  var latestByCust = {};
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (r.kind !== 'note' && r.kind !== 'followup_done') continue;
    var cid = String(r.customer_id);
    var prev = latestByCust[cid];
    if (!prev || String(r.created_at) > String(prev.created_at) ||
      (String(r.created_at) === String(prev.created_at) && String(r.followup_id) > String(prev.followup_id))) {
      latestByCust[cid] = r;
    }
  }

  var active = [];
  var keys = Object.keys(latestByCust);
  for (var k = 0; k < keys.length; k++) {
    var item = latestByCust[keys[k]];
    var nextDate = String(item.next_followup_date || '').trim();
    if (item.kind === 'note' && /^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      active.push(Object.assign({}, item, {
        next_followup_date: nextDate,
        overdue: nextDate < todayYmd
      }));
    }
  }

  return active.sort(function (a, b) {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    return String(a.next_followup_date).localeCompare(String(b.next_followup_date));
  });
}

function latestReminder(rows, customerId) {
  var latest = null;
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (String(r.customer_id) === String(customerId) && r.kind === 'reminder') {
      if (!latest || String(r.created_at) > String(latest.created_at)) {
        latest = r;
      }
    }
  }
  return latest;
}

function addDaysYmd_(ymd, days) {
  var ms = Date.parse(ymd + 'T00:00:00Z') + Number(days) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

function manageIstDate_(ts) {
  var s = String(ts || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var ms = Date.parse(s);
  if (!isFinite(ms)) return s.slice(0, 10);
  var d = new Date(ms + 330 * 60 * 1000);
  var m = d.getUTCMonth() + 1;
  var day = d.getUTCDate();
  return d.getUTCFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
}

function reminderDue(params) {
  if (!params.hasPhone) return false;
  var open = (params.openInvoices || []).slice().sort(function (a, b) {
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
  if (open.length === 0) return false;

  var oldest = open[0];
  var daysOverdue = Number(oldest.days_overdue || 0);
  var invDate = manageIstDate_(oldest.created_at);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invDate)) return false;

  var reminders = params.reminders || [];
  var latestRemDate = '';
  for (var i = 0; i < reminders.length; i++) {
    var d = manageIstDate_(reminders[i].created_at);
    if (d > latestRemDate) latestRemDate = d;
  }

  var thresholds = (params.thresholds || [5, 10, 20]).map(Number).filter(function (n) { return n > 0; });
  for (var t = 0; t < thresholds.length; t++) {
    var thresh = thresholds[t];
    if (thresh <= daysOverdue) {
      var threshDate = addDaysYmd_(invDate, thresh);
      if (!latestRemDate || latestRemDate < threshDate) {
        return true;
      }
    }
  }
  return false;
}

function istDayFromIso_(ts) {
  var s = String(ts || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && s.indexOf('Z') === -1 && s.indexOf('GMT') === -1) {
    return s.slice(0, 10);
  }
  var ms = Date.parse(s);
  if (!isFinite(ms)) return s.slice(0, 10);
  return new Date(ms + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function rangeWashCounts(washes, workers, fromDay, toDay) {
  var workerNames = {};
  for (var i = 0; i < (workers || []).length; i++) {
    workerNames[String(workers[i].worker_id)] = String(workers[i].name || workers[i].worker_id);
  }

  var map = {};
  for (var j = 0; j < (washes || []).length; j++) {
    var w = washes[j];
    var day = istDayFromIso_(w.washed_at);
    if (!day || day < fromDay || day > toDay) continue;
    var wid = String(w.worker_id || '');
    var key = day + '|' + wid;
    if (!map[key]) {
      map[key] = {
        day: day,
        worker_id: wid,
        worker_name: workerNames[wid] || wid,
        app_count: 0,
        late_count: 0
      };
    }
    if (String(w.source) === 'late') {
      map[key].late_count++;
    } else {
      map[key].app_count++;
    }
  }

  return Object.keys(map).sort().reverse().map(function (k) { return map[k]; });
}

function csvEscape(val, isNumeric) {
  if (isNumeric) {
    var num = Number(val === '' || val === null || val === undefined ? 0 : val);
    return isFinite(num) ? num.toFixed(2) : '0.00';
  }
  var s = String(val === null || val === undefined ? '' : val);
  if (/^[=+\-@\t]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function buildCsv(headers, rows, numericCols) {
  var numSet = numericCols || new Set();
  var lines = [headers.map(function (h) { return csvEscape(h, false); }).join(',')];
  for (var i = 0; i < (rows || []).length; i++) {
    var row = rows[i];
    var cells = headers.map(function (h) {
      var isNum = numSet instanceof Set ? numSet.has(h) : Boolean(numSet[h]);
      return csvEscape(row[h], isNum);
    });
    lines.push(cells.join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
