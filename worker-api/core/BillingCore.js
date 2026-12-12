/**
 * File: worker-api/core/BillingCore.js
 * Purpose: Pure billing logic (pro-rating, unique paise, status, allocation, credit carry-over)
 * Owning phase: Phase 2 (v0.0.3)
 * Rule: Pure functions only, no Apps Script services, so Node can test it. All money math in integer paise.
 */

function toPaise(amount) {
  if (typeof amount === 'number') {
    if (!isFinite(amount) || Math.abs(amount) > 1000000000) throw new Error('Invalid amount');
    var p = Math.round(amount * 100);
    if (!Number.isSafeInteger(p)) throw new Error('Invalid amount');
    return p;
  }
  var s = String(amount === null || amount === undefined ? '' : amount).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) {
    throw new Error('Invalid amount format: ' + s);
  }
  var neg = s.charAt(0) === '-';
  if (neg) s = s.slice(1);
  var parts = s.split('.');
  var rupees = parseInt(parts[0], 10);
  var paiseStr = (parts[1] || '').padEnd ? (parts[1] || '').padEnd(2, '0') : ((parts[1] || '') + '00').slice(0, 2);
  var total = rupees * 100 + parseInt(paiseStr, 10);
  return neg ? -total : total;
}

function fromPaise(paise) {
  return Number((Math.round(paise) / 100).toFixed(2));
}

function daysInMonth(year, month) {
  if (month === 2) {
    var leap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
    return leap ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
}

function monthRange(monthStr) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!m) throw new Error('Invalid month format (expected YYYY-MM): ' + monthStr);
  var year = parseInt(m[1], 10);
  var month = parseInt(m[2], 10);
  if (month < 1 || month > 12) throw new Error('Invalid month: ' + monthStr);
  var dim = daysInMonth(year, month);
  var mm = String(month < 10 ? '0' + month : month);
  var dd = String(dim < 10 ? '0' + dim : dim);
  return {
    year: year,
    month: month,
    daysInMonth: dim,
    firstDay: year + '-' + mm + '-01',
    lastDay: year + '-' + mm + '-' + dd
  };
}

function activeDaysInMonth(startDate, endDate, monthStr) {
  var range = monthRange(monthStr);
  var start = String(startDate || '').trim() || range.firstDay;
  var end = String(endDate || '').trim() || range.lastDay;
  if (end < start) return 0;
  if (start > range.lastDay || end < range.firstDay) return 0;
  var effStart = start > range.firstDay ? start : range.firstDay;
  var effEnd = end < range.lastDay ? end : range.lastDay;
  var sDay = parseInt(effStart.slice(8, 10), 10);
  var eDay = parseInt(effEnd.slice(8, 10), 10);
  return Math.max(0, eDay - sDay + 1);
}

function roundToNearestTenHalfUp(rupees) {
  return Math.floor((rupees + 5) / 10) * 10;
}

function isEligible(customer, monthStr) {
  var active = String(customer.active || '').trim();
  var endDate = String(customer.end_date || '').trim();
  if (active === 'N' && !endDate) {
    return { eligible: false, flag: 'INACTIVE_NO_END_DATE' };
  }
  var days = activeDaysInMonth(customer.start_date, endDate, monthStr);
  if (days <= 0) {
    return { eligible: false, flag: null };
  }
  var range = monthRange(monthStr);
  return { eligible: true, activeDays: days, daysInMonth: range.daysInMonth };
}

function buildLines(customer, vehicles, plans, monthStr) {
  var range = monthRange(monthStr);
  var activeDays = activeDaysInMonth(customer.start_date, customer.end_date, monthStr);
  if (activeDays <= 0) {
    return { ok: true, lines: [], totalRupees: 0 };
  }
  var prorated = activeDays < range.daysInMonth;

  var planMap = {};
  for (var i = 0; i < plans.length; i++) {
    var p = plans[i];
    if (String(p.active) === 'Y' && p.price !== '' && p.price !== null && p.price !== undefined && Number(p.price) > 0) {
      planMap[String(p.plan_code)] = { plan_code: String(p.plan_code), label: String(p.label || p.plan_code), price: Number(p.price) };
    }
  }

  var custVehicles = [];
  for (var j = 0; j < vehicles.length; j++) {
    var v = vehicles[j];
    if (String(v.customer_id) === String(customer.customer_id) && String(v.active) === 'Y') {
      custVehicles.push(v);
    }
  }
  custVehicles.sort(function (a, b) {
    return String(a.vehicle_id).localeCompare(String(b.vehicle_id));
  });

  if (custVehicles.length === 0) {
    return { ok: true, lines: [], totalRupees: 0 };
  }

  var hasCustom = customer.custom_price !== '' && customer.custom_price !== null && customer.custom_price !== undefined && Number(customer.custom_price) > 0;
  var customPrice = hasCustom ? Number(customer.custom_price) : null;
  var planCode = String(customer.plan_code || '').trim();

  var rawGroups = [];
  if (planCode === 'CAR_BIKE') {
    var cars = custVehicles.filter(function (x) { return String(x.type) === 'car'; });
    var bikes = custVehicles.filter(function (x) { return String(x.type) === 'bike'; });
    var pairs = Math.min(cars.length, bikes.length);
    for (var k = 0; k < pairs; k++) {
      rawGroups.push({ vehicle_ids: [String(cars[k].vehicle_id), String(bikes[k].vehicle_id)], code: 'CAR_BIKE' });
    }
    for (var lc = pairs; lc < cars.length; lc++) {
      rawGroups.push({ vehicle_ids: [String(cars[lc].vehicle_id)], code: 'CAR' });
    }
    for (var lb = pairs; lb < bikes.length; lb++) {
      rawGroups.push({ vehicle_ids: [String(bikes[lb].vehicle_id)], code: 'BIKE' });
    }
  } else if (planCode === 'CAR' || planCode === 'BIKE') {
    for (var m = 0; m < custVehicles.length; m++) {
      var veh = custVehicles[m];
      var codeForVeh = String(veh.type) === 'bike' ? 'BIKE' : 'CAR';
      rawGroups.push({ vehicle_ids: [String(veh.vehicle_id)], code: codeForVeh });
    }
  } else {
    for (var n = 0; n < custVehicles.length; n++) {
      rawGroups.push({ vehicle_ids: [String(custVehicles[n].vehicle_id)], code: planCode });
    }
  }

  var lines = [];
  var totalRupees = 0;
  for (var g = 0; g < rawGroups.length; g++) {
    var grp = rawGroups[g];
    var plan = planMap[grp.code];
    if (!hasCustom && !plan) {
      return { ok: false, flag: 'NO_PRICE' };
    }
    var useCustomForGroup = hasCustom && (planCode !== 'CAR_BIKE' || grp.code === planCode || !plan);
    var unitPrice = useCustomForGroup ? customPrice : plan.price;
    var lineAmount = prorated ? Math.min(unitPrice, roundToNearestTenHalfUp((unitPrice * activeDays) / range.daysInMonth)) : unitPrice;
    totalRupees += lineAmount;
    lines.push({
      vehicle_ids: grp.vehicle_ids,
      label: plan ? plan.label : grp.code,
      plan_code: grp.code,
      unit_price: unitPrice,
      price_source: useCustomForGroup ? 'custom' : 'plan',
      active_days: activeDays,
      days_in_month: range.daysInMonth,
      prorated: prorated,
      amount: lineAmount
    });
  }

  return { ok: true, lines: lines, totalRupees: totalRupees };
}

function stableHashInt_(str) {
  var h = 2166136261;
  for (var i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h * 16777619) >>> 0;
  }
  return h;
}

function pickPaise(rupeeAmount, takenSet, seedKey) {
  var p0 = (stableHashInt_(String(seedKey)) % 99) + 1;
  for (var i = 0; i < 99; i++) {
    var p = ((p0 - 1 + i) % 99) + 1;
    if (!takenSet.has(p)) {
      takenSet.add(p);
      return { paise: p, reused: false };
    }
  }
  return { paise: p0, reused: true };
}

function makeInvoiceRef(prefix, customerId, monthStr) {
  var digits = String(customerId || '').replace(/\D/g, '');
  var mm = String(monthStr).slice(5, 7);
  var yy = String(monthStr).slice(2, 4);
  return String(prefix || 'CW') + digits + '-' + mm + yy;
}

function currentMonthIstFromNow_(nowStr) {
  // Expects ISO string with +05:30 or UTC ISO; convert to IST YYYY-MM
  var d = new Date(nowStr);
  var istMs = d.getTime() + (330 * 60 * 1000);
  var ist = new Date(istMs);
  var y = ist.getUTCFullYear();
  var m = ist.getUTCMonth() + 1;
  return y + '-' + (m < 10 ? '0' + m : String(m));
}

function generateInvoices(params) {
  var customers = params.customers || [];
  var vehicles = params.vehicles || [];
  var plans = params.plans || [];
  var existingInvoices = params.existingInvoices || [];
  var settings = params.settings || {};
  var month = String(params.month || '').trim();
  var now = String(params.now || '');
  var prefix = String(settings.invoice_prefix || 'CW');

  monthRange(month); // validates format
  var curMonth = currentMonthIstFromNow_(now);
  if (month >= curMonth) {
    throw new Error('BAD_REQUEST: Only the previous month or earlier can be billed.');
  }

  var existingRefs = {};
  var takenByRupee = {};
  for (var i = 0; i < existingInvoices.length; i++) {
    var inv = existingInvoices[i];
    existingRefs[String(inv.invoice_ref)] = true;
    var st = String(inv.status || '');
    if (st !== 'Paid' && st !== 'Overpaid') {
      var paiseTotal = toPaise(inv.amount_due);
      var rWhole = Math.floor(paiseTotal / 100);
      var pPart = paiseTotal % 100;
      if (pPart >= 1 && pPart <= 99) {
        if (!takenByRupee[rWhole]) takenByRupee[rWhole] = new Set();
        takenByRupee[rWhole].add(pPart);
      }
    }
  }

  var summary = {
    created: 0,
    skipped_existing: 0,
    skipped_not_eligible: 0,
    skipped_zero: 0,
    flagged: [],
    paise_reused: 0
  };
  var newInvoices = [];

  for (var c = 0; c < customers.length; c++) {
    var cust = customers[c];
    var ref = makeInvoiceRef(prefix, cust.customer_id, month);
    if (existingRefs[ref]) {
      summary.skipped_existing++;
      continue;
    }

    var elig = isEligible(cust, month);
    if (!elig.eligible) {
      summary.skipped_not_eligible++;
      if (elig.flag) {
        summary.flagged.push({ customer_id: String(cust.customer_id), flag: elig.flag });
      }
      continue;
    }

    var built = buildLines(cust, vehicles, plans, month);
    if (!built.ok) {
      summary.flagged.push({ customer_id: String(cust.customer_id), flag: built.flag });
      continue;
    }
    if (built.totalRupees <= 0) {
      summary.skipped_zero++;
      continue;
    }

    var wholeR = Math.round(built.totalRupees);
    if (!takenByRupee[wholeR]) takenByRupee[wholeR] = new Set();
    var picked = pickPaise(wholeR, takenByRupee[wholeR], String(cust.customer_id) + ':' + month);
    var flags = [];
    if (picked.reused) {
      flags.push('PAISE_REUSED');
      summary.paise_reused++;
    }

    var amountDue = fromPaise(wholeR * 100 + picked.paise);
    var snapshot = { version: 1, lines: built.lines, flags: flags };

    newInvoices.push({
      invoice_ref: ref,
      customer_id: String(cust.customer_id),
      month: month,
      line_items_json: JSON.stringify(snapshot),
      amount_due: amountDue,
      created_at: now,
      sent_at: '',
      status: 'Unpaid',
      amount_received: 0,
      balance: amountDue,
      days_overdue: 0
    });
    existingRefs[ref] = true;
    summary.created++;
  }

  return { newInvoices: newInvoices, summary: summary };
}

function diffDaysYmd_(fromYmd, toYmd) {
  var a = new Date(fromYmd + 'T00:00:00Z').getTime();
  var b = new Date(toYmd + 'T00:00:00Z').getTime();
  return Math.max(0, Math.floor((b - a) / 86400000));
}

function istDateFromTimestamp_(ts) {
  var s = String(ts || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var d = new Date(s);
  if (isNaN(d.getTime())) return s.slice(0, 10);
  var ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

function recomputeCustomerInternal_(invoices, payments, todayYmd) {
  var sortedInvs = (invoices || []).slice().sort(function (a, b) {
    var mCmp = String(a.month).localeCompare(String(b.month));
    return mCmp !== 0 ? mCmp : String(a.invoice_ref).localeCompare(String(b.invoice_ref));
  });

  // Drop reversed payments and their reversal rows
  var reversedIds = {};
  for (var i = 0; i < (payments || []).length; i++) {
    var revId = String(payments[i].reverses_payment_id || '').trim();
    if (revId) reversedIds[revId] = true;
  }

  var activePayments = [];
  for (var j = 0; j < (payments || []).length; j++) {
    var p = payments[j];
    if (String(p.reverses_payment_id || '').trim()) continue;
    if (reversedIds[String(p.payment_id)]) continue;
    activePayments.push(p);
  }

  activePayments.sort(function (a, b) {
    var tCmp = String(a.marked_at || '').localeCompare(String(b.marked_at || ''));
    return tCmp !== 0 ? tCmp : String(a.payment_id).localeCompare(String(b.payment_id));
  });

  var state = sortedInvs.map(function (inv) {
    return {
      invoice_ref: String(inv.invoice_ref),
      duePaise: toPaise(inv.amount_due),
      receivedPaise: 0,
      createdDate: istDateFromTimestamp_(inv.created_at)
    };
  });

  var byRef = {};
  var allocations = {};
  for (var s = 0; s < state.length; s++) {
    byRef[state[s].invoice_ref] = state[s];
    allocations[state[s].invoice_ref] = [];
  }

  var creditPaise = 0;
  for (var k = 0; k < activePayments.length; k++) {
    var pay = activePayments[k];
    var rem = toPaise(pay.amount);
    var paidOnStr = istDateFromTimestamp_(pay.paid_on);
    var targetRef = String(pay.invoice_ref || '').trim();
    if (targetRef && byRef[targetRef]) {
      var target = byRef[targetRef];
      var need = Math.max(0, target.duePaise - target.receivedPaise);
      var take = Math.min(rem, need);
      if (take > 0) {
        target.receivedPaise += take;
        rem -= take;
        allocations[target.invoice_ref].push({
          payment_id: String(pay.payment_id || ''),
          paid_on: paidOnStr,
          amount: fromPaise(take),
          mode: String(pay.mode || ''),
          utr: String(pay.utr || '')
        });
      }
    }
    for (var idx = 0; idx < state.length && rem > 0; idx++) {
      var st = state[idx];
      var open = Math.max(0, st.duePaise - st.receivedPaise);
      if (open > 0) {
        var alloc = Math.min(rem, open);
        st.receivedPaise += alloc;
        rem -= alloc;
        allocations[st.invoice_ref].push({
          payment_id: String(pay.payment_id || ''),
          paid_on: paidOnStr,
          amount: fromPaise(alloc),
          mode: String(pay.mode || ''),
          utr: String(pay.utr || '')
        });
      }
    }
    if (rem > 0) {
      creditPaise += rem;
    }
  }

  var paidOnByRef = {};
  var mappedInvoices = state.map(function (st, idx) {
    var isLatest = idx === state.length - 1;
    var received = st.receivedPaise;
    var balancePaise = st.duePaise - received;
    var status;

    if (isLatest && creditPaise > 0) {
      status = 'Overpaid';
      received = st.receivedPaise + creditPaise;
      balancePaise = -creditPaise;
    } else if (received === 0) {
      status = 'Unpaid';
    } else if (received < st.duePaise) {
      status = 'Partial';
    } else {
      status = 'Paid';
    }

    var latestPaidOn = null;
    var allocs = allocations[st.invoice_ref] || [];
    for (var a = 0; a < allocs.length; a++) {
      var d = allocs[a].paid_on;
      if (d && (!latestPaidOn || d > latestPaidOn)) {
        latestPaidOn = d;
      }
    }
    paidOnByRef[st.invoice_ref] = latestPaidOn;

    var overdue = (status === 'Unpaid' || status === 'Partial') ? diffDaysYmd_(st.createdDate, todayYmd) : 0;
    return {
      invoice_ref: st.invoice_ref,
      status: status,
      amount_received: fromPaise(received),
      balance: fromPaise(balancePaise),
      days_overdue: overdue
    };
  });

  return {
    invoices: mappedInvoices,
    allocations: allocations,
    paidOnByRef: paidOnByRef,
    creditPaise: creditPaise
  };
}

function recomputeCustomer(invoices, payments, todayYmd) {
  return recomputeCustomerInternal_(invoices, payments, todayYmd).invoices;
}

function recomputeCustomerWithTrace(invoices, payments, todayYmd) {
  return recomputeCustomerInternal_(invoices, payments, todayYmd);
}

function validatePayment(input, existingPayments, invoices, todayYmd) {
  var customerId = String(input.customerId || '').trim();
  if (!customerId) throw new Error('BAD_REQUEST: customerId is required.');

  var requestId = input.requestId ? String(input.requestId).trim() : '';
  if (requestId) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) {
      throw new Error('BAD_REQUEST: requestId must be 8-64 chars (A-Za-z0-9_-).');
    }
    for (var i = 0; i < (existingPayments || []).length; i++) {
      if (String(existingPayments[i].payment_id) === requestId) {
        return { duplicate: true, existing: existingPayments[i] };
      }
    }
  }

  var amtPaise;
  try {
    amtPaise = toPaise(input.amount);
  } catch (e) {
    throw new Error('BAD_REQUEST: Amount must have at most 2 decimals.');
  }
  if (amtPaise <= 0 || amtPaise > 100000000) {
    throw new Error('BAD_REQUEST: Amount must be > 0 and <= 1,000,000.');
  }

  var mode = String(input.mode || '').trim();
  if (mode !== 'UPI' && mode !== 'cash') {
    throw new Error('BAD_REQUEST: mode must be UPI or cash.');
  }

  var utr = String(input.utr || '').trim().toUpperCase();
  if (utr) {
    if (!/^[A-Z0-9]{6,30}$/.test(utr)) {
      throw new Error('BAD_REQUEST: UTR must be 6-30 alphanumeric characters.');
    }
    var reversedPayIds = {};
    for (var jr = 0; jr < (existingPayments || []).length; jr++) {
      var revId = String(existingPayments[jr].reverses_payment_id || '').trim();
      if (revId) reversedPayIds[revId] = true;
    }
    for (var j = 0; j < (existingPayments || []).length; j++) {
      var ep = existingPayments[j];
      var epId = String(ep.payment_id || '').trim();
      if (!String(ep.reverses_payment_id || '').trim() && !Object.prototype.hasOwnProperty.call(reversedPayIds, epId) && String(ep.utr || '').trim().toUpperCase() === utr) {
        throw new Error('BAD_REQUEST: This UTR is already recorded.');
      }
    }
  }

  var invoiceRef = String(input.invoiceRef || '').trim();
  if (invoiceRef) {
    var invMatch = null;
    for (var k = 0; k < (invoices || []).length; k++) {
      if (String(invoices[k].invoice_ref) === invoiceRef) {
        invMatch = invoices[k];
        break;
      }
    }
    if (!invMatch || String(invMatch.customer_id) !== customerId) {
      throw new Error('BAD_REQUEST: invoiceRef does not belong to this customer.');
    }
  }

  var paidOn = String(input.paidOn || todayYmd).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > todayYmd) {
    throw new Error('BAD_REQUEST: paidOn must be YYYY-MM-DD and not in the future.');
  }

  return {
    duplicate: false,
    payment: {
      payment_id: requestId || '',
      customer_id: customerId,
      invoice_ref: invoiceRef,
      amount: fromPaise(amtPaise),
      paid_on: paidOn,
      mode: mode,
      utr: utr,
      screenshot_file_id: String(input.screenshotFileId || '').trim(),
      reason: String(input.reason || '').trim()
    }
  };
}

function buildReversal(original, existingPayments, reason, todayYmd) {
  if (!original) throw new Error('NOT_FOUND: Payment not found.');
  if (String(original.reverses_payment_id || '').trim() || Number(original.amount) < 0) {
    throw new Error('BAD_REQUEST: A reversal row cannot be reversed.');
  }
  var cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error('BAD_REQUEST: Reversal reason must be at least 3 characters.');
  }
  for (var i = 0; i < (existingPayments || []).length; i++) {
    if (String(existingPayments[i].reverses_payment_id || '').trim() === String(original.payment_id)) {
      throw new Error('BAD_REQUEST: This payment has already been reversed.');
    }
  }
  return {
    customer_id: String(original.customer_id),
    invoice_ref: String(original.invoice_ref || ''),
    amount: fromPaise(-toPaise(original.amount)),
    paid_on: todayYmd,
    mode: String(original.mode),
    utr: '',
    screenshot_file_id: '',
    reason: cleanReason,
    reverses_payment_id: String(original.payment_id)
  };
}

