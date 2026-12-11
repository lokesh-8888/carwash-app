/**
 * File: apps-script/Dashboard.gs
 * Purpose: Owner dashboard read endpoints (owner.getHome, owner.listDues, owner.getCustomer) and load-test helpers
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Batched Sheet reads only; strip all *_hash fields; Drive usage cached 10 min (D-20).
 */

var DRIVE_CACHE_KEY = 'drive_usage_v1';
var DRIVE_CACHE_TTL_SEC = 600;

function computeDriveUsageFromValues_(used, limit) {
  if (!limit || limit <= 0) {
    return { available: false, used_bytes: used || 0, limit_bytes: 0, percent: null, warn: false };
  }
  var pct = Number(((used / limit) * 100).toFixed(1));
  return {
    available: true,
    used_bytes: used,
    limit_bytes: limit,
    percent: pct,
    warn: pct >= 80
  };
}

function getDriveUsage_() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get(DRIVE_CACHE_KEY);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {}
  }
  var info;
  try {
    info = computeDriveUsageFromValues_(DriveApp.getStorageUsed(), DriveApp.getStorageLimit());
  } catch (err) {
    info = { available: false, used_bytes: 0, limit_bytes: 0, percent: null, warn: false };
  }
  try {
    cache.put(DRIVE_CACHE_KEY, JSON.stringify(info), DRIVE_CACHE_TTL_SEC);
  } catch (e2) {}
  return info;
}

function countWashesTodayIst_(todayYmd) {
  var recent = readWashesSince(todayYmd + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS);
  var count = 0;
  for (var i = 0; i < recent.length; i++) {
    if (washRowIstDay_(recent[i].washed_at) === todayYmd) {
      count++;
    }
  }
  return count;
}

function ownerGetHome() {
  var nowMs = Date.now();
  var todayYmd = dashIstDay_(nowMs);
  var customers = readTable('Customers');
  var invoices = readTable('Invoices').map(function (inv) {
    return Object.assign({}, inv, { month: normalizeMonth_(inv.month) });
  });
  var payments = readTable('Payments').map(function (p) {
    return Object.assign({}, p, { paid_on: normalizeYmd_(p.paid_on) });
  });
  var settingsRows = readTable('Settings');
  var settings = settingsRows[0] || {};
  var washesToday = countWashesTodayIst_(todayYmd);

  var home = computeHome({
    customers: customers,
    invoices: invoices,
    payments: payments,
    washesTodayCount: washesToday,
    now: nowMs
  });

  var lastBackupAt = settings.last_backup_at ? normalizeIso_(settings.last_backup_at) : '';
  var lastCleanupAt = getScriptProp('LAST_CLEANUP_AT') || '';
  var firstBillingMonth = settings.first_billing_month ? normalizeMonth_(settings.first_billing_month) : '';

  return Object.assign(home, {
    as_of: nowIstString(),
    drive: getDriveUsage_(),
    ops: {
      last_backup_at: lastBackupAt,
      backup_stale: backupStale(lastBackupAt, nowMs),
      last_cleanup_at: lastCleanupAt,
      cleanup_stale: cleanupStale(lastCleanupAt, nowMs),
      first_billing_month: firstBillingMonth,
      first_billing_month_missing: !firstBillingMonth
    }
  });
}

function ownerBootstrap() {
  return {
    settings: handleOwnerGetSettings_().settings,
    home: ownerGetHome(),
    followups: ownerListFollowups()
  };
}

function ownerGetCustomerBundle(actor, payload) {
  return {
    customer: ownerGetCustomer(payload),
    notes: ownerCustomerNotes(payload).notes || [],
    link: ownerGetReportLink(actor, payload)
  };
}

function ownerListDues(payload) {
  var customers = readTable('Customers');
  var invoices = readTable('Invoices').map(function (inv) {
    return Object.assign({}, inv, { month: normalizeMonth_(inv.month) });
  });
  var plans = readTable('Plans');

  var allRows = buildDuesRows({ customers: customers, invoices: invoices, plans: plans });
  var filter = payload && payload.filter ? String(payload.filter) : 'all';
  var sorted = filterAndSortDues(allRows, filter);

  return {
    filter: filter,
    as_of: nowIstString(),
    rows: sorted
  };
}

function ownerGetCustomer(payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) {
    throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  }

  var customers = readTable('Customers');
  var cust = null;
  for (var i = 0; i < customers.length; i++) {
    if (String(customers[i].customer_id) === customerId) {
      cust = customers[i];
      break;
    }
  }
  if (!cust) {
    throw new AppError_('NOT_FOUND', 'Customer not found.', false);
  }

  var vehicles = readTable('Vehicles');
  var plans = readTable('Plans');
  var settings = readTable('Settings');
  var retentionDays = settings.length && settings[0].photo_retention_days ? Number(settings[0].photo_retention_days) : 90;

  var invoices = readTable('Invoices').map(function (inv) {
    var parsedItems = null;
    try {
      parsedItems = inv.line_items_json ? JSON.parse(String(inv.line_items_json)) : null;
    } catch (e) {}
    return Object.assign({}, inv, {
      month: normalizeMonth_(inv.month),
      created_at: normalizeIso_(inv.created_at),
      sent_at: normalizeIso_(inv.sent_at),
      line_items: parsedItems
    });
  });

  var payments = readTable('Payments').map(function (p) {
    return Object.assign({}, p, {
      paid_on: normalizeYmd_(p.paid_on),
      marked_at: normalizeIso_(p.marked_at)
    });
  });

  var todayYmd = todayIstYmd_();
  var windowDays = widenWindowPlan();
  var washes = [];
  for (var w = 0; w < windowDays.length; w++) {
    var sinceIso = addDaysYmd_(todayYmd, -windowDays[w]) + 'T00:00:00+05:30';
    washes = readWashesSince(sinceIso, DEFAULT_WINDOW_MARGIN_MS);
    var custWashCount = 0;
    for (var cw = 0; cw < washes.length; cw++) {
      if (String(washes[cw].customer_id) === customerId) custWashCount++;
    }
    if (custWashCount >= 30) break;
  }

  var summary = summariseCustomer({
    customer: cust,
    vehicles: vehicles,
    washes: washes,
    invoices: invoices,
    payments: payments,
    plans: plans,
    retentionDays: retentionDays,
    today: todayYmd
  });

  var planLabel = String(cust.plan_code || '');
  for (var j = 0; j < plans.length; j++) {
    if (String(plans[j].plan_code) === planLabel) {
      planLabel = String(plans[j].label || planLabel);
      break;
    }
  }

  var safeCust = stripHashFields_(Object.assign({}, cust, {
    start_date: normalizeYmd_(cust.start_date),
    end_date: normalizeYmd_(cust.end_date)
  }));

  return {
    as_of: nowIstString(),
    customer: safeCust,
    plan_label: planLabel,
    photo_retention_days: retentionDays,
    vehicles: summary.vehicles,
    washes: summary.washes,
    invoices: summary.invoices,
    payments: summary.payments
  };
}

/**
 * Editor-only load test helper (NOT in ROLE_PERMISSIONS).
 * Appends 300 CWT-prefixed customers and 400 vehicles when ENV === "test".
 */
function seedLoadTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('seedLoadTestData() aborted: Script Property ENV must equal "test".');
  }
  var custRows = [];
  var vehRows = [];
  for (var i = 1; i <= 300; i++) {
    var cid = 'CWT' + ('000' + i).slice(-3);
    custRows.push({
      customer_id: cid,
      name: 'Load Test ' + i,
      phone: '999900' + ('0000' + i).slice(-4),
      flat_or_address: 'Block-' + i,
      plan_code: 'CAR',
      custom_price: '',
      start_date: '2026-11-01',
      end_date: '',
      active: 'Y',
      report_token_hash: '',
      notes: 'LOAD_TEST'
    });
    vehRows.push({
      vehicle_id: 'VT' + ('000' + i).slice(-3),
      customer_id: cid,
      type: 'car',
      number_plate: 'TS09LT' + ('0000' + i).slice(-4),
      model: 'TestCar',
      colour: 'White',
      active: 'Y'
    });
    if (i <= 100) {
      vehRows.push({
        vehicle_id: 'VTX' + ('000' + i).slice(-3),
        customer_id: cid,
        type: 'bike',
        number_plate: 'TS09LB' + ('0000' + i).slice(-4),
        model: 'TestBike',
        colour: 'Black',
        active: 'Y'
      });
    }
  }
  appendRows('Customers', custRows);
  appendRows('Vehicles', vehRows);
  Logger.log('seedLoadTestData(): added 300 CWT customers and 400 VT vehicles.');
}

function cleanupLoadTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('cleanupLoadTestData() aborted: Script Property ENV must equal "test".');
  }
  withScriptLock_(function () {
    var ss = getSS();
    ['Customers', 'Vehicles'].forEach(function (tab) {
      var sheet = ss.getSheetByName(tab);
      if (!sheet || sheet.getLastRow() < 2) return;
      var values = sheet.getDataRange().getValues();
      var kept = [values[0]];
      for (var r = 1; r < values.length; r++) {
        var id = String(values[r][0]);
        if (id.indexOf('CWT') !== 0 && id.indexOf('VT') !== 0) {
          kept.push(values[r]);
        }
      }
      sheet.clearContents();
      sheet.getRange(1, 1, kept.length, kept[0].length).setValues(kept);
      clearTableCache(tab);
    });
  });
  Logger.log('cleanupLoadTestData(): removed CWT/VT load-test rows.');
}
