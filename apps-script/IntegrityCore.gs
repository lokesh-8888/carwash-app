/**
 * File: apps-script/IntegrityCore.gs
 * Purpose: Pure data-integrity checks across Customers, Vehicles, Workers, Plans, Washes, Invoices, Payments, Settings (D-51)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Pure functions only; emit IDs and counts ONLY — never names, phones, or plates.
 */

function normId_(v) {
  return String(v === null || v === undefined ? '' : v).trim();
}

function normPlateKey_(v) {
  return String(v === null || v === undefined ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function addIdCheck_(list, seen, idVal, tableName, errors) {
  if (!idVal) {
    errors.push({ check: 'blank_id', id: tableName });
    return;
  }
  if (Object.prototype.hasOwnProperty.call(seen, idVal)) {
    errors.push({ check: 'duplicate_id', id: idVal, table: tableName });
  } else {
    seen[idVal] = true;
  }
}

function runIntegrityChecks(params) {
  var p = params || {};
  var todayYmd = String(p.today || '').trim() || new Date().toISOString().slice(0, 10);
  var settings = Array.isArray(p.settings) ? p.settings : [];
  var plans = Array.isArray(p.plans) ? p.plans : [];
  var customers = Array.isArray(p.customers) ? p.customers : [];
  var vehicles = Array.isArray(p.vehicles) ? p.vehicles : [];
  var workers = Array.isArray(p.workers) ? p.workers : [];
  var washes = Array.isArray(p.washes) ? p.washes : [];
  var invoices = Array.isArray(p.invoices) ? p.invoices : [];
  var payments = Array.isArray(p.payments) ? p.payments : [];

  var errors = [];
  var warnings = [];

  // 1. Settings must have exactly 1 row
  if (settings.length !== 1) {
    errors.push({ check: 'settings_row_count', id: String(settings.length) });
  }

  // 2. Duplicate IDs across tables + lookup sets
  var planIds = {};
  for (var pl = 0; pl < plans.length; pl++) {
    addIdCheck_(plans, planIds, normId_(plans[pl].plan_code), 'Plans', errors);
  }

  var custIds = {};
  for (var c = 0; c < customers.length; c++) {
    var cust = customers[c];
    var cid = normId_(cust.customer_id);
    addIdCheck_(customers, custIds, cid, 'Customers', errors);
    if (String(cust.active) === 'N' && !normId_(cust.end_date)) {
      errors.push({ check: 'inactive_missing_end_date', id: cid });
    }
  }

  var vehIds = {};
  var seenPlates = {};
  for (var v = 0; v < vehicles.length; v++) {
    var veh = vehicles[v];
    var vid = normId_(veh.vehicle_id);
    addIdCheck_(vehicles, vehIds, vid, 'Vehicles', errors);
    var vCust = normId_(veh.customer_id);
    if (!vCust || !Object.prototype.hasOwnProperty.call(custIds, vCust)) {
      errors.push({ check: 'orphan_vehicle', id: vid });
    }
    var plateKey = normPlateKey_(veh.number_plate);
    if (plateKey) {
      if (Object.prototype.hasOwnProperty.call(seenPlates, plateKey)) {
        errors.push({ check: 'duplicate_plate', id: vid });
      } else {
        seenPlates[plateKey] = vid;
      }
    }
  }

  var workerIds = {};
  for (var w = 0; w < workers.length; w++) {
    addIdCheck_(workers, workerIds, normId_(workers[w].worker_id), 'Workers', errors);
  }

  var washIds = {};
  for (var ws = 0; ws < washes.length; ws++) {
    var wRow = washes[ws];
    var wid = normId_(wRow.wash_id);
    addIdCheck_(washes, washIds, wid, 'Washes', errors);
    var wVeh = normId_(wRow.vehicle_id);
    var wCust = normId_(wRow.customer_id);
    var wWrk = normId_(wRow.worker_id);
    if (
      !Object.prototype.hasOwnProperty.call(vehIds, wVeh) ||
      !Object.prototype.hasOwnProperty.call(custIds, wCust) ||
      (wWrk !== 'OWNER' && !Object.prototype.hasOwnProperty.call(workerIds, wWrk))
    ) {
      errors.push({ check: 'orphan_wash', id: wid });
    }
  }

  var invRefs = {};
  var invByCust = {};
  for (var iv = 0; iv < invoices.length; iv++) {
    var inv = invoices[iv];
    var iref = normId_(inv.invoice_ref);
    addIdCheck_(invoices, invRefs, iref, 'Invoices', errors);
    var iCust = normId_(inv.customer_id);
    if (!Object.prototype.hasOwnProperty.call(custIds, iCust)) {
      errors.push({ check: 'orphan_invoice', id: iref });
    }
    try {
      var parsedJson = JSON.parse(String(inv.line_items_json || ''));
      if (!parsedJson || typeof parsedJson !== 'object') {
        errors.push({ check: 'invalid_line_items_json', id: iref });
      }
    } catch (eJson) {
      errors.push({ check: 'invalid_line_items_json', id: iref });
    }
    if (!invByCust[iCust]) invByCust[iCust] = [];
    invByCust[iCust].push(inv);
  }

  var payIds = {};
  var payById = {};
  var reversedIds = {};
  for (var rp0 = 0; rp0 < payments.length; rp0++) {
    var rTarget0 = normId_(payments[rp0].reverses_payment_id);
    if (rTarget0) reversedIds[rTarget0] = true;
  }
  var nonRevUtrs = {};
  var payByCust = {};
  for (var py = 0; py < payments.length; py++) {
    var pay = payments[py];
    var pid = normId_(pay.payment_id);
    addIdCheck_(payments, payIds, pid, 'Payments', errors);
    if (pid && !Object.prototype.hasOwnProperty.call(payById, pid)) {
      payById[pid] = pay;
    }
    var pCust = normId_(pay.customer_id);
    var pRef = normId_(pay.invoice_ref);
    if (!Object.prototype.hasOwnProperty.call(custIds, pCust) || (pRef && !Object.prototype.hasOwnProperty.call(invRefs, pRef))) {
      errors.push({ check: 'orphan_payment', id: pid });
    }
    var revTarget = normId_(pay.reverses_payment_id);
    var utrNorm = normId_(pay.utr).toLowerCase();
    if (!revTarget && !Object.prototype.hasOwnProperty.call(reversedIds, pid) && utrNorm) {
      if (Object.prototype.hasOwnProperty.call(nonRevUtrs, utrNorm)) {
        errors.push({ check: 'duplicate_utr', id: pid });
      } else {
        nonRevUtrs[utrNorm] = pid;
      }
    }
    if (!payByCust[pCust]) payByCust[pCust] = [];
    payByCust[pCust].push(pay);
  }

  // Reversal checks
  var reversedTargetSeen = {};
  for (var rIdx = 0; rIdx < payments.length; rIdx++) {
    var rp = payments[rIdx];
    var rPid = normId_(rp.payment_id);
    var targetId = normId_(rp.reverses_payment_id);
    if (!targetId) continue;

    if (!Object.prototype.hasOwnProperty.call(payById, targetId)) {
      errors.push({ check: 'orphan_reversal', id: rPid });
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(reversedTargetSeen, targetId)) {
      errors.push({ check: 'duplicate_reversal', id: targetId });
    } else {
      reversedTargetSeen[targetId] = rPid;
    }
    var orig = payById[targetId];
    var sumPaise = Math.round((Number(orig.amount || 0) + Number(rp.amount || 0)) * 100);
    if (sumPaise !== 0 || Number(rp.amount || 0) >= 0) {
      errors.push({ check: 'reversal_amount_mismatch', id: rPid });
    }
  }

  // Derived invoice column check via BillingCore.recomputeCustomer
  var custKeys = Object.keys(invByCust);
  for (var ci = 0; ci < custKeys.length; ci++) {
    var kCust = custKeys[ci];
    var cInvs = invByCust[kCust] || [];
    var cPays = payByCust[kCust] || [];
    var recompList = recomputeCustomer(cInvs, cPays, todayYmd) || [];
    var derivedByRef = {};
    for (var ri = 0; ri < recompList.length; ri++) {
      derivedByRef[recompList[ri].invoice_ref] = recompList[ri];
    }
    for (var si = 0; si < cInvs.length; si++) {
      var stored = cInvs[si];
      var sRef = normId_(stored.invoice_ref);
      var dInv = derivedByRef[sRef];
      if (!dInv) continue;
      var recDiff = Math.abs(Math.round((Number(stored.amount_received || 0) - dInv.amount_received) * 100));
      var balDiff = Math.abs(Math.round((Number(stored.balance || 0) - dInv.balance) * 100));
      if (String(stored.status || '') !== dInv.status || recDiff !== 0 || balDiff !== 0) {
        errors.push({ check: 'invoice_derived_mismatch', id: sRef });
      } else if (Number(stored.days_overdue || 0) !== dInv.days_overdue) {
        warnings.push({ check: 'invoice_days_overdue_stale', id: sRef });
      }
    }
  }

  return {
    errors: errors,
    warnings: warnings,
    counts: {
      plans: plans.length,
      customers: customers.length,
      vehicles: vehicles.length,
      workers: workers.length,
      washes_checked: washes.length,
      invoices: invoices.length,
      payments: payments.length,
      errors: errors.length,
      warnings: warnings.length
    }
  };
}

function evaluateGoLiveChecks(ctx) {
  var c = ctx || {};
  var nowMs = Number(c.nowMs || Date.now());
  var checks = [];
  var failures = [];

  function record(id, ok, detail) {
    checks.push({ check: id, status: ok ? 'PASS' : 'FAIL', detail: String(detail || '') });
    if (!ok) failures.push(id);
  }

  record('env_is_test', c.env !== 'test', 'ENV=' + String(c.env || ''));
  record('owner_vpa_missing', Boolean(String(c.ownerVpa || '').trim()), 'owner_vpa set');
  record('owner_pin_missing', Boolean(c.hasOwnerPinHash), 'owner_pin_hash set');
  record('owner_pin_is_test_pin', !c.ownerPinMatchesTestPin, 'owner PIN differs from test PINs');
  record('worker_pin_is_test_pin', !c.activeWorkerHasTestPin, 'active workers do not use test PINs');
  record('sample_customers_present', !c.hasSampleCustomer, 'no Section 7 or Second-* sample customers');
  record('business_name_default', Boolean(String(c.businessName || '').trim()) && String(c.businessName).trim() !== 'Your Car Wash', 'business_name customized');
  record('whatsapp_number_missing', Boolean(String(c.whatsappNumber || '').trim()), 'whatsapp_number set');
  record('first_billing_month_blank', Boolean(String(c.firstBillingMonth || '').trim()), 'first_billing_month=' + String(c.firstBillingMonth || ''));
  record('managed_triggers_missing', Boolean(c.hasAllManagedTriggers), 'all 3 triggers installed');

  var backupMs = c.lastBackupAt ? Date.parse(c.lastBackupAt) : NaN;
  var backupOk = Boolean(c.hasBackupFile) && isFinite(backupMs) && (nowMs - backupMs) <= 8 * 86400000;
  record('backup_missing_or_stale', backupOk, 'lastBackupAt=' + String(c.lastBackupAt || 'none'));

  var retDays = Number(c.retentionDays);
  record('photo_retention_invalid', isFinite(retDays) && retDays >= 7 && retDays <= 365, 'photo_retention_days=' + String(c.retentionDays));
  record('secrets_missing', Boolean(c.hasSalt) && Boolean(c.hasSigningSecret), 'SALT and SIGNING_SECRET present');
  record('seed_audit_row_present', !c.hasSeedAuditRow, 'no Audit action=seed rows');

  var integMs = c.lastIntegrityAt ? Date.parse(c.lastIntegrityAt) : NaN;
  var integOk = isFinite(integMs) && (nowMs - integMs) <= 7 * 86400000 && Number(c.lastIntegrityErrors) === 0;
  record('integrity_check_stale_or_failed', integOk, 'lastIntegrityErrors=' + String(c.lastIntegrityErrors));

  // Phase 7 go-live checks (Task 7, D-58)
  var logStart = String(c.loggingStartedOn || '').trim();
  checks.push({
    check: 'logging_started_on_blank',
    status: logStart ? 'PASS' : 'WARN',
    detail: logStart ? ('logging_started_on=' + logStart) : 'logging_started_on is blank (all prior days show not_washed)'
  });
  record('reminder_template_blank', Boolean(String(c.reminderTemplate || '').trim()), 'reminder_template set');
  record('welcome_template_blank', Boolean(String(c.welcomeTemplate || '').trim()), 'welcome_template set');
  var wLang = String(c.workerLanguage || '').trim();
  record('worker_language_invalid', wLang === 'te' || wLang === 'en', 'worker_language=' + wLang);

  var slug = String(c.ownerSlug || '').trim();
  var reminder = 'REMINDER: Manually verify owner_slug="' + (slug || '(blank)') + '" matches an active entry in web/owners.json.';
  var verdict = failures.length === 0 ? 'READY' : ('NOT READY: ' + failures.length + ' failures');

  return {
    ready: failures.length === 0,
    verdict: verdict,
    checks: checks,
    failures: failures,
    reminder: reminder
  };
}
