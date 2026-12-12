/**
 * File: worker-api/core/DashboardCore.js
 * Purpose: Pure owner-dashboard aggregation logic (D-17 Home, D-18 Dues, D-19 Customer summary & photoState)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Pure functions only, no Apps Script services, so Node can test it. All money math in integer paise.
 */

var DASH_IST_OFFSET_MS = 330 * 60 * 1000;

function dashToPaise_(amount) {
  if (typeof amount === 'number') {
    return isFinite(amount) ? Math.round(amount * 100) : 0;
  }
  var s = String(amount === null || amount === undefined ? '0' : amount).trim();
  if (!s) return 0;
  var n = Number(s);
  return isFinite(n) ? Math.round(n * 100) : 0;
}

function dashFromPaise_(p) {
  return Number((Math.round(p) / 100).toFixed(2));
}

function dashIstDay_(nowMs) {
  var d = new Date(nowMs + DASH_IST_OFFSET_MS);
  var y = d.getUTCFullYear();
  var m = ('0' + (d.getUTCMonth() + 1)).slice(-2);
  var day = ('0' + d.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + day;
}

function dashIstMonth_(nowMs) {
  return dashIstDay_(nowMs).slice(0, 7);
}

function customerStatus(invoicesOfCustomer) {
  var invs = invoicesOfCustomer || [];
  if (invs.length === 0) return 'no_invoice';

  var hasOpen = false;
  var hasPartial = false;
  var hasCredit = false;
  for (var i = 0; i < invs.length; i++) {
    var inv = invs[i];
    var bal = dashToPaise_(inv.balance);
    if (bal > 0) {
      hasOpen = true;
      if (String(inv.status) === 'Partial') {
        hasPartial = true;
      }
    } else if (bal < 0 || String(inv.status) === 'Overpaid') {
      hasCredit = true;
    }
  }
  if (hasOpen) return hasPartial ? 'partial' : 'unpaid';
  if (hasCredit) return 'credit';
  return 'paid';
}

function computeHome(params) {
  var invoices = params.invoices || [];
  var payments = params.payments || [];
  var washesTodayCount = Number(params.washesTodayCount || 0);
  var nowMs = typeof params.now === 'number' ? params.now : Date.parse(params.now);
  var curMonth = dashIstMonth_(nowMs);

  var invsByCust = {};
  var totalDuePaise = 0;
  for (var i = 0; i < invoices.length; i++) {
    var inv = invoices[i];
    var cid = String(inv.customer_id);
    if (!invsByCust[cid]) invsByCust[cid] = [];
    invsByCust[cid].push(inv);

    var bal = dashToPaise_(inv.balance);
    if (bal > 0) {
      totalDuePaise += bal;
    }
  }

  var unpaidCustomers = 0;
  var partialCustomers = 0;
  var custIds = Object.keys(invsByCust);
  for (var c = 0; c < custIds.length; c++) {
    var st = customerStatus(invsByCust[custIds[c]]);
    if (st === 'partial') partialCustomers++;
    else if (st === 'unpaid') unpaidCustomers++;
  }

  var collectedPaise = 0;
  for (var p = 0; p < payments.length; p++) {
    var pay = payments[p];
    var paidOn = String(pay.paid_on || '').trim();
    if (paidOn.slice(0, 7) === curMonth) {
      collectedPaise += dashToPaise_(pay.amount);
    }
  }

  return {
    total_due_paise: totalDuePaise,
    total_due: dashFromPaise_(totalDuePaise),
    collected_this_month_paise: collectedPaise,
    collected_this_month: dashFromPaise_(collectedPaise),
    unpaid_customers: unpaidCustomers,
    partial_customers: partialCustomers,
    washes_today: washesTodayCount
  };
}

function buildDuesRows(params) {
  var customers = params.customers || [];
  var invoices = params.invoices || [];
  var plans = params.plans || [];

  var planLabels = {};
  for (var i = 0; i < plans.length; i++) {
    planLabels[String(plans[i].plan_code)] = String(plans[i].label || plans[i].plan_code);
  }

  var invsByCust = {};
  for (var j = 0; j < invoices.length; j++) {
    var inv = invoices[j];
    var cid = String(inv.customer_id);
    if (!invsByCust[cid]) invsByCust[cid] = [];
    invsByCust[cid].push(inv);
  }

  var rows = [];
  for (var c = 0; c < customers.length; c++) {
    var cust = customers[c];
    var custId = String(cust.customer_id);
    var custInvs = invsByCust[custId] || [];

    var totalDuePaise = 0;
    var creditPaise = 0;
    var openCount = 0;
    var maxOverdue = 0;
    var oldestOpenRef = '';
    var oldestOpenMonth = '9999-99';

    for (var k = 0; k < custInvs.length; k++) {
      var ci = custInvs[k];
      var bal = dashToPaise_(ci.balance);
      if (bal > 0) {
        totalDuePaise += bal;
        openCount++;
        var ov = Number(ci.days_overdue || 0);
        if (ov > maxOverdue) maxOverdue = ov;
        var m = String(ci.month || '');
        if (m < oldestOpenMonth) {
          oldestOpenMonth = m;
          oldestOpenRef = String(ci.invoice_ref);
        }
      } else if (bal < 0) {
        creditPaise += (-bal);
      }
    }

    // D-18: Inactive customers appear only if they have an open balance
    if (String(cust.active) !== 'Y' && totalDuePaise <= 0) {
      continue;
    }

    var status = customerStatus(custInvs);
    rows.push({
      customer_id: custId,
      name: String(cust.name || ''),
      plan_label: planLabels[String(cust.plan_code)] || String(cust.plan_code || ''),
      open_invoice_count: openCount,
      total_due_paise: totalDuePaise,
      total_due: dashFromPaise_(totalDuePaise),
      oldest_unpaid_invoice_ref: oldestOpenRef,
      days_overdue: openCount > 0 ? maxOverdue : 0,
      customer_status: status,
      credit_amount_paise: creditPaise,
      credit_amount: dashFromPaise_(creditPaise)
    });
  }

  return rows;
}

function filterAndSortDues(rows, filter) {
  var f = String(filter || 'all').toLowerCase();
  var filtered = (rows || []).filter(function (r) {
    if (f === 'unpaid') return r.customer_status === 'unpaid';
    if (f === 'partial') return r.customer_status === 'partial';
    if (f === 'paid') return (r.customer_status === 'paid' || r.customer_status === 'credit') && r.total_due_paise === 0;
    return true;
  });

  return filtered.slice().sort(function (a, b) {
    if (b.days_overdue !== a.days_overdue) return b.days_overdue - a.days_overdue;
    if (b.total_due_paise !== a.total_due_paise) return b.total_due_paise - a.total_due_paise;
    return String(a.name).localeCompare(String(b.name));
  });
}

function photoState(params) {
  var wash = params.wash || {};
  if (String(wash.photo_deleted) === 'Y' || !String(wash.photo_file_id || '').trim()) {
    if (String(wash.photo_deleted) === 'Y') return 'removed';
  }
  var retention = Number(params.retentionDays || 90);
  var todayYmd = String(params.today || '');
  var washedYmd = String(wash.washed_at || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(washedYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    return 'removed';
  }
  var ageDays = Math.floor((Date.parse(todayYmd + 'T00:00:00Z') - Date.parse(washedYmd + 'T00:00:00Z')) / 86400000);
  return ageDays > retention ? 'removed' : 'available';
}

function summariseCustomer(params) {
  var cust = params.customer;
  var vehicles = params.vehicles || [];
  var washes = params.washes || [];
  var invoices = params.invoices || [];
  var payments = params.payments || [];
  var retentionDays = Number(params.retentionDays || 90);
  var today = String(params.today || '');

  var cid = String(cust.customer_id);
  var custVehicles = vehicles.filter(function (v) { return String(v.customer_id) === cid; });
  var plateByVid = {};
  for (var i = 0; i < custVehicles.length; i++) {
    plateByVid[String(custVehicles[i].vehicle_id)] = String(custVehicles[i].number_plate || '');
  }

  var custWashes = washes
    .filter(function (w) { return String(w.customer_id) === cid; })
    .sort(function (a, b) { return String(b.washed_at || '').localeCompare(String(a.washed_at || '')); })
    .slice(0, 30)
    .map(function (w) {
      return {
        wash_id: String(w.wash_id),
        vehicle_id: String(w.vehicle_id),
        number_plate: plateByVid[String(w.vehicle_id)] || '',
        worker_id: String(w.worker_id || ''),
        washed_at: String(w.washed_at || ''),
        source: String(w.source || ''),
        photo_file_id: String(w.photo_file_id || ''),
        photo_state: photoState({ wash: w, retentionDays: retentionDays, today: today })
      };
    });

  var custInvoices = invoices
    .filter(function (inv) { return String(inv.customer_id) === cid; })
    .sort(function (a, b) { return String(b.month || '').localeCompare(String(a.month || '')); });

  var reversedIds = {};
  for (var p = 0; p < payments.length; p++) {
    var rid = String(payments[p].reverses_payment_id || '').trim();
    if (rid) reversedIds[rid] = true;
  }

  var custPayments = payments
    .filter(function (pay) { return String(pay.customer_id) === cid; })
    .sort(function (a, b) { return String(b.marked_at || '').localeCompare(String(a.marked_at || '')); })
    .map(function (pay) {
      var pid = String(pay.payment_id);
      return Object.assign({}, pay, {
        is_reversal: Boolean(String(pay.reverses_payment_id || '').trim()),
        is_reversed: Boolean(reversedIds[pid])
      });
    });

  return {
    vehicles: custVehicles,
    washes: custWashes,
    invoices: custInvoices,
    payments: custPayments
  };
}
