/**
 * File: web/owner/views/payments.js
 * Purpose: QR modal (O-7, S-2), Mark Paid modal (O-8, D-21), and Correct Payment modal (O-9, S-5)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Never edit/delete payments; disable submit during request; send requestId; keep draft in memory on 401.
 */

(function (global) {
    'use strict';

    async function openQrModal(invoice) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var settings = await app.ensureSettings();

        var vpa = settings && settings.owner_vpa ? String(settings.owner_vpa).trim() : '';
        var ownerName = (settings && (settings.owner_name || settings.business_name)) || 'Car Wash';

    if (!vpa) {
      app.openModal(
        '<h2 class="m-0 mb-8">UPI QR — ' + app.esc(invoice.invoice_ref) + '</h2>' +
        '<div class="alert alert-danger m-0 mb-12">UPI ID not set. Ask the admin.</div>' +
        '<button type="button" class="btn btn-ghost w-100" id="btn-close-qr">Close</button>'
      );
      app.el('btn-close-qr').onclick = app.closeModal;
      return;
    }

        var payAmt = Number(invoice.balance) > 0 ? Number(invoice.balance) : Number(invoice.amount_due);
        var isPartialBal = Number(invoice.balance) < Number(invoice.amount_due);
        var uri = global.CarWashUpi.buildUpiUri({
            vpa: vpa,
            name: ownerName,
            amount: payAmt,
            ref: invoice.invoice_ref
        });

    app.openModal(
      '<div class="text-center">' +
      '<h2 class="m-0 mb-4">' + app.esc(invoice.invoice_ref) + '</h2>' +
      '<div class="fs-24 mb-4">' + app.esc(fmt.formatInr(payAmt)) + '</div>' +
      (isPartialBal ? '<div class="fs-12 text-warn mb-8">Remaining balance shown</div>' : '') +
      '<div id="qr-canvas-box" class="qr-box"></div>' +
      '<p class="my-8 font-semibold">Check the name shown is ' + app.esc(ownerName) + ' before paying</p>' +
      '<div class="flex-row-nowrap mt-12">' +
      '<button type="button" class="btn flex-1" id="btn-copy-upi">Copy UPI Link</button>' +
      '<button type="button" class="btn btn-ghost" id="btn-close-qr">Close</button>' +
      '</div></div>'
    );

        if (typeof global.qrcode === 'function') {
            var qr = global.qrcode(0, 'M');
            qr.addData(uri);
            qr.make();
            app.el('qr-canvas-box').innerHTML = qr.createSvgTag({ scalable: true });
            var svg = app.el('qr-canvas-box').querySelector('svg');
            if (svg) { svg.style.width = '220px'; svg.style.height = '220px'; }
        }

        app.requestWakeLock();
        app.el('btn-close-qr').onclick = app.closeModal;
        app.el('btn-copy-upi').onclick = function () {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(uri).then(function () {
                    app.el('btn-copy-upi').textContent = 'Copied!';
                }).catch(function () { });
            }
        };
    }

    function openMarkPaidModal(opts) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var draft = app.state.draftPayment || {};
        var requestId = draft.requestId || app.newId('PAY');
        var screenshotFileId = draft.screenshotFileId || '';

        var invOptions = '<option value="">Auto (oldest unpaid first)</option>' +
            (opts.invoices || []).filter(function (inv) { return Number(inv.balance) > 0; }).map(function (inv) {
                var sel = opts.invoiceRef === inv.invoice_ref ? ' selected' : '';
                return '<option value="' + app.esc(inv.invoice_ref) + '"' + sel + '>' + app.esc(inv.invoice_ref) + ' (Bal: ' + app.esc(fmt.formatInr(inv.balance)) + ')</option>';
            }).join('');

        app.openModal(
            '<h2 class="m-0 mb-4">Mark Paid — ' + app.esc(opts.customerName) + '</h2>' +
            '<p class="m-0 mb-12 meta-sm">Payments clear the oldest unpaid invoice first unless a specific invoice is picked.</p>' +
            '<form id="mark-paid-form">' +
            '<div class="form-row"><label for="mp-amount">Amount (INR)</label>' +
            '<input id="mp-amount" type="number" step="0.01" min="0.01" value="' + app.esc(draft.amount || opts.defaultAmount || '') + '" required></div>' +
            '<div class="form-row"><label for="mp-mode">Mode</label>' +
            '<select id="mp-mode"><option value="UPI">UPI</option><option value="cash">Cash</option></select></div>' +
            '<div class="form-row"><label for="mp-utr">UTR (optional, 6-30 alphanumerics)</label>' +
            '<input id="mp-utr" type="text" value="' + app.esc(draft.utr || '') + '" placeholder="e.g. 432198765432"></div>' +
            '<div class="form-row"><label for="mp-inv">Invoice</label><select id="mp-inv">' + invOptions + '</select></div>' +
            '<div class="form-row"><label for="mp-shot">Screenshot (optional)</label>' +
            '<input id="mp-shot" type="file" accept="image/*">' +
            '<div id="mp-shot-status" class="meta-xs mt-4"></div></div>' +
            '<div class="flex-row-nowrap">' +
            '<button type="submit" class="btn flex-1" id="btn-mp-submit">Confirm &amp; Save</button>' +
            '<button type="button" class="btn btn-ghost" id="btn-mp-cancel">Cancel</button></div>' +
            '</form>'
        );

    app.openModal(
      '<h2 class="m-0 mb-4">Mark Paid — ' + app.esc(opts.customerName) + '</h2>' +
      '<p class="m-0 mb-12 meta-sm">Payments clear the oldest unpaid invoice first unless a specific invoice is picked.</p>' +
      '<form id="mark-paid-form">' +
      '<div class="form-row"><label for="mp-amount">Amount (INR)</label>' +
      '<input id="mp-amount" type="number" step="0.01" min="0.01" value="' + app.esc(draft.amount || opts.defaultAmount || '') + '" required></div>' +
      '<div class="form-row"><label for="mp-mode">Mode</label>' +
      '<select id="mp-mode"><option value="UPI">UPI</option><option value="cash">Cash</option></select></div>' +
      '<div class="form-row"><label for="mp-utr">UTR (optional, 6-30 alphanumerics)</label>' +
      '<input id="mp-utr" type="text" value="' + app.esc(draft.utr || '') + '" placeholder="e.g. 432198765432"></div>' +
      '<div class="form-row"><label for="mp-inv">Invoice</label><select id="mp-inv">' + invOptions + '</select></div>' +
      '<div class="form-row"><label for="mp-shot">Screenshot (optional)</label>' +
      '<input id="mp-shot" type="file" accept="image/*">' +
      '<div id="mp-shot-status" class="meta-xs mt-4"></div></div>' +
      '<div class="flex-row-nowrap">' +
      '<button type="submit" class="btn flex-1" id="btn-mp-submit">Confirm &amp; Save</button>' +
      '<button type="button" class="btn btn-ghost" id="btn-mp-cancel">Cancel</button></div>' +
      '</form>'
    );

        app.el('mp-shot').addEventListener('change', async function () {
            var file = app.el('mp-shot').files && app.el('mp-shot').files[0];
            if (!file) return;
            app.el('mp-shot-status').textContent = 'Compressing & uploading screenshot...';
            app.el('btn-mp-submit').disabled = true;
            try {
                var compressed = await global.WorkerCamera.compressPhoto(file);
                var b64 = await global.WorkerCamera.blobToBase64(compressed.blob);
                var upRes = await app.api('uploadPhoto', {
                    base64: b64,
                    fileName: 'pay_' + requestId + '.jpg',
                    folderMonth: fmt.istDayToday().slice(0, 7)
                });
                if (!upRes.ok) {
                    app.el('mp-shot-status').textContent = app.plainError(upRes.error);
                } else {
                    screenshotFileId = upRes.data.fileId;
                    app.el('mp-shot-status').textContent = 'Screenshot uploaded.';
                }
            } catch (err) {
                app.el('mp-shot-status').textContent = err && err.message ? err.message : 'Upload failed.';
            } finally {
                app.el('btn-mp-submit').disabled = false;
            }
        });

        app.el('btn-mp-cancel').onclick = function () {
            app.state.draftPayment = null;
            app.closeModal();
        };

        app.el('mark-paid-form').addEventListener('submit', async function (e) {
            e.preventDefault();
            var amt = app.el('mp-amount').value.trim();
            var mode = app.el('mp-mode').value;
            var utr = app.el('mp-utr').value.trim().toUpperCase();
            var invRef = app.el('mp-inv').value;

            if (utr && !/^[A-Z0-9]{6,30}$/.test(utr)) {
                app.showError('UTR must be 6-30 alphanumeric characters.');
                return;
            }

            if (!window.confirm('Record ' + fmt.formatInr(amt) + ' (' + mode + ') for ' + opts.customerName + '?')) {
                return;
            }

            app.state.draftPayment = { amount: amt, mode: mode, utr: utr, requestId: requestId, screenshotFileId: screenshotFileId };
            var btn = app.el('btn-mp-submit');
            btn.disabled = true;
            btn.textContent = 'Saving...';

            var res = await app.api('owner.recordPayment', {
                customerId: opts.customerId,
                amount: amt,
                mode: mode,
                utr: utr,
                invoiceRef: invRef,
                screenshotFileId: screenshotFileId,
                requestId: requestId
            });

            btn.disabled = false;
            btn.textContent = 'Confirm & Save';
            if (!res.ok) {
                app.showError(app.plainError(res.error));
                return;
            }

            app.state.draftPayment = null;
            app.closeModal();
            if (opts.onDone) opts.onDone();
        });
    }

  function openReverseModal(opts) {
    var app = global.OwnerApp;
    var fmt = global.CarWashFormat;
    app.openModal(
      '<h2 class="m-0 mb-8">Correct Payment</h2>' +
      '<p class="m-0 mb-12 text-muted">This adds a reversing entry of <strong>-' + app.esc(fmt.formatInr(opts.amount)) + '</strong>. The original payment row stays unchanged.</p>' +
      '<form id="reverse-form">' +
      '<div class="form-row"><label for="rev-reason">Reason (min 3 chars)</label>' +
      '<input id="rev-reason" type="text" minlength="3" required></div>' +
      '<div class="flex-row-nowrap">' +
      '<button type="submit" class="btn btn-danger flex-1" id="btn-rev-submit">Add Reversal</button>' +
      '<button type="button" class="btn btn-ghost" id="btn-rev-cancel">Cancel</button></div>' +
      '</form>'
    );
    app.el('btn-rev-cancel').onclick = app.closeModal;
    app.el('reverse-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = app.el('btn-rev-submit');
      btn.disabled = true;
      var res = await app.api('owner.reversePayment', {
        paymentId: opts.paymentId,
        reason: app.el('rev-reason').value.trim()
      });
      btn.disabled = false;
      if (!res.ok) {
        app.showError(app.plainError(res.error));
        return;
      }
      app.closeModal();
      if (opts.onDone) opts.onDone();
    });
  }

    global.OwnerPaymentsView = {
        openQrModal: openQrModal,
        openMarkPaidModal: openMarkPaidModal,
        openReverseModal: openReverseModal
    };
})(window);

