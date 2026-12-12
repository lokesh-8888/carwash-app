/**
 * File: worker-api/core/ReportCore.js
 * Purpose: Pure customer report shaping, calendar, dues/paid_on, window scan, and stopped-customer access rules
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: Pure functions only, no Apps Script services, time passed in. Reuse BillingCore, DashboardCore.photoState, ManageCore.normalisePhone.
 * Money convention: All money values in shaped output are 2-decimal rupee numbers (computed via BillingCore toPaise/fromPaise).
 */

var REPORT_IST_OFFSET_MS = 330 * 60 * 1000;
var DEFAULT_WINDOW_MARGIN_MS = 3 * 24 * 60 * 60 * 1000;

function reportPad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

function reportParseTimestampMs_(val) {
  if (val === null || val === undefined || val === '') return NaN;
  if (val instanceof Date) return val.getTime();
  var s = String(val).trim();
  if (!s) return NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.parse(s + 'T00:00:00+05:30');
  }
  return Date.parse(s);
}

function reportIstParts_(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string') {
    var trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return { ymd: trimmed, hour: 0, minute: 0 };
    }
  }
  var ms = reportParseTimestampMs_(val);
  if (!isFinite(ms)) return null;
  var ist = new Date(ms + REPORT_IST_OFFSET_MS);
  var ymd = ist.getUTCFullYear() + '-' + reportPad2_(ist.getUTCMonth() + 1) + '-' + reportPad2_(ist.getUTCDate());
  return {
    ymd: ymd,
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes(),
    ms: ms
  };
}

function reportFormatTime12h_(hour, minute) {
  var ampm = hour >= 12 ? 'pm' : 'am';
  var h12 = hour % 12 || 12;
  return h12 + ':' + reportPad2_(minute) + ' ' + ampm;
}

function reportNormalizeYmd_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    var p = reportIstParts_(val);
    return p ? p.ymd : '';
  }
  var s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && s.indexOf('Z') === -1 && s.indexOf('GMT') === -1) {
    return s.slice(0, 10);
  }
  var parts = reportIstParts_(s);
  return parts ? parts.ymd : s.slice(0, 10);
}

function reportNormalizeMonth_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    var p = reportIstParts_(val);
    return p ? p.ymd.slice(0, 7) : '';
  }
  var s = String(val).trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  var ymd = reportNormalizeYmd_(s);
  return /^\d{4}-\d{2}/.test(ymd) ? ymd.slice(0, 7) : s;
}

function monthWindow(month, today) {
  var todayYmd = reportNormalizeYmd_(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    throw new Error('BAD_REQUEST: Invalid today date.');
  }
  var curMonth = todayYmd.slice(0, 7);
  var curY = parseInt(curMonth.slice(0, 4), 10);
  var curM = parseInt(curMonth.slice(5, 7), 10);
  var prevY = curM === 1 ? curY - 1 : curY;
  var prevM = curM === 1 ? 12 : curM - 1;
  var prevMonth = prevY + '-' + reportPad2_(prevM);

  var target = (month === undefined || month === null || String(month).trim() === '')
    ? curMonth
    : String(month).trim();

  if (!/^\d{4}-\d{2}$/.test(target)) {
    throw new Error('BAD_REQUEST: Month must be YYYY-MM.');
  }
  var tY = parseInt(target.slice(0, 4), 10);
  var tM = parseInt(target.slice(5, 7), 10);
  if (tM < 1 || tM > 12) {
    throw new Error('BAD_REQUEST: Invalid month.');
  }
  if (target !== curMonth && target !== prevMonth) {
    throw new Error('BAD_REQUEST: Only the current and previous month are available.');
  }

  var dim = daysInMonth(tY, tM);
  return {
    month: target,
    currentMonth: curMonth,
    prevMonth: prevMonth,
    isCurrentMonth: target === curMonth,
    daysInMonth: dim,
    startDate: target + '-01',
    endDate: target + '-' + reportPad2_(dim)
  };
}

function findWindowStartRow(washedAtColumn, windowStartIso, marginMs) {
  var col = washedAtColumn || [];
  var n = col.length;
  if (n === 0) {
    return { startIndex: 0, sheetRow: 2, rowCount: 0 };
  }
  var startMs = reportParseTimestampMs_(windowStartIso);
  var margin = typeof marginMs === 'number' ? marginMs : DEFAULT_WINDOW_MARGIN_MS;
  var cutoffMs = startMs - margin;

  var startIndex = n;
  var olderStreak = 0;
  for (var i = n - 1; i >= 0; i--) {
    var ms = reportParseTimestampMs_(col[i]);
    if (!isFinite(ms)) continue;
    if (ms >= cutoffMs) {
      startIndex = i;
      olderStreak = 0;
    } else {
      olderStreak++;
      if (olderStreak >= 50) {
        break;
      }
    }
  }
  return {
    startIndex: startIndex,
    sheetRow: startIndex + 2,
    rowCount: n - startIndex
  };
}

function buildCalendar(params) {
  var todayYmd = reportNormalizeYmd_(params.today);
  var win = monthWindow(params.month, todayYmd);
  var customer = params.customer || {};
  var cid = String(customer.customer_id || '');
  var startDate = reportNormalizeYmd_(customer.start_date);
  var endDate = reportNormalizeYmd_(customer.end_date);
  var loggingStartedOn = reportNormalizeYmd_(params.loggingStartedOn);
  var retentionDays = Number(params.retentionDays || 90);
  var washes = params.washes || [];

  var washesByVehDay = {};
  var vehHasWashInMonth = {};
  for (var i = 0; i < washes.length; i++) {
    var w = washes[i];
    if (!cid || String(w.customer_id) !== cid) continue;
    var parts = reportIstParts_(w.washed_at);
    if (!parts || parts.ymd.slice(0, 7) !== win.month) continue;
    var vid = String(w.vehicle_id || '');
    vehHasWashInMonth[vid] = true;
    var key = vid + '|' + parts.ymd;
    if (!washesByVehDay[key]) washesByVehDay[key] = [];
    var isLate = String(w.source || '').trim() === 'late';
    var pState = photoState({
      wash: {
        photo_deleted: w.photo_deleted,
        photo_file_id: w.photo_file_id,
        washed_at: parts.ymd
      },
      retentionDays: retentionDays,
      today: todayYmd
    });
    if (!String(w.photo_file_id || '').trim()) {
      pState = 'removed';
    }
    washesByVehDay[key].push({
      sortMs: isFinite(parts.ms) ? parts.ms : 0,
      wash_id: String(w.wash_id || ''),
      time_label: isLate ? null : reportFormatTime12h_(parts.hour, parts.minute),
      logged_late: isLate,
      photo: pState
    });
  }

  var custVehicles = (params.vehicles || []).filter(function (v) {
    if (!cid || String(v.customer_id) !== cid) return false;
    return String(v.active) === 'Y' || Boolean(vehHasWashInMonth[String(v.vehicle_id)]);
  });

  var calVehicles = custVehicles.map(function (v) {
    var vid = String(v.vehicle_id);
    var days = [];
    for (var d = 1; d <= win.daysInMonth; d++) {
      var ymd = win.month + '-' + reportPad2_(d);
      var rawWashes = washesByVehDay[vid + '|' + ymd] || [];
      var dayWashes = rawWashes.slice().sort(function (a, b) {
        return a.sortMs !== b.sortMs ? a.sortMs - b.sortMs : a.wash_id.localeCompare(b.wash_id);
      }).map(function (item) {
        return {
          wash_id: item.wash_id,
          time_label: item.time_label,
          logged_late: item.logged_late,
          photo: item.photo
        };
      });

      var state;
      if (dayWashes.length > 0) {
        state = 'washed';
      } else if ((startDate && ymd < startDate) || (endDate && ymd > endDate)) {
        state = 'not_active';
      } else if (ymd > todayYmd) {
        state = 'future';
      } else if (loggingStartedOn && ymd < loggingStartedOn) {
        state = 'not_recorded';
      } else {
        state = 'not_washed';
      }

      days.push({
        day: d,
        state: state,
        washes: dayWashes
      });
    }
    return {
      vehicle_id: vid,
      days: days
    };
  });

  return {
    month: win.month,
    days_in_month: win.daysInMonth,
    today_day: win.isCurrentMonth ? parseInt(todayYmd.slice(8, 10), 10) : null,
    vehicles: calVehicles
  };
}

function mapInvoiceLinesForCustomer_(lineItemsJson, plateByVid) {
  var parsed = null;
  try {
    parsed = typeof lineItemsJson === 'string' ? JSON.parse(lineItemsJson) : lineItemsJson;
  } catch (e) {
    parsed = null;
  }
  var rawLines = (parsed && Array.isArray(parsed.lines)) ? parsed.lines : [];
  return rawLines.map(function (ln) {
    var vids = Array.isArray(ln.vehicle_ids) ? ln.vehicle_ids : [];
    var plates = [];
    for (var i = 0; i < vids.length; i++) {
      var pl = plateByVid[String(vids[i])];
      if (pl) plates.push(pl);
    }
    var proratedNote = null;
    if (ln.prorated) {
      proratedNote = 'Pro-rated (' + Number(ln.active_days || 0) + ' of ' + Number(ln.days_in_month || 0) + ' days)';
    }
    return {
      label: String(ln.label || ln.plan_code || ''),
      plates: plates,
      amount: fromPaise(toPaise(ln.amount || 0)),
      prorated_note: proratedNote
    };
  });
}

function buildDues(params) {
  var customer = params.customer || {};
  var cid = String(customer.customer_id || '');
  var todayYmd = reportNormalizeYmd_(params.today);
  var vehicles = params.vehicles || [];

  var plateByVid = {};
  for (var v = 0; v < vehicles.length; v++) {
    if (cid && String(vehicles[v].customer_id) === cid) {
      plateByVid[String(vehicles[v].vehicle_id)] = String(vehicles[v].number_plate || '');
    }
  }

  var custInvoices = (params.invoices || [])
    .filter(function (inv) { return cid && String(inv.customer_id) === cid; })
    .map(function (inv) {
      return Object.assign({}, inv, { month: reportNormalizeMonth_(inv.month) });
    });

  var custPayments = (params.payments || [])
    .filter(function (p) { return cid && String(p.customer_id) === cid; });

  var trace = recomputeCustomerWithTrace(custInvoices, custPayments, todayYmd);
  var byRef = {};
  for (var i = 0; i < custInvoices.length; i++) {
    byRef[String(custInvoices[i].invoice_ref)] = custInvoices[i];
  }

  var totalBalancePaise = 0;
  var mapped = trace.invoices.map(function (rec) {
    var raw = byRef[rec.invoice_ref] || {};
    var balPaise = toPaise(rec.balance);
    if (balPaise > 0) totalBalancePaise += balPaise;
    var isPaidStatus = rec.status === 'Paid' || rec.status === 'Overpaid';
    return {
      invoice_ref: rec.invoice_ref,
      month: String(raw.month || ''),
      amount_due: fromPaise(toPaise(raw.amount_due || 0)),
      amount_received: rec.amount_received,
      balance: rec.balance,
      status: rec.status,
      days_overdue: rec.days_overdue,
      paid_on: isPaidStatus ? (trace.paidOnByRef[rec.invoice_ref] || null) : null,
      lines: mapInvoiceLinesForCustomer_(raw.line_items_json, plateByVid)
    };
  });

  var openInvoices = mapped
    .filter(function (inv) { return toPaise(inv.balance) > 0; })
    .sort(function (a, b) {
      var mCmp = String(a.month).localeCompare(String(b.month));
      return mCmp !== 0 ? mCmp : String(a.invoice_ref).localeCompare(String(b.invoice_ref));
    });

  var newestFirst = mapped
    .slice()
    .sort(function (a, b) {
      var mCmp = String(b.month).localeCompare(String(a.month));
      return mCmp !== 0 ? mCmp : String(b.invoice_ref).localeCompare(String(a.invoice_ref));
    });

  return {
    total_balance: fromPaise(totalBalancePaise),
    credit: fromPaise(trace.creditPaise),
    open_invoices: openInvoices,
    latest_invoice: newestFirst[0] || null,
    history: newestFirst.slice(0, 6)
  };
}

function safeReportPaise_(val) {
  if (val === null || val === undefined || val === '') return 0;
  try {
    return toPaise(val);
  } catch (e) {
    var n = Number(String(val).trim());
    return isFinite(n) ? Math.round(n * 100) : 0;
  }
}

function canViewReport(customer, invoices, today) {
  if (!customer) return false;
  var cid = String(customer.customer_id || '').trim();
  if (!cid) return false;
  if (String(customer.active) === 'Y') return true;

  var custInvs = (invoices || []).filter(function (inv) {
    return String(inv.customer_id) === cid;
  });
  for (var i = 0; i < custInvs.length; i++) {
    var balPaise = safeReportPaise_(custInvs[i].balance);
    if (balPaise > 0 || balPaise < 0 || String(custInvs[i].status) === 'Overpaid') {
      return true;
    }
  }

  var endYmd = reportNormalizeYmd_(customer.end_date);
  var todayYmd = reportNormalizeYmd_(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    return false;
  }
  var daysSinceEnd = Math.floor((Date.parse(todayYmd + 'T00:00:00Z') - Date.parse(endYmd + 'T00:00:00Z')) / 86400000);
  return daysSinceEnd <= 30;
}

function buildPayInfo(params) {
  var settings = params.settings || {};
  var totalBalance = Number(params.totalBalance || 0);
  var vpa = String(settings.owner_vpa || '').trim();
  var payeeName = String(settings.owner_name || settings.business_name || '').trim();
  if (totalBalance <= 0) {
    return null;
  }
  if (!vpa) {
    return {
      enabled: false,
      vpa: '',
      payee_name: payeeName
    };
  }
  return {
    enabled: true,
    vpa: vpa,
    payee_name: payeeName
  };
}

function buildWhatsappDigits(number, defaultCountryCode) {
  var cc = String(defaultCountryCode || '91').replace(/\D/g, '') || '91';
  var raw = String(number === null || number === undefined ? '' : number).trim();
  if (!raw) return '';
  try {
    var local10 = normalisePhone(raw, cc);
    return local10 ? (cc + local10) : '';
  } catch (e) {
    return '';
  }
}

function shapeReport(params) {
  var settings = params.settings || {};
  var customer = params.customer || {};
  var todayYmd = reportNormalizeYmd_(params.today);
  var retentionDays = Number(settings.photo_retention_days || 90);
  var billingDay = Number(settings.billing_day || 1);
  var loggingStartedOn = reportNormalizeYmd_(settings.logging_started_on);

  var calendar = buildCalendar({
    month: params.month,
    today: todayYmd,
    loggingStartedOn: loggingStartedOn,
    customer: customer,
    vehicles: params.vehicles || [],
    washes: params.washes || [],
    retentionDays: retentionDays
  });

  var shownIds = {};
  for (var i = 0; i < calendar.vehicles.length; i++) {
    shownIds[calendar.vehicles[i].vehicle_id] = true;
  }
  var cid = String(customer.customer_id || '').trim();
  var vehiclesOut = (params.vehicles || [])
    .filter(function (v) {
      return Boolean(cid) && String(v.customer_id) === cid && shownIds[String(v.vehicle_id)];
    })
    .map(function (v) {
      return {
        vehicle_id: String(v.vehicle_id),
        type: String(v.type || ''),
        number_plate: String(v.number_plate || ''),
        model: String(v.model || ''),
        colour: String(v.colour || '')
      };
    });

  var dues = buildDues({
    customer: customer,
    invoices: params.invoices || [],
    payments: params.payments || [],
    vehicles: params.vehicles || [],
    today: todayYmd
  });

  var pay = buildPayInfo({
    settings: settings,
    totalBalance: dues.total_balance
  });

  return {
    as_of: String(params.asOf || ''),
    business: {
      name: String(settings.business_name || ''),
      owner_name: String(settings.owner_name || '')
    },
    customer: {
      name: String(customer.name || '')
    },
    retention_days: retentionDays,
    billing_day: billingDay,
    logging_started_on: loggingStartedOn,
    vehicles: vehiclesOut,
    calendar: calendar,
    dues: dues,
    pay: pay,
    contact: {
      whatsapp_number_digits: buildWhatsappDigits(settings.whatsapp_number, settings.default_country_code)
    }
  };
}

/**
 * Pure formatter for read-only invoice preview from BillingCore.generateInvoices output (D-59).
 */
function buildInvoicePreviewFromRun(gen, customers, month) {
  var nameById = {};
  var custList = customers || [];
  for (var i = 0; i < custList.length; i++) {
    nameById[String(custList[i].customer_id)] = String(custList[i].name || '');
  }
  var totalPaise = 0;
  var rows = (gen && Array.isArray(gen.newInvoices) ? gen.newInvoices : []).map(function (inv) {
    var parsed = null;
    try {
      parsed = typeof inv.line_items_json === 'string' ? JSON.parse(inv.line_items_json) : inv.line_items_json;
    } catch (e) {
      parsed = null;
    }
    var lines = (parsed && Array.isArray(parsed.lines) ? parsed.lines : []).map(function (ln) {
      return {
        label: String(ln.label || ln.plan_code || ''),
        unit_price: Number(ln.unit_price || 0),
        amount: Number(ln.amount || 0),
        prorated: Boolean(ln.prorated)
      };
    });
    var flags = (parsed && Array.isArray(parsed.flags)) ? parsed.flags.slice() : [];
    var amt = Number(inv.amount_due || 0);
    totalPaise += toPaise(amt);
    return {
      customer_id: String(inv.customer_id || ''),
      name: nameById[String(inv.customer_id || '')] || String(inv.customer_id || ''),
      lines: lines,
      amount_due_indicative: fromPaise(toPaise(amt)),
      flags: flags
    };
  });
  return {
    month: String(month || ''),
    summary: gen && gen.summary ? gen.summary : {},
    totals: {
      expected_total: fromPaise(totalPaise),
      customer_count: rows.length
    },
    rows: rows,
    note: 'Preview only — nothing saved. Final unique paise are assigned when the invoice run happens.'
  };
}
