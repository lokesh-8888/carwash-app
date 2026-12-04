/**
 * File: web/owner/views/customer.js
 * Purpose: Owner Customer read view (O-3, D-19) with on-demand photo modal, QR, Mark Paid, and Correct Payment
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Owner may see full plates; load 1 photo at a time on tap via getPhoto; never load 30 photos at once.
 */

(function (global) {
  'use strict';

  async function viewPhotoModal(fileId) {
    var app = global.OwnerApp;
    app.openModal('<p>Loading photo...</p>');
    var res = await app.api('getPhoto', { fileId: fileId, thumbnail: false });
    if (!res.ok) {
      app.openModal(
        '<p style="color:var(--bad-ink);">' + app.esc(app.plainError(res.error)) + '</p>' +
        '<button type="button" class="btn btn-ghost" id="btn-close-photo">Close</button>'
      );
      app.el('btn-close-photo').onclick = app.closeModal;
      return;
    }
    app.openModal(
      '<img src="' + app.esc(res.data.dataUrl) + '" alt="Wash photo" style="width:100%;border-radius:8px;display:block;margin-bottom:12px;">' +
      '<button type="button" class="btn btn-ghost" style="width:100%;" id="btn-close-photo">Close</button>'
    );
    app.el('btn-close-photo').onclick = app.closeModal;
  }

  async function render(customerId) {
    var app = global.OwnerApp;
    var fmt = global.CarWashFormat;
    var root = app.el('app-root');
    var reload = function () { render(customerId); };
    app.setRefreshFn(reload);
    root.innerHTML = '<div class="card">Loading customer...</div>';

    var res = await app.api('owner.getCustomer', { customerId: customerId });
    if (!res.ok) {
      root.innerHTML = '<div class="card">Could not load customer.</div>';
      app.showError(app.plainError(res.error), reload);
      return;
    }

    var d = res.data;
    var c = d.customer;
    app.setLastUpdated(d.as_of);

    var openTotal = 0;
    (d.invoices || []).forEach(function (inv) {
      if (Number(inv.balance) > 0) openTotal += Math.round(Number(inv.balance) * 100);
    });

    var priceText = c.custom_price ? (fmt.formatInr(c.custom_price) + ' (Custom)') : d.plan_label;
    var activeLabel = c.active === 'Y' ? 'Active' : ('Inactive' + (c.end_date ? ' (ended ' + c.end_date + ')' : ''));

    var vehHtml = (d.vehicles || []).map(function (v) {
      return '<li>' + app.esc(v.number_plate) + ' &mdash; ' + app.esc(v.type) + ' ' + app.esc(v.model) + ' (' + app.esc(v.colour) + ')' +
        (v.active === 'Y' ? '' : ' [Inactive]') + '</li>';
    }).join('') || '<li>No vehicles</li>';

    var washesHtml = (d.washes || []).map(function (w) {
      var photoBtn = w.photo_state === 'available'
        ? '<button type="button" class="btn btn-ghost btn-sm" data-photo="' + app.esc(w.photo_file_id) + '">View photo</button>'
        : '<span style="color:var(--muted);font-size:13px;">Photo removed</span>';
      var srcBadge = (w.source === 'late' || w.source === 'manual') ? ' <span class="pill pill-partial">' + app.esc(w.source) + '</span>' : '';
      return '<tr><td>' + app.esc(fmt.formatIstDateTime(w.washed_at)) + srcBadge + '</td>' +
        '<td>' + app.esc(w.number_plate) + '</td><td>' + app.esc(w.worker_id) + '</td><td>' + photoBtn + '</td></tr>';
    }).join('') || '<tr><td colspan="4">No washes logged.</td></tr>';

    var invHtml = (d.invoices || []).map(function (inv) {
      var stCls = inv.status === 'Paid' ? 'pill-paid' : (inv.status === 'Partial' ? 'pill-partial' : (inv.status === 'Overpaid' ? 'pill-credit' : 'pill-unpaid'));
      var canPay = Number(inv.balance) > 0;
      return '<tr>' +
        '<td><strong>' + app.esc(inv.invoice_ref) + '</strong><br><span style="font-size:12px;color:var(--muted);">' + app.esc(inv.month) + '</span></td>' +
        '<td><span class="pill ' + stCls + '">' + app.esc(inv.status) + '</span></td>' +
        '<td class="num">' + app.esc(fmt.formatInr(inv.amount_due)) + '</td>' +
        '<td class="num">' + app.esc(fmt.formatInr(inv.balance)) + '</td>' +
        '<td>' +
        (canPay ? '<button type="button" class="btn btn-ghost btn-sm" data-qr="' + app.esc(inv.invoice_ref) + '">QR</button> ' : '') +
        (canPay ? '<button type="button" class="btn btn-sm" data-pay-inv="' + app.esc(inv.invoice_ref) + '" data-bal="' + app.esc(inv.balance) + '">Mark Paid</button>' : '') +
        '</td></tr>';
    }).join('') || '<tr><td colspan="5">No invoices.</td></tr>';

    var payHtml = (d.payments || []).map(function (p) {
      var tag = p.is_reversal ? ' <span class="pill pill-unpaid">Reversal</span>' : (p.is_reversed ? ' <span class="pill pill-partial">Reversed</span>' : '');
      var canCorrect = !p.is_reversal && !p.is_reversed;
      return '<tr>' +
        '<td>' + app.esc(p.paid_on) + tag + '<br><span style="font-size:12px;color:var(--muted);">' + app.esc(p.mode) + (p.utr ? ' &middot; ' + app.esc(p.utr) : '') + '</span></td>' +
        '<td>' + app.esc(p.invoice_ref || 'Unallocated') + '</td>' +
        '<td class="num">' + app.esc(fmt.formatInr(p.amount)) + '</td>' +
        '<td>' + (canCorrect ? '<button type="button" class="btn btn-ghost btn-sm" data-correct="' + app.esc(p.payment_id) + '" data-amt="' + app.esc(p.amount) + '">Correct</button>' : '') + '</td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="4">No payments.</td></tr>';

    root.innerHTML =
      '<p style="margin:0 0 10px;"><a href="#dues" style="color:var(--accent);text-decoration:none;font-weight:600;">&larr; Back to Dues</a></p>' +
      '<div class="card">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">' +
      '<div><h1 style="margin:0;font-size:20px;">' + app.esc(c.name) + ' <span style="color:var(--muted);font-size:14px;">(' + app.esc(c.customer_id) + ')</span></h1>' +
      '<p style="margin:4px 0;color:var(--muted);">' + app.esc(c.flat_or_address) + ' &middot; Phone: ' + app.esc(c.phone) + '</p>' +
      '<p style="margin:4px 0;">Plan: <strong>' + app.esc(priceText) + '</strong> &middot; ' + app.esc(activeLabel) + '</p></div>' +
      '<button type="button" class="btn" id="btn-cust-mark-paid">Mark Paid (' + app.esc(fmt.formatPaiseInr(openTotal)) + ')</button>' +
      '</div></div>' +

      '<details class="card" open><summary style="font-weight:700;cursor:pointer;">Vehicles (' + d.vehicles.length + ')</summary><ul style="margin:10px 0 0;padding-left:18px;">' + vehHtml + '</ul></details>' +
      '<details class="card" open><summary style="font-weight:700;cursor:pointer;">Invoices (' + d.invoices.length + ')</summary><div style="overflow-x:auto;margin-top:8px;"><table class="data-table"><thead><tr><th>Ref</th><th>Status</th><th class="num">Due</th><th class="num">Balance</th><th>Actions</th></tr></thead><tbody>' + invHtml + '</tbody></table></div></details>' +
      '<details class="card" open><summary style="font-weight:700;cursor:pointer;">Payments (' + d.payments.length + ')</summary><div style="overflow-x:auto;margin-top:8px;"><table class="data-table"><thead><tr><th>Date / Mode</th><th>Invoice</th><th class="num">Amount</th><th>Action</th></tr></thead><tbody>' + payHtml + '</tbody></table></div></details>' +
      '<details class="card"><summary style="font-weight:700;cursor:pointer;">Last 30 Washes (' + d.washes.length + ')</summary><div style="overflow-x:auto;margin-top:8px;"><table class="data-table"><thead><tr><th>When</th><th>Plate</th><th>Worker</th><th>Photo</th></tr></thead><tbody>' + washesHtml + '</tbody></table></div></details>';

    app.el('btn-cust-mark-paid').addEventListener('click', function () {
      global.OwnerPaymentsView.openMarkPaidModal({
        customerId: c.customer_id,
        customerName: c.name,
        invoices: d.invoices,
        defaultAmount: openTotal > 0 ? (openTotal / 100).toFixed(2) : '',
        onDone: reload
      });
    });

    root.addEventListener('click', function (e) {
      var photoBtn = e.target.closest('[data-photo]');
      if (photoBtn) { viewPhotoModal(photoBtn.getAttribute('data-photo')); return; }

      var qrBtn = e.target.closest('[data-qr]');
      if (qrBtn) {
        var ref = qrBtn.getAttribute('data-qr');
        var inv = (d.invoices || []).find(function (x) { return x.invoice_ref === ref; });
        if (inv) global.OwnerPaymentsView.openQrModal(inv);
        return;
      }

      var payBtn = e.target.closest('[data-pay-inv]');
      if (payBtn) {
        global.OwnerPaymentsView.openMarkPaidModal({
          customerId: c.customer_id,
          customerName: c.name,
          invoices: d.invoices,
          invoiceRef: payBtn.getAttribute('data-pay-inv'),
          defaultAmount: Number(payBtn.getAttribute('data-bal')).toFixed(2),
          onDone: reload
        });
        return;
      }

      var corrBtn = e.target.closest('[data-correct]');
      if (corrBtn) {
        global.OwnerPaymentsView.openReverseModal({
          paymentId: corrBtn.getAttribute('data-correct'),
          amount: corrBtn.getAttribute('data-amt'),
          onDone: reload
        });
      }
    });
  }

  global.OwnerCustomerView = { render: render };
})(window);

