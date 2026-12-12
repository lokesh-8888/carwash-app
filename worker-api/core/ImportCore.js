/**
 * File: worker-api/core/ImportCore.js
 * Purpose: Pure CSV import validation/grouping/keying, welcome template, and first_billing_month guard (D-43, D-44, D-45)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Pure functions only, no Apps Script services, time passed in. Reuse ManageCore & AuthCore.
 */

var IMPORT_MAX_ROWS = 700;
var IMPORT_MAX_BYTES = 300 * 1024;
var IMPORT_MAX_VEHICLES_PER_CUST = 10;
var IMPORT_COLUMNS = [
  'customer_ref', 'name', 'phone', 'flat_or_address', 'plan_code',
  'custom_price', 'start_date', 'end_date', 'notes',
  'vehicle_type', 'number_plate', 'model', 'colour'
];
var IMPORT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function importPad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

function parseImportDate(raw) {
  var s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!s) throw new Error('BAD_REQUEST: Date is required.');

  var y, m, d;
  var isoM = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  var dmyM = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(s);
  if (isoM) {
    y = parseInt(isoM[1], 10);
    m = parseInt(isoM[2], 10);
    d = parseInt(isoM[3], 10);
  } else if (dmyM) {
    d = parseInt(dmyM[1], 10);
    m = parseInt(dmyM[2], 10);
    y = parseInt(dmyM[3], 10);
  } else {
    throw new Error('BAD_REQUEST: Invalid date "' + s + '" (expected YYYY-MM-DD, DD/MM/YYYY, or DD-MM-YYYY).');
  }

  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
    throw new Error('BAD_REQUEST: Impossible calendar date "' + s + '".');
  }
  return y + '-' + importPad2_(m) + '-' + importPad2_(d);
}

function formatImportDateLabel(ymd) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!m) return String(ymd || '');
  var d = parseInt(m[3], 10);
  var idx = parseInt(m[2], 10) - 1;
  return d + ' ' + (IMPORT_MONTH_NAMES[idx] || m[2]) + ' ' + m[1];
}

function isMonthBeforeFirstBilling(monthStr, firstBillingMonth) {
  var fb = String(firstBillingMonth || '').trim();
  if (!fb) return false;
  return String(monthStr || '').trim() < fb;
}

function buildWelcomeMessage(params) {
  var tpl = String((params && params.template) || '').trim() || DEFAULT_WELCOME_TEMPLATE;
  validateWelcomeTemplate(tpl);
  var fields = (params && params.fields) || {};
  return tpl.replace(/\{([a-z_]+)\}/g, function (m, k) {
    return Object.prototype.hasOwnProperty.call(fields, k) ? String(fields[k]) : m;
  });
}

function computeImportKey(canonicalData, sha256HexFn) {
  var json = JSON.stringify(canonicalData);
  if (typeof sha256HexFn === 'function') {
    return sha256HexFn(json);
  }
  return bytesToHex_(sha256Bytes_(utf8Bytes_(json)));
}

function buildImportAuditDetail(importKey, counts) {
  return JSON.stringify({
    importKey: String(importKey || ''),
    customers: Number((counts && counts.customers) || 0),
    vehicles: Number((counts && counts.vehicles) || 0)
  });
}

function normaliseImportFieldForConflict_(field, val, countryCode) {
  var s = String(val === null || val === undefined ? '' : val).trim();
  if (!s) return '';
  if (field === 'phone') {
    try { return normalisePhone(s, countryCode); } catch (e) { return s; }
  }
  if (field === 'plan_code') return s.toUpperCase();
  if (field === 'start_date' || field === 'end_date') {
    try { return parseImportDate(s); } catch (e2) { return s; }
  }
  return s;
}

function validateImportBatch(params) {
  var rows = params.rows || [];
  var plans = params.plans || [];
  var existingCustomers = params.existingCustomers || [];
  var existingVehicles = params.existingVehicles || [];
  var settings = params.settings || {};
  var cc = String(settings.default_country_code || '91');
  var todayYmd = String(params.today || '').trim();
  var defaultStartRaw = String(params.defaultStartDate || '').trim();

  var errors = [];
  var warnings = [];

  if (!Array.isArray(rows) || rows.length === 0) {
    errors.push({ row: 0, field: 'file', message: 'CSV has no rows to import.' });
    return { importKey: '', counts: { rows: 0, customers: 0, vehicles: 0 }, errors: errors, warnings: warnings, preview: [], groups: [] };
  }
  if (rows.length > IMPORT_MAX_ROWS) {
    errors.push({ row: 0, field: 'file', message: 'CSV has ' + rows.length + ' rows (max ' + IMPORT_MAX_ROWS + ').' });
    return { importKey: '', counts: { rows: rows.length, customers: 0, vehicles: 0 }, errors: errors, warnings: warnings, preview: [], groups: [] };
  }
  if (JSON.stringify(rows).length > IMPORT_MAX_BYTES) {
    errors.push({ row: 0, field: 'file', message: 'Import payload exceeds 300 KB limit.' });
    return { importKey: '', counts: { rows: rows.length, customers: 0, vehicles: 0 }, errors: errors, warnings: warnings, preview: [], groups: [] };
  }

  var defaultStartYmd = '';
  if (defaultStartRaw) {
    try {
      defaultStartYmd = parseImportDate(defaultStartRaw);
    } catch (eDef) {
      errors.push({ row: 0, field: 'defaultStartDate', message: eDef.message.replace(/^BAD_REQUEST:\s*/, '') });
    }
  }

  var existingNamePhone = {};
  for (var ec = 0; ec < existingCustomers.length; ec++) {
    var c0 = existingCustomers[ec];
    var npKey = String(c0.name || '').trim().toLowerCase() + '|' + String(c0.phone || '').trim();
    if (String(c0.phone || '').trim()) {
      existingNamePhone[npKey] = true;
    }
  }

  var planLabelByCode = {};
  for (var pl = 0; pl < plans.length; pl++) {
    planLabelByCode[String(plans[pl].plan_code)] = String(plans[pl].label || plans[pl].plan_code);
  }

  var custFields = ['name', 'phone', 'flat_or_address', 'plan_code', 'custom_price', 'start_date', 'end_date', 'notes'];
  var groups = [];
  var groupByRef = {};

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    var rowNum = r._rowNumber !== undefined ? Number(r._rowNumber) : (i + 2);
    var ref = String(r.customer_ref || '').trim();

    if (ref && groupByRef[ref]) {
      var grp = groupByRef[ref];
      grp.items.push({ rowNum: rowNum, raw: r });
      for (var f = 0; f < custFields.length; f++) {
        var fn = custFields[f];
        var vNew = normaliseImportFieldForConflict_(fn, r[fn], cc);
        var vFirst = normaliseImportFieldForConflict_(fn, grp.firstRaw[fn], cc);
        if (vNew && vNew !== vFirst) {
          errors.push({ row: rowNum, field: fn, message: 'Conflicting ' + fn + ' for customer_ref ' + ref + '.' });
        }
      }
    } else {
      var newGrp = { ref: ref, firstRowNum: rowNum, firstRaw: r, items: [{ rowNum: rowNum, raw: r }] };
      groups.push(newGrp);
      if (ref) groupByRef[ref] = newGrp;
    }
  }

  var allVehSoFar = existingVehicles.slice();
  var validatedGroups = [];
  var preview = [];
  var canonicalGroups = [];

  for (var g = 0; g < groups.length; g++) {
    var group = groups[g];
    if (group.items.length > IMPORT_MAX_VEHICLES_PER_CUST) {
      errors.push({
        row: group.items[IMPORT_MAX_VEHICLES_PER_CUST].rowNum,
        field: 'customer_ref',
        message: 'Customer exceeds max ' + IMPORT_MAX_VEHICLES_PER_CUST + ' vehicles.'
      });
    }

    var fr = group.firstRaw;
    var startYmd = '';
    if (String(fr.start_date || '').trim()) {
      try {
        startYmd = parseImportDate(fr.start_date);
      } catch (eStart) {
        errors.push({ row: group.firstRowNum, field: 'start_date', message: eStart.message.replace(/^BAD_REQUEST:\s*/, '') });
      }
    } else if (defaultStartYmd) {
      startYmd = defaultStartYmd;
    } else {
      errors.push({ row: group.firstRowNum, field: 'start_date', message: 'start_date is blank and no default start date was provided.' });
    }

    var endYmd = '';
    if (String(fr.end_date || '').trim()) {
      try {
        endYmd = parseImportDate(fr.end_date);
      } catch (eEnd) {
        errors.push({ row: group.firstRowNum, field: 'end_date', message: eEnd.message.replace(/^BAD_REQUEST:\s*/, '') });
      }
    }

    var validCust = null;
    if (startYmd) {
      try {
        validCust = validateCustomerInput({
          name: fr.name,
          phone: fr.phone,
          flat_or_address: fr.flat_or_address,
          plan_code: String(fr.plan_code || '').trim().toUpperCase(),
          custom_price: fr.custom_price,
          start_date: startYmd,
          end_date: endYmd,
          active: 'Y',
          notes: fr.notes
        }, plans, cc);
      } catch (eCust) {
        var cMsg = eCust.message.replace(/^BAD_REQUEST:\s*/, '');
        var cField = 'customer';
        if (/name/i.test(cMsg)) cField = 'name';
        else if (/phone/i.test(cMsg)) cField = 'phone';
        else if (/plan/i.test(cMsg)) cField = 'plan_code';
        else if (/custom_price/i.test(cMsg)) cField = 'custom_price';
        else if (/end_date/i.test(cMsg)) cField = 'end_date';
        else if (/start_date/i.test(cMsg)) cField = 'start_date';
        errors.push({ row: group.firstRowNum, field: cField, message: cMsg });
      }
    }

    if (validCust) {
      if (!validCust.phone) {
        warnings.push({ row: group.firstRowNum, field: 'phone', message: 'Missing phone number.' });
      } else if (existingNamePhone[validCust.name.toLowerCase() + '|' + validCust.phone]) {
        warnings.push({ row: group.firstRowNum, field: 'name', message: 'Existing customer has the same name and phone.' });
      }
      if (todayYmd && validCust.start_date > todayYmd) {
        warnings.push({ row: group.firstRowNum, field: 'start_date', message: 'Start date is in the future.' });
      }
    }

    var validVehs = [];
    for (var vi = 0; vi < group.items.length; vi++) {
      var item = group.items[vi];
      var vr = item.raw;
      try {
        var vv = validateVehicleInput({
          type: String(vr.vehicle_type || '').trim().toLowerCase(),
          number_plate: vr.number_plate,
          model: vr.model,
          colour: vr.colour
        }, allVehSoFar, existingCustomers);
        validVehs.push(vv);
        allVehSoFar.push({
          number_plate: vv.number_plate,
          customer_id: 'IMPORT:' + (validCust ? validCust.name : ('Row ' + group.firstRowNum))
        });
      } catch (eVeh) {
        var vMsg = eVeh.message.replace(/^BAD_REQUEST:\s*/, '');
        var vField = /plate/i.test(vMsg) ? 'number_plate' : (/type/i.test(vMsg) ? 'vehicle_type' : 'vehicle');
        errors.push({ row: item.rowNum, field: vField, message: vMsg });
      }
    }

    if (validCust) {
      validatedGroups.push({ customer: validCust, vehicles: validVehs });
      canonicalGroups.push({
        ref: group.ref,
        customer: validCust,
        vehicles: validVehs
      });
      preview.push({
        row: group.firstRowNum,
        customer: validCust.name,
        phone: validCust.phone,
        vehicles: validVehs.map(function (x) { return x.number_plate + ' (' + x.type + ')'; }),
        plan: planLabelByCode[validCust.plan_code] || validCust.plan_code,
        price_note: validCust.custom_price !== '' ? ('Custom ₹' + Number(validCust.custom_price).toFixed(2)) : 'Plan price',
        start_date: validCust.start_date,
        start_label: formatImportDateLabel(validCust.start_date)
      });
    }
  }

  var importKey = computeImportKey({
    defaultStartDate: defaultStartYmd,
    groups: canonicalGroups
  }, params.sha256HexFn);

  return {
    importKey: importKey,
    counts: {
      rows: rows.length,
      customers: validatedGroups.length,
      vehicles: validatedGroups.reduce(function (acc, grp) { return acc + grp.vehicles.length; }, 0)
    },
    errors: errors,
    warnings: warnings,
    preview: preview,
    groups: validatedGroups
  };
}
