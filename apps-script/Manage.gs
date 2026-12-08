/**
 * File: apps-script/Manage.gs
 * Purpose: Owner-only CRUD & management actions (customers, vehicles, plans, workers, settings, changeVpa)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: All writes under LockService, IDs generated inside lock, Audit every change (N-7, D-22..D-26).
 */

var IDEMP_TTL_SEC = 600;

function checkRequestIdFormat_(requestId) {
  var rid = requestId ? String(requestId).trim() : '';
  if (rid && !/^[A-Za-z0-9_-]{8,64}$/.test(rid)) {
    throw new AppError_('BAD_REQUEST', 'requestId must be 8-64 chars (A-Za-z0-9_-).', false);
  }
  return rid;
}

function getIdempCached_(action, rid) {
  if (!rid) return null;
  var raw = CacheService.getScriptCache().get('idemp_' + action + '_' + rid);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function putIdempCached_(action, rid, obj) {
  if (!rid) return;
  try {
    CacheService.getScriptCache().put('idemp_' + action + '_' + rid, JSON.stringify(obj), IDEMP_TTL_SEC);
  } catch (e) {}
}

function appendRowsUnlocked_(tabName, rowObjects) {
  var headers = SCHEMA[tabName];
  var sheet = getSS().getSheetByName(tabName);
  var matrix = rowObjects.map(function (obj) {
    return headers.map(function (h) {
      var raw = Object.prototype.hasOwnProperty.call(obj, h) && obj[h] !== undefined ? obj[h] : '';
      return sanitizeCellForSheet_(tabName, h, raw);
    });
  });
  var startRow = Math.max(sheet.getLastRow() + 1, 2);
  applyTextFormatToRange_(sheet, tabName, startRow, matrix.length);
  sheet.getRange(startRow, 1, matrix.length, headers.length).setValues(matrix);
  clearTableCache(tabName);
}

function ownerListCustomerDirectory() {
  var customers = readTable('Customers', { useCache: false });
  var vehicles = readTable('Vehicles', { useCache: false });
  var vehByCust = {};
  for (var i = 0; i < vehicles.length; i++) {
    var v = vehicles[i];
    var cid = String(v.customer_id);
    if (!vehByCust[cid]) vehByCust[cid] = [];
    vehByCust[cid].push({
      vehicle_id: String(v.vehicle_id),
      type: String(v.type),
      number_plate: String(v.number_plate),
      active: String(v.active)
    });
  }

  var list = customers.map(function (c) {
    var safe = stripHashFields_(Object.assign({}, c, {
      start_date: normalizeYmd_(c.start_date),
      end_date: normalizeYmd_(c.end_date)
    }));
    var vs = vehByCust[String(c.customer_id)] || [];
    safe.vehicles = vs;
    safe.vehicle_count = vs.filter(function (x) { return x.active === 'Y'; }).length;
    return safe;
  });
  return { customers: list, as_of: nowIstString() };
}

function buildNewCustomerRecord_(validCust, custId, secrets) {
  var tokenVer = 1;
  var plainTok = deriveReportToken(function (msg) {
    return hmacBytesForReport_(secrets.signingSecret, msg);
  }, custId, tokenVer);
  var tokenHash = hashSecret(secrets.salt, 'customer', plainTok);

  return Object.assign({}, validCust, {
    customer_id: custId,
    report_token_hash: tokenHash,
    token_version: tokenVer
  });
}

function ownerCreateCustomer(actor, payload) {
  var rid = checkRequestIdFormat_(payload.requestId);
  var secrets = requireSecrets_();

  var result = withScriptLock_(function () {
    var cached = getIdempCached_('createCustomer', rid);
    if (cached) {
      return Object.assign({}, cached, { duplicate: true });
    }

    var customers = readTable('Customers', { useCache: false });
    var vehicles = readTable('Vehicles', { useCache: false });
    var plans = readTable('Plans', { useCache: false });
    var settingsRows = readTable('Settings', { useCache: false });
    var invoices = readTable('Invoices', { useCache: false });
    var settings = settingsRows[0] || {};
    var prefix = String(settings.invoice_prefix || 'CW');
    var cc = String(settings.default_country_code || '91');

    var validCust;
    try {
      validCust = validateCustomerInput(payload.fields || {}, plans, cc);
    } catch (err) {
      rethrowCoreError_(err);
    }

    var newVehInputs = Array.isArray(payload.vehicles) ? payload.vehicles : [];
    var allVehSoFar = vehicles.slice();
    var validVehs = [];
    for (var i = 0; i < newVehInputs.length; i++) {
      var vv;
      try {
        vv = validateVehicleInput(newVehInputs[i], allVehSoFar, customers);
      } catch (err2) {
        rethrowCoreError_(err2);
      }
      validVehs.push(vv);
      allVehSoFar.push({ number_plate: vv.number_plate, customer_id: 'NEW' });
    }

    var custId = nextId(prefix, customers.map(function (c) { return c.customer_id; }), 3);
    var custRow = buildNewCustomerRecord_(validCust, custId, secrets);
    appendRowsUnlocked_('Customers', [custRow]);

    var vehRows = [];
    var existingVehIds = vehicles.map(function (v) { return v.vehicle_id; });
    for (var j = 0; j < validVehs.length; j++) {
      var vid = nextId('V', existingVehIds, 3);
      existingVehIds.push(vid);
      vehRows.push({
        vehicle_id: vid,
        customer_id: custId,
        type: validVehs[j].type,
        number_plate: validVehs[j].number_plate,
        model: validVehs[j].model,
        colour: validVehs[j].colour,
        active: 'Y'
      });
    }
    if (vehRows.length > 0) {
      appendRowsUnlocked_('Vehicles', vehRows);
    }

    var startMonth = validCust.start_date.slice(0, 7);
    var invoicesAlreadyRan = invoices.some(function (inv) {
      return normalizeMonth_(inv.month) === startMonth;
    });

    var out = {
      duplicate: false,
      customer: stripHashFields_(custRow),
      vehicles: vehRows,
      invoicesAlreadyRan: invoicesAlreadyRan,
      startMonth: startMonth
    };
    putIdempCached_('createCustomer', rid, out);
    return out;
  });

  if (!result.duplicate) {
    logAudit(actor.role, actor.id, 'owner.createCustomer', result.customer.customer_id, 'vehicles=' + result.vehicles.length, actor.deviceId);
  }
  return result;
}

function ownerUpdateCustomer(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);

  var customers = readTable('Customers', { useCache: false });
  var cur = customers.find(function (c) { return String(c.customer_id) === customerId; });
  if (!cur) throw new AppError_('NOT_FOUND', 'Customer not found.', false);

  var plans = readTable('Plans', { useCache: false });
  var settings = readTable('Settings', { useCache: false })[0] || {};
  var cc = String(settings.default_country_code || '91');
  var custInvoices = readTable('Invoices', { useCache: false }).filter(function (inv) {
    return String(inv.customer_id) === customerId;
  });

  var patch = payload.patch || {};
  if (Object.prototype.hasOwnProperty.call(patch, 'start_date') &&
      String(patch.start_date).trim() !== normalizeYmd_(cur.start_date) &&
      !canEditStartDate(custInvoices)) {
    throw new AppError_('BAD_REQUEST', 'start_date cannot be edited after invoices exist.', false);
  }

  var merged = {
    name: patch.name !== undefined ? patch.name : cur.name,
    phone: patch.phone !== undefined ? patch.phone : cur.phone,
    flat_or_address: patch.flat_or_address !== undefined ? patch.flat_or_address : cur.flat_or_address,
    notes: patch.notes !== undefined ? patch.notes : cur.notes,
    plan_code: patch.plan_code !== undefined ? patch.plan_code : cur.plan_code,
    custom_price: patch.custom_price !== undefined ? patch.custom_price : cur.custom_price,
    start_date: patch.start_date !== undefined ? patch.start_date : normalizeYmd_(cur.start_date),
    end_date: patch.end_date !== undefined ? patch.end_date : normalizeYmd_(cur.end_date),
    active: cur.active
  };

  var valid;
  try {
    valid = validateCustomerInput(merged, plans, cc);
  } catch (err) {
    rethrowCoreError_(err);
  }

  var upd = updateRow('Customers', 'customer_id', customerId, valid);
  logAudit(actor.role, actor.id, 'owner.updateCustomer', customerId, JSON.stringify(upd.changes), actor.deviceId);
  return { customer: stripHashFields_(upd.row) };
}

function ownerStopCustomer(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  var endDate = String(payload.endDate || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new AppError_('BAD_REQUEST', 'endDate (YYYY-MM-DD) is required to stop a customer.', false);
  }

  var customers = readTable('Customers', { useCache: false });
  var cur = customers.find(function (c) { return String(c.customer_id) === customerId; });
  if (!cur) throw new AppError_('NOT_FOUND', 'Customer not found.', false);
  if (endDate < normalizeYmd_(cur.start_date)) {
    throw new AppError_('BAD_REQUEST', 'endDate must be >= start_date.', false);
  }

  var upd = updateRow('Customers', 'customer_id', customerId, { active: 'N', end_date: endDate });
  logAudit(actor.role, actor.id, 'owner.stopCustomer', customerId, JSON.stringify(upd.changes), actor.deviceId);
  return { customer: stripHashFields_(upd.row) };
}

function ownerReactivateCustomer(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  var reason = String(payload.reason || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  if (reason.length < 3) throw new AppError_('BAD_REQUEST', 'Reason (min 3 chars) is required to reactivate.', false);

  var upd = updateRow('Customers', 'customer_id', customerId, { active: 'Y', end_date: '' });
  if (!upd.updated) throw new AppError_('NOT_FOUND', 'Customer not found.', false);
  logAudit(actor.role, actor.id, 'owner.reactivateCustomer', customerId, 'reason=' + reason + ' ' + JSON.stringify(upd.changes), actor.deviceId);
  return { customer: stripHashFields_(upd.row) };
}

function ownerAddVehicle(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  var rid = checkRequestIdFormat_(payload.requestId);

  var result = withScriptLock_(function () {
    var cached = getIdempCached_('addVehicle', rid);
    if (cached) return Object.assign({}, cached, { duplicate: true });

    var customers = readTable('Customers', { useCache: false });
    if (!customers.some(function (c) { return String(c.customer_id) === customerId; })) {
      throw new AppError_('NOT_FOUND', 'Customer not found.', false);
    }
    var vehicles = readTable('Vehicles', { useCache: false });
    var valid;
    try {
      valid = validateVehicleInput(payload.fields || {}, vehicles, customers);
    } catch (err) {
      rethrowCoreError_(err);
    }
    var vid = nextId('V', vehicles.map(function (v) { return v.vehicle_id; }), 3);
    var row = Object.assign({}, valid, { vehicle_id: vid, customer_id: customerId, active: 'Y' });
    appendRowsUnlocked_('Vehicles', [row]);
    var out = { duplicate: false, vehicle: row };
    putIdempCached_('addVehicle', rid, out);
    return out;
  });

  if (!result.duplicate) {
    logAudit(actor.role, actor.id, 'owner.addVehicle', result.vehicle.vehicle_id, 'customer=' + customerId + ', plate=' + result.vehicle.number_plate, actor.deviceId);
  }
  return result;
}

function ownerUpdateVehicle(actor, payload) {
  var vehicleId = String(payload.vehicleId || '').trim();
  if (!vehicleId) throw new AppError_('BAD_REQUEST', 'vehicleId is required.', false);

  var vehicles = readTable('Vehicles', { useCache: false });
  var cur = vehicles.find(function (v) { return String(v.vehicle_id) === vehicleId; });
  if (!cur) throw new AppError_('NOT_FOUND', 'Vehicle not found.', false);

  var customers = readTable('Customers', { useCache: false });
  var patch = payload.patch || {};
  var merged = {
    type: patch.type !== undefined ? patch.type : cur.type,
    number_plate: patch.number_plate !== undefined ? patch.number_plate : cur.number_plate,
    model: patch.model !== undefined ? patch.model : cur.model,
    colour: patch.colour !== undefined ? patch.colour : cur.colour
  };
  var valid;
  try {
    valid = validateVehicleInput(merged, vehicles, customers, vehicleId);
  } catch (err) {
    rethrowCoreError_(err);
  }
  var upd = updateRow('Vehicles', 'vehicle_id', vehicleId, valid);
  logAudit(actor.role, actor.id, 'owner.updateVehicle', vehicleId, JSON.stringify(upd.changes), actor.deviceId);
  return { vehicle: upd.row };
}

function ownerDeactivateVehicle(actor, payload) {
  var vehicleId = String(payload.vehicleId || '').trim();
  if (!vehicleId) throw new AppError_('BAD_REQUEST', 'vehicleId is required.', false);
  var upd = updateRow('Vehicles', 'vehicle_id', vehicleId, { active: 'N' });
  if (!upd.updated) throw new AppError_('NOT_FOUND', 'Vehicle not found.', false);
  logAudit(actor.role, actor.id, 'owner.deactivateVehicle', vehicleId, JSON.stringify(upd.changes), actor.deviceId);
  return { vehicle: upd.row };
}

function ownerReactivateVehicle(actor, payload) {
  var vehicleId = String(payload.vehicleId || '').trim();
  if (!vehicleId) throw new AppError_('BAD_REQUEST', 'vehicleId is required.', false);
  var upd = updateRow('Vehicles', 'vehicle_id', vehicleId, { active: 'Y' });
  if (!upd.updated) throw new AppError_('NOT_FOUND', 'Vehicle not found.', false);
  logAudit(actor.role, actor.id, 'owner.reactivateVehicle', vehicleId, JSON.stringify(upd.changes), actor.deviceId);
  return { vehicle: upd.row };
}

function ownerListPlans() {
  var plans = readTable('Plans', { useCache: false });
  var customers = readTable('Customers', { useCache: false });
  var counts = {};
  for (var i = 0; i < customers.length; i++) {
    if (String(customers[i].active) === 'Y') {
      var pc = String(customers[i].plan_code || '');
      counts[pc] = (counts[pc] || 0) + 1;
    }
  }
  return {
    plans: plans.map(function (p) {
      return Object.assign({}, p, { active_customers: counts[String(p.plan_code)] || 0 });
    })
  };
}

function ownerCreatePlan(actor, payload) {
  var rid = checkRequestIdFormat_(payload.requestId);
  var result = withScriptLock_(function () {
    var cached = getIdempCached_('createPlan', rid);
    if (cached) return Object.assign({}, cached, { duplicate: true });

    var plans = readTable('Plans', { useCache: false });
    var valid;
    try {
      valid = validatePlanInput(payload.fields || payload, plans, true);
    } catch (err) {
      rethrowCoreError_(err);
    }
    appendRowsUnlocked_('Plans', [valid]);
    var out = { duplicate: false, plan: valid };
    putIdempCached_('createPlan', rid, out);
    return out;
  });
  if (!result.duplicate) {
    logAudit(actor.role, actor.id, 'owner.createPlan', result.plan.plan_code, JSON.stringify(result.plan), actor.deviceId);
  }
  return result;
}

function ownerUpdatePlan(actor, payload) {
  var planCode = String(payload.planCode || '').trim().toUpperCase();
  if (!planCode) throw new AppError_('BAD_REQUEST', 'planCode is required.', false);

  var plans = readTable('Plans', { useCache: false });
  var cur = plans.find(function (p) { return String(p.plan_code) === planCode; });
  if (!cur) throw new AppError_('NOT_FOUND', 'Plan not found.', false);

  var patch = payload.patch || {};
  var merged = {
    plan_code: planCode,
    label: patch.label !== undefined ? patch.label : cur.label,
    price: patch.price !== undefined ? patch.price : cur.price,
    active: patch.active !== undefined ? patch.active : cur.active
  };
  var valid;
  try {
    valid = validatePlanInput(merged, plans, false);
  } catch (err) {
    rethrowCoreError_(err);
  }
  var upd = updateRow('Plans', 'plan_code', planCode, valid);
  logAudit(actor.role, actor.id, 'owner.updatePlan', planCode, JSON.stringify(upd.changes), actor.deviceId);
  return { plan: upd.row };
}

function random4DigitPin_() {
  var bytes = uuidRandomBytes_(4);
  var n = ((bytes[0] << 8) | bytes[1]) % 10000;
  return ('0000' + n).slice(-4);
}

function ownerCreateWorker(actor, payload) {
  var rid = checkRequestIdFormat_(payload.requestId);
  var secrets = requireSecrets_();

  var result = withScriptLock_(function () {
    var cached = getIdempCached_('createWorker', rid);
    if (cached) return Object.assign({}, cached, { duplicate: true });

    var workers = readTable('Workers', { useCache: false });
    var settings = readTable('Settings', { useCache: false })[0] || {};
    var valid;
    try {
      valid = validateWorkerInput(payload.fields || payload, workers, settings.default_country_code || '91');
    } catch (err) {
      rethrowCoreError_(err);
    }
    if (valid.pin && isWeakPin(valid.pin)) {
      throw new AppError_('BAD_REQUEST', 'Choose a stronger 4-digit PIN (avoid repeated or sequential digits).', false);
    }
    var plainPin = valid.pin || pickStrongWorkerPin(random4DigitPin_);
    var weakFlag = false;
    var wid = nextId('W', workers.map(function (w) { return w.worker_id; }), 1);
    var row = {
      worker_id: wid,
      name: valid.name,
      phone: valid.phone,
      pin_hash: hashSecret(secrets.salt, 'worker:' + wid, plainPin),
      active: 'Y',
      pin_changed_at: nowIsoString()
    };
    appendRowsUnlocked_('Workers', [row]);
    var out = { duplicate: false, worker: stripHashFields_(row), pin: plainPin, weak_pin: weakFlag };
    putIdempCached_('createWorker', rid, { duplicate: false, worker: stripHashFields_(row), weak_pin: weakFlag });
    return out;
  });

  if (!result.duplicate) {
    logAudit(actor.role, actor.id, 'owner.createWorker', result.worker.worker_id, 'name=' + result.worker.name, actor.deviceId);
  }
  return result;
}

function ownerResetWorkerPin(actor, payload) {
  var workerId = String(payload.workerId || '').trim();
  if (!workerId) throw new AppError_('BAD_REQUEST', 'workerId is required.', false);

  var customPin = payload.pin !== undefined && payload.pin !== '' ? String(payload.pin).trim() : '';
  if (customPin && !/^\d{4}$/.test(customPin)) {
    throw new AppError_('BAD_REQUEST', 'PIN must be 4 digits.', false);
  }
  if (customPin && isWeakPin(customPin)) {
    throw new AppError_('BAD_REQUEST', 'Choose a stronger 4-digit PIN (avoid repeated or sequential digits).', false);
  }
  var plainPin = customPin || pickStrongWorkerPin(random4DigitPin_);
  var weakFlag = false;
  var secrets = requireSecrets_();
  var newHash = hashSecret(secrets.salt, 'worker:' + workerId, plainPin);
  var changedAt = nowIsoString();

  var upd = updateRow('Workers', 'worker_id', workerId, {
    pin_hash: newHash,
    pin_changed_at: changedAt
  });
  if (!upd.updated) throw new AppError_('NOT_FOUND', 'Worker not found.', false);

  clearWorkerLockouts_(upd.row.name);
  logAudit(actor.role, actor.id, 'owner.resetWorkerPin', workerId, JSON.stringify(upd.changes), actor.deviceId);
  return { worker_id: workerId, pin: plainPin, pin_changed_at: changedAt, weak_pin: weakFlag };
}

function ownerReactivateWorker(actor, payload) {
  var workerId = String(payload.workerId || '').trim();
  if (!workerId) throw new AppError_('BAD_REQUEST', 'workerId is required.', false);
  var upd = updateRow('Workers', 'worker_id', workerId, { active: 'Y' });
  if (!upd.updated) throw new AppError_('NOT_FOUND', 'Worker not found.', false);
  logAudit(actor.role, actor.id, 'owner.reactivateWorker', workerId, JSON.stringify(upd.changes), actor.deviceId);
  return { worker: stripHashFields_(upd.row) };
}

function ownerWorkerWashCounts(payload) {
  var today = todayIstYmd_();
  var toDay = payload && payload.to ? String(payload.to).trim() : today;
  var defaultFrom = new Date(Date.parse(today + 'T00:00:00Z') - 13 * 86400000).toISOString().slice(0, 10);
  var fromDay = payload && payload.from ? String(payload.from).trim() : defaultFrom;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(toDay) || fromDay > toDay) {
    throw new AppError_('BAD_REQUEST', 'Invalid from/to date range.', false);
  }
  var spanDays = Math.floor((Date.parse(toDay + 'T00:00:00Z') - Date.parse(fromDay + 'T00:00:00Z')) / 86400000) + 1;
  if (spanDays > 62) {
    throw new AppError_('BAD_REQUEST', 'Date range cannot exceed 62 days.', false);
  }

  var washes = readWashesSince(fromDay + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS);
  var workers = readTable('Workers', { useCache: false });
  return {
    from: fromDay,
    to: toDay,
    rows: rangeWashCounts(washes, workers, fromDay, toDay)
  };
}

function ownerUpdateSettings(actor, payload) {
  var settingsRows = readTable('Settings', { useCache: false });
  if (!settingsRows.length) throw new AppError_('SERVER_ERROR', 'Settings row missing.', false);
  var cur = settingsRows[0];
  var invoices = readTable('Invoices', { useCache: false });

  var validPatch;
  try {
    validPatch = validateSettingsPatch(payload.patch || {}, invoices.length > 0, todayIstYmd_());
  } catch (err) {
    rethrowCoreError_(err);
  }

  var upd = updateRow('Settings', 'owner_slug', cur.owner_slug, validPatch);
  logAudit(actor.role, actor.id, 'owner.updateSettings', cur.owner_slug, JSON.stringify(upd.changes), actor.deviceId);
  return { settings: stripHashFields_(upd.row) };
}

function ownerChangeVpa(actor, payload) {
  var pin = String(payload.pin || '').trim();
  var deviceId = String(payload.deviceId || actor.deviceId || '').trim();
  if (!pin || !deviceId) throw new AppError_('BAD_REQUEST', 'pin and deviceId are required.', false);

  checkLoginLockout_(deviceId, 'owner');
  var secrets = requireSecrets_();
  var settingsRows = readTable('Settings', { useCache: false });
  if (!settingsRows.length) throw new AppError_('SERVER_ERROR', 'Settings row missing.', false);
  var cur = settingsRows[0];

  if (!cur.owner_pin_hash || !constantTimeEqual_(hashSecret(secrets.salt, 'owner', pin), String(cur.owner_pin_hash))) {
    recordLoginFailure_(deviceId, 'owner');
    logAudit(actor.role, actor.id, 'owner.changeVpa.fail', 'OWNER', 'Invalid PIN', deviceId);
    throw new AppError_('UNAUTHENTICATED', 'Invalid credentials.', false);
  }

  clearDeviceLock_(deviceId);
  var newVpa;
  try {
    newVpa = validateVpa(payload.newVpa);
  } catch (err) {
    rethrowCoreError_(err);
  }

  var waNum = String(cur.whatsapp_number || '').trim();
  if (!waNum) {
    throw new AppError_('BAD_REQUEST', 'Add your WhatsApp number in Settings first.', false);
  }

  var oldVpa = String(cur.owner_vpa || '').trim();
  updateRow('Settings', 'owner_slug', cur.owner_slug, { owner_vpa: newVpa });
  logAudit(actor.role, actor.id, 'owner.changeVpa', cur.owner_slug, 'old=' + oldVpa + ', new=' + newVpa, deviceId);

  var oldMasked = oldVpa ? maskVpa(oldVpa) : '(not set)';
  var newMasked = maskVpa(newVpa);
  var alertMessage = 'Security alert (' + (cur.business_name || 'Car Wash') + '): UPI ID changed from ' + oldMasked + ' to ' + newMasked + ' at ' + nowIstString() + '.';

  return {
    oldMasked: oldMasked,
    newMasked: newMasked,
    whatsapp_number: waNum,
    default_country_code: String(cur.default_country_code || '91'),
    alertMessage: alertMessage
  };
}
