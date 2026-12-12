/**
 * File: apps-script/Payments.gs
 * Purpose: Append-only payment recording, reversals, and listing using BillingCore
 * Owning phase: Phase 2 (v0.0.3)
 * Rule: Payments are append-only; never edit or delete rows; enforce unique UTR and recompute customer (BR-11, S-4, S-5).
 */

function ownerRecordPayment(actor, payload) {
  var todayYmd = todayIstYmd_();

  var result = withScriptLock_(function () {
    var existingPayments = readTable('Payments', { useCache: false }).map(function (p) {
      return Object.assign({}, p, {
        paid_on: normalizeYmd_(p.paid_on),
        marked_at: normalizeIso_(p.marked_at)
      });
    });
    var invoices = readTable('Invoices', { useCache: false }).map(function (inv) {
      return Object.assign({}, inv, { created_at: normalizeIso_(inv.created_at) });
    });

    var validated;
    try {
      validated = validatePayment(payload, existingPayments, invoices, todayYmd);
    } catch (err) {
      rethrowCoreError_(err);
    }

    if (validated.duplicate) {
      return { duplicate: true, payment: validated.existing, customerId: validated.existing.customer_id };
    }

    var p = validated.payment;
    var row = {
      payment_id: p.payment_id || generateId('PAY'),
      customer_id: p.customer_id,
      invoice_ref: p.invoice_ref,
      amount: p.amount,
      paid_on: p.paid_on,
      mode: p.mode,
      utr: p.utr,
      screenshot_file_id: p.screenshot_file_id,
      reason: p.reason,
      marked_by: actor.id,
      marked_at: nowIsoString(),
      reverses_payment_id: ''
    };

    var headers = SCHEMA.Payments;
    var sheet = getSS().getSheetByName('Payments');
    var matrixRow = headers.map(function (h) {
      var raw = Object.prototype.hasOwnProperty.call(row, h) && row[h] !== undefined ? row[h] : '';
      return sanitizeCellForSheet_('Payments', h, raw);
    });
    var startRow = Math.max(sheet.getLastRow() + 1, 2);
    applyTextFormatToRange_(sheet, 'Payments', startRow, 1);
    sheet.getRange(startRow, 1, 1, headers.length).setValues([matrixRow]);
    clearTableCache('Payments');

    var recomputed = recomputeAndPersistCustomers_([row.customer_id]);
    return { duplicate: false, payment: row, customerId: row.customer_id, recomputed: recomputed };
  });

  var recomputed = result.recomputed || recomputeAndPersistCustomers_([result.customerId]);
  if (!result.duplicate) {
    logAudit(
      actor.role,
      actor.id,
      'owner.recordPayment',
      result.payment.payment_id,
      'customer=' + result.customerId + ', amount=' + result.payment.amount + ', mode=' + result.payment.mode,
      actor.deviceId
    );
  }

  return {
    duplicate: result.duplicate,
    payment: result.payment,
    invoices: recomputed[result.customerId] || []
  };
}

function ownerReversePayment(actor, payload) {
  var paymentId = String(payload.paymentId || '').trim();
  var reason = String(payload.reason || '').trim();
  if (!paymentId) throw new AppError_('BAD_REQUEST', 'paymentId is required.', false);

  var todayYmd = todayIstYmd_();

  var revResult = withScriptLock_(function () {
    var payments = readTable('Payments', { useCache: false }).map(function (p) {
      return Object.assign({}, p, {
        paid_on: normalizeYmd_(p.paid_on),
        marked_at: normalizeIso_(p.marked_at)
      });
    });
    var original = null;
    for (var i = 0; i < payments.length; i++) {
      if (String(payments[i].payment_id) === paymentId) {
        original = payments[i];
        break;
      }
    }

    var built;
    try {
      built = buildReversal(original, payments, reason, todayYmd);
    } catch (err) {
      rethrowCoreError_(err);
    }

    var revRow = Object.assign({}, built, {
      payment_id: generateId('REV'),
      marked_by: actor.id,
      marked_at: nowIsoString()
    });

    var headers = SCHEMA.Payments;
    var sheet = getSS().getSheetByName('Payments');
    var matrixRow = headers.map(function (h) {
      var raw = Object.prototype.hasOwnProperty.call(revRow, h) && revRow[h] !== undefined ? revRow[h] : '';
      return sanitizeCellForSheet_('Payments', h, raw);
    });
    var startRow = Math.max(sheet.getLastRow() + 1, 2);
    applyTextFormatToRange_(sheet, 'Payments', startRow, 1);
    sheet.getRange(startRow, 1, 1, headers.length).setValues([matrixRow]);
    clearTableCache('Payments');

    var recomputed = recomputeAndPersistCustomers_([revRow.customer_id]);
    return { revRow: revRow, recomputed: recomputed };
  });

  var revRow = revResult.revRow;
  var recomputed = revResult.recomputed;
  revResult = revRow;
  logAudit(
    actor.role,
    actor.id,
    'owner.reversePayment',
    revResult.payment_id,
    'reverses=' + paymentId + ', reason=' + reason,
    actor.deviceId
  );

  return {
    reversal: revResult,
    invoices: recomputed[revResult.customer_id] || []
  };
}

function ownerListPayments(payload) {
  var rows = readTable('Payments', { useCache: false });
  var custFilter = payload.customerId ? String(payload.customerId).trim() : '';
  var refFilter = payload.invoiceRef ? String(payload.invoiceRef).trim() : '';

  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var p = rows[i];
    if (custFilter && String(p.customer_id) !== custFilter) continue;
    if (refFilter && String(p.invoice_ref) !== refFilter) continue;
    list.push(Object.assign({}, p, {
      paid_on: normalizeYmd_(p.paid_on),
      marked_at: normalizeIso_(p.marked_at)
    }));
  }
  return { payments: list };
}

