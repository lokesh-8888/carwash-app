/**
 * File: apps-script/Export.gs
 * Purpose: Monthly invoices + payments CSV export with UTF-8 BOM and formula-injection guard (O-13, D-29)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Owner-only; month must not be in the future; read Invoices, Payments, Customers once each.
 */

function ownerExportMonth(payload) {
  var month = String((payload && payload.month) || '').trim();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw new AppError_('BAD_REQUEST', 'month must be YYYY-MM.', false);
  }
  var curMonth = dashIstMonth_(Date.now());
  if (month > curMonth) {
    throw new AppError_('BAD_REQUEST', 'Cannot export a future month.', false);
  }

  var customers = readTable('Customers', { useCache: false });
  var custNames = {};
  for (var i = 0; i < customers.length; i++) {
    custNames[String(customers[i].customer_id)] = String(customers[i].name || '');
  }

  var invHeaders = [
    'invoice_ref', 'customer_id', 'customer_name', 'month',
    'amount_due', 'status', 'amount_received', 'balance',
    'created_at', 'sent_at', 'days_overdue'
  ];
  var invRows = readTable('Invoices', { useCache: false })
    .map(function (inv) {
      return Object.assign({}, inv, {
        month: normalizeMonth_(inv.month),
        created_at: normalizeIso_(inv.created_at),
        sent_at: normalizeIso_(inv.sent_at),
        customer_name: custNames[String(inv.customer_id)] || ''
      });
    })
    .filter(function (inv) { return inv.month === month; });

  var payHeaders = [
    'payment_id', 'customer_id', 'customer_name', 'invoice_ref',
    'amount', 'paid_on', 'mode', 'utr', 'reason',
    'marked_by', 'marked_at', 'reverses_payment_id'
  ];
  var payRows = readTable('Payments', { useCache: false })
    .map(function (p) {
      return Object.assign({}, p, {
        paid_on: normalizeYmd_(p.paid_on),
        marked_at: normalizeIso_(p.marked_at),
        customer_name: custNames[String(p.customer_id)] || ''
      });
    })
    .filter(function (p) { return p.paid_on.slice(0, 7) === month; });

  var invoicesCsv = buildCsv(invHeaders, invRows, new Set(['amount_due', 'amount_received', 'balance']));
  var paymentsCsv = buildCsv(payHeaders, payRows, new Set(['amount']));

  return {
    month: month,
    filenameBase: 'carwash-' + month,
    invoicesCsv: invoicesCsv,
    paymentsCsv: paymentsCsv
  };
}

