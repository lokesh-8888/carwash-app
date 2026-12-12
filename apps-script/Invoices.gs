/**
 * File: apps-script/Invoices.gs
 * Purpose: Monthly invoice generation, listing, amount editing, and sent marking using BillingCore
 * Owning phase: Phase 2 (v0.0.3)
 * Rule: Invoices are generated from BillingCore; status is always derived; write derived columns in one setValues call.
 */

function todayIstYmd_() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
}

function previousIstMonth_() {
  var curYmd = todayIstYmd_();
  var y = parseInt(curYmd.slice(0, 4), 10);
  var m = parseInt(curYmd.slice(5, 7), 10) - 1;
  if (m === 0) {
    y -= 1;
    m = 12;
  }
  return y + '-' + (m < 10 ? '0' + m : String(m));
}

function normalizeYmd_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM-dd');
  }
  var s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}T.*Z$/.test(s)) {
    var d = new Date(s);
    if (!isNaN(d.getTime())) {
      return Utilities.formatDate(d, 'Asia/Kolkata', 'yyyy-MM-dd');
    }
  }
  return s;
}

function normalizeMonth_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM');
  }
  var s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}T.*Z$/.test(s)) {
    var d = new Date(s);
    if (!isNaN(d.getTime())) {
      return Utilities.formatDate(d, 'Asia/Kolkata', 'yyyy-MM');
    }
  }
  return s;
}

function normalizeIso_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    return val.toISOString();
  }
  return String(val).trim();
}

function rethrowCoreError_(err) {
  var msg = err && err.message ? err.message : String(err);
  var idx = msg.indexOf(': ');
  if (idx !== -1) {
    var code = msg.slice(0, idx);
    if (['BAD_REQUEST', 'NOT_FOUND', 'NOT_ALLOWED', 'BUSY'].indexOf(code) !== -1) {
      throw new AppError_(code, msg.slice(idx + 2), code === 'BUSY');
    }
  }
  throw err;
}

function prepareInvoiceGeneration_(monthOpt) {
  var month = monthOpt ? String(monthOpt).trim() : previousIstMonth_();
  var customers = readTable('Customers', { useCache: false }).map(function (c) {
    return Object.assign({}, c, {
      start_date: normalizeYmd_(c.start_date),
      end_date: normalizeYmd_(c.end_date)
    });
  });
  var vehicles = readTable('Vehicles', { useCache: false });
  var plans = readTable('Plans', { useCache: false });
  var settingsRows = readTable('Settings', { useCache: false });
  var settings = settingsRows[0] || { invoice_prefix: 'CW' };
  var firstBilling = settings.first_billing_month ? normalizeMonth_(settings.first_billing_month) : '';
  if (isMonthBeforeFirstBilling(month, firstBilling)) {
    throw new AppError_('BAD_REQUEST', 'Billing starts from ' + firstBilling + '.', false);
  }
  var existingInvoices = readTable('Invoices', { useCache: false }).map(function (inv) {
    return Object.assign({}, inv, {
      month: normalizeMonth_(inv.month),
      created_at: normalizeIso_(inv.created_at)
    });
  });

  var gen;
  try {
    gen = generateInvoices({
      customers: customers,
      vehicles: vehicles,
      plans: plans,
      existingInvoices: existingInvoices,
      settings: settings,
      month: month,
      now: nowIsoString()
    });
  } catch (err) {
    rethrowCoreError_(err);
  }

  return { month: month, customers: customers, gen: gen };
}

function previewInvoicesForMonth(actor, monthOpt) {
  var prep = prepareInvoiceGeneration_(monthOpt);
  return buildInvoicePreviewFromRun(prep.gen, prep.customers, prep.month);
}

function runInvoicesForMonth(actor, monthOpt) {
  var out = withScriptLock_(function () {
    var prep = prepareInvoiceGeneration_(monthOpt);
    var month = prep.month;
    var gen = prep.gen;

    if (gen.newInvoices.length > 0) {
      appendRows('Invoices', gen.newInvoices);
      // Recompute affected customers so any existing unabsorbed credit is absorbed by the new invoice
      var affected = {};
      for (var i = 0; i < gen.newInvoices.length; i++) {
        affected[gen.newInvoices[i].customer_id] = true;
      }
      recomputeAndPersistCustomers_(Object.keys(affected));
    }
    return { month: month, summary: gen.summary };
  });

  logAudit(
    actor.role,
    actor.id,
    'owner.runInvoices',
    out.month,
    JSON.stringify(out.summary),
    actor.deviceId
  );

  return out;
}

function recomputeAndPersistCustomers_(customerIds) {
  if (!customerIds || customerIds.length === 0) return {};
  var todayYmd = todayIstYmd_();

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName('Invoices');
    if (!sheet || sheet.getLastRow() < 2) return {};
    var values = sheet.getDataRange().getValues();
    var headers = values[0];
    var colIdx = {};
    for (var h = 0; h < headers.length; h++) {
      colIdx[String(headers[h])] = h;
    }

    var allInvoices = [];
    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      allInvoices.push({
        _rowIndex: r,
        invoice_ref: String(row[colIdx.invoice_ref]),
        customer_id: String(row[colIdx.customer_id]),
        month: normalizeMonth_(row[colIdx.month]),
        amount_due: row[colIdx.amount_due],
        created_at: normalizeIso_(row[colIdx.created_at]),
        status: String(row[colIdx.status]),
        amount_received: row[colIdx.amount_received],
        balance: row[colIdx.balance],
        days_overdue: row[colIdx.days_overdue]
      });
    }

    var allPayments = readTable('Payments', { useCache: false }).map(function (p) {
      return Object.assign({}, p, {
        paid_on: normalizeYmd_(p.paid_on),
        marked_at: normalizeIso_(p.marked_at)
      });
    });

    var byRefUpdate = {};
    var resultByCust = {};
    for (var c = 0; c < customerIds.length; c++) {
      var cid = String(customerIds[c]);
      var custInvs = allInvoices.filter(function (inv) { return inv.customer_id === cid; });
      var custPays = allPayments.filter(function (p) { return String(p.customer_id) === cid; });
      var recomputed = recomputeCustomer(custInvs, custPays, todayYmd);
      resultByCust[cid] = recomputed;
      for (var k = 0; k < recomputed.length; k++) {
        byRefUpdate[recomputed[k].invoice_ref] = recomputed[k];
      }
    }

    // Write the 4 contiguous derived columns (status, amount_received, balance, days_overdue) in ONE setValues call
    var statusCol = colIdx.status + 1;
    var derivedMatrix = [];
    for (var i = 0; i < allInvoices.length; i++) {
      var inv = allInvoices[i];
      var upd = byRefUpdate[inv.invoice_ref];
      if (upd) {
        derivedMatrix.push([upd.status, upd.amount_received, upd.balance, upd.days_overdue]);
      } else {
        derivedMatrix.push([inv.status, inv.amount_received, inv.balance, inv.days_overdue]);
      }
    }
    sheet.getRange(2, statusCol, derivedMatrix.length, 4).setValues(derivedMatrix);
    clearTableCache('Invoices');
    return resultByCust;
  });
}

function ownerListInvoices(payload) {
  var rows = readTable('Invoices');
  var monthFilter = payload.month ? String(payload.month).trim() : '';
  var statusFilter = payload.status ? String(payload.status).trim() : '';
  var custFilter = payload.customerId ? String(payload.customerId).trim() : '';

  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var inv = rows[i];
    var invMonth = normalizeMonth_(inv.month);
    if (monthFilter && invMonth !== monthFilter) continue;
    if (statusFilter && String(inv.status) !== statusFilter) continue;
    if (custFilter && String(inv.customer_id) !== custFilter) continue;
    var parsedItems = null;
    try {
      parsedItems = inv.line_items_json ? JSON.parse(String(inv.line_items_json)) : null;
    } catch (e) {
      parsedItems = null;
    }
    list.push(Object.assign({}, inv, {
      month: invMonth,
      created_at: normalizeIso_(inv.created_at),
      sent_at: normalizeIso_(inv.sent_at),
      line_items: parsedItems
    }));
  }
  return { invoices: list };
}

function ownerGetInvoice(payload) {
  var ref = String(payload.invoiceRef || '').trim();
  if (!ref) throw new AppError_('BAD_REQUEST', 'invoiceRef is required.', false);

  var invoices = readTable('Invoices', { useCache: false });
  var found = null;
  for (var i = 0; i < invoices.length; i++) {
    if (String(invoices[i].invoice_ref) === ref) {
      found = invoices[i];
      break;
    }
  }
  if (!found) throw new AppError_('NOT_FOUND', 'Invoice not found.', false);

  var payments = readTable('Payments', { useCache: false }).filter(function (p) {
    return String(p.customer_id) === String(found.customer_id);
  }).map(function (p) {
    return Object.assign({}, p, {
      paid_on: normalizeYmd_(p.paid_on),
      marked_at: normalizeIso_(p.marked_at)
    });
  });

  var parsedItems = null;
  try {
    parsedItems = found.line_items_json ? JSON.parse(String(found.line_items_json)) : null;
  } catch (e) {
    parsedItems = null;
  }

  return {
    invoice: Object.assign({}, found, {
      month: normalizeMonth_(found.month),
      created_at: normalizeIso_(found.created_at),
      sent_at: normalizeIso_(found.sent_at),
      line_items: parsedItems
    }),
    payments: payments
  };
}

function ownerUpdateInvoiceAmount(actor, payload) {
  var ref = String(payload.invoiceRef || '').trim();
  var reason = String(payload.reason || '').trim();
  if (!ref) throw new AppError_('BAD_REQUEST', 'invoiceRef is required.', false);
  if (reason.length < 3) throw new AppError_('BAD_REQUEST', 'Reason (min 3 chars) is required.', false);

  var amtPaise;
  try {
    amtPaise = toPaise(payload.amount);
  } catch (e) {
    throw new AppError_('BAD_REQUEST', 'Amount must have at most 2 decimals.', false);
  }
  if (amtPaise <= 0 || amtPaise > 100000000) {
    throw new AppError_('BAD_REQUEST', 'Amount must be > 0 and <= 1,000,000.', false);
  }
  var newAmount = fromPaise(amtPaise);

  var custId;
  var oldAmount;
  withScriptLock_(function () {
    var invoices = readTable('Invoices', { useCache: false });
    var target = null;
    for (var i = 0; i < invoices.length; i++) {
      if (String(invoices[i].invoice_ref) === ref) {
        target = invoices[i];
        break;
      }
    }
    if (!target) throw new AppError_('NOT_FOUND', 'Invoice not found.', false);
    if (String(target.sent_at || '').trim() !== '') {
      throw new AppError_('BAD_REQUEST', 'Cannot edit a sent invoice.', false);
    }
    if (toPaise(target.amount_received || 0) > 0) {
      throw new AppError_('BAD_REQUEST', 'Cannot edit an invoice that already has payments.', false);
    }

    oldAmount = target.amount_due;
    custId = String(target.customer_id);

    // Check paise collision with another open invoice of the same whole-rupee amount
    var collision = false;
    var wholeR = Math.floor(amtPaise / 100);
    var paisePart = amtPaise % 100;
    for (var j = 0; j < invoices.length; j++) {
      var other = invoices[j];
      if (String(other.invoice_ref) === ref) continue;
      if (other.status === 'Paid' || other.status === 'Overpaid') continue;
      var oPaise = toPaise(other.amount_due);
      if (Math.floor(oPaise / 100) === wholeR && (oPaise % 100) === paisePart) {
        collision = true;
        break;
      }
    }

    var snap = { version: 1, lines: [], flags: [] };
    try {
      snap = target.line_items_json ? JSON.parse(String(target.line_items_json)) : snap;
    } catch (e2) {}
    if (!Array.isArray(snap.flags)) snap.flags = [];
    if (collision && snap.flags.indexOf('PAISE_REUSED') === -1) {
      snap.flags.push('PAISE_REUSED');
    }

    var sheet = getSS().getSheetByName('Invoices');
    var values = sheet.getDataRange().getValues();
    var headers = values[0];
    var refIdx = headers.indexOf('invoice_ref');
    var amtIdx = headers.indexOf('amount_due');
    var snapIdx = headers.indexOf('line_items_json');
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][refIdx]) === ref) {
        var rowCopy = values[r].slice();
        rowCopy[amtIdx] = newAmount;
        rowCopy[snapIdx] = sanitizeCellForSheet_('Invoices', 'line_items_json', JSON.stringify(snap));
        applyTextFormatToRange_(sheet, 'Invoices', r + 1, 1);
        sheet.getRange(r + 1, 1, 1, headers.length).setValues([rowCopy]);
        clearTableCache('Invoices');
        break;
      }
    }
  });

  var recomputed = recomputeAndPersistCustomers_([custId]);
  logAudit(actor.role, actor.id, 'owner.updateInvoiceAmount', ref, 'old=' + oldAmount + ', new=' + newAmount + ', reason=' + reason, actor.deviceId);
  return { invoice_ref: ref, amount_due: newAmount, invoices: recomputed[custId] || [] };
}

function ownerMarkInvoiceSent(actor, payload) {
  var ref = String(payload.invoiceRef || '').trim();
  if (!ref) throw new AppError_('BAD_REQUEST', 'invoiceRef is required.', false);

  var invoices = readTable('Invoices', { useCache: false });
  var target = null;
  for (var i = 0; i < invoices.length; i++) {
    if (String(invoices[i].invoice_ref) === ref) {
      target = invoices[i];
      break;
    }
  }
  if (!target) throw new AppError_('NOT_FOUND', 'Invoice not found.', false);

  var existingSent = normalizeIso_(target.sent_at);
  if (existingSent) {
    return { invoice_ref: ref, sent_at: existingSent, alreadySent: true };
  }

  var sentAt = nowIsoString();
  updateRowByKey('Invoices', 'invoice_ref', ref, { sent_at: sentAt });
  logAudit(actor.role, actor.id, 'owner.markInvoiceSent', ref, 'Marked sent', actor.deviceId);
  return { invoice_ref: ref, sent_at: sentAt, alreadySent: false };
}

