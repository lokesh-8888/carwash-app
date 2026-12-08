/**
 * File: web/owner/views/invoices.js
 * Purpose: Monthly invoice review, run, edit unsent/unpaid amount, mark sent, and QR (O-6, O-7)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Confirm before running invoices; edit amount requires reason; QR uses current balance.
 */

(function (global) {
    'use strict';

    function defaultPrevMonth() {
        var d = new Date();
        var ist = new Date(d.getTime() + 330 * 60 * 1000);
        var y = ist.getUTCFullYear();
        var m = ist.getUTCMonth(); // 0-indexed, so equals previous month 1-indexed
        if (m === 0) { y -= 1; m = 12; }
        return y + '-' + String(m).padStart(2, '0');
    }

    function showLineItemsModal(inv) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var lines = (inv.line_items && inv.line_items.lines) || [];
        var flags = (inv.line_items && inv.line_items.flags) || [];
        var rows = lines.map(function (l) {
            return '<tr><td>' + app.esc(l.label) + ' (' + app.esc(l.plan_code) + ')</td>' +
                '<td>' + (l.prorated ? (l.active_days + '/' + l.days_in_month + 'd') : 'Full') + '</td>' +
                '<td class="num">' + app.esc(fmt.formatInr(l.amount)) + '</td></tr>';
        }).join('') || '<tr><td colspan="3">No line items.</td></tr>';

        app.openModal(
            '<h2 style="margin:0 0 8px;">' + app.esc(inv.invoice_ref) + '</h2>' +
            (flags.length ? '<div class="alert alert-warn">Flags: ' + app.esc(flags.join(', ')) + '</div>' : '') +
            '<table class="data-table"><thead><tr><th>Plan</th><th>Days</th><th class="num">Amount</th></tr></thead><tbody>' + rows + '</tbody></table>' +
            '<button type="button" class="btn btn-ghost" style="width:100%;margin-top:12px;" id="btn-close-lines">Close</button>'
        );
        app.el('btn-close-lines').onclick = app.closeModal;
    }

    function openEditAmountModal(inv, onDone) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        app.openModal(
            '<h2 style="margin:0 0 8px;">Edit Amount — ' + app.esc(inv.invoice_ref) + '</h2>' +
            '<p style="margin:0 0 12px;color:var(--muted);">Current amount: <strong>' + app.esc(fmt.formatInr(inv.amount_due)) + '</strong></p>' +
            '<form id="edit-amt-form">' +
            '<div class="form-row"><label for="edit-amt-val">New Amount (INR)</label>' +
            '<input id="edit-amt-val" type="number" step="0.01" min="0.01" value="' + app.esc(Number(inv.amount_due).toFixed(2)) + '" required></div>' +
            '<div class="form-row"><label for="edit-amt-reason">Reason (min 3 chars)</label>' +
            '<input id="edit-amt-reason" type="text" minlength="3" required></div>' +
            '<div style="display:flex;gap:8px;">' +
            '<button type="submit" class="btn" id="btn-save-amt" style="flex:1;">Save Amount</button>' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-amt">Cancel</button></div>' +
            '</form>'
        );
        app.el('btn-cancel-amt').onclick = app.closeModal;
        app.el('edit-amt-form').addEventListener('submit', async function (e) {
            e.preventDefault();
            var btn = app.el('btn-save-amt');
            btn.disabled = true;
            var res = await app.api('owner.updateInvoiceAmount', {
                invoiceRef: inv.invoice_ref,
                amount: app.el('edit-amt-val').value,
                reason: app.el('edit-amt-reason').value.trim()
            });
            btn.disabled = false;
            if (!res.ok) {
                app.showError(app.plainError(res.error));
                return;
            }
            app.closeModal();
            onDone();
        });
    }

    async function render(selectedMonth) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var root = app.el('app-root');
        var month = selectedMonth || defaultPrevMonth();
        var reload = function () { render(month); };
        app.setRefreshFn(reload);

    var settings = await app.ensureSettings();
    var firstBilling = (settings && settings.first_billing_month) ? String(settings.first_billing_month).slice(0, 7) : '';
    var beforeFirst = Boolean(firstBilling && month < firstBilling);

    root.innerHTML =
      '<div class="alert alert-info">Invoices are generated automatically on your billing day. You can also run a past month below.</div>' +
      (firstBilling ? '<div class="alert alert-warn">Billing starts from <strong>' + app.esc(firstBilling) + '</strong>. Earlier months are disabled.</div>' : '') +
      '<div class="card" style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;">' +
      '<div style="flex:1;min-width:160px;"><label for="inv-month">Month</label><input id="inv-month" type="month"' + (firstBilling ? ' min="' + app.esc(firstBilling) + '"' : '') + ' value="' + app.esc(month) + '"></div>' +
      '<button type="button" class="btn" id="btn-run-inv"' + (beforeFirst ? ' disabled' : '') + '>Run Invoices Now</button>' +
      '</div>' +
      '<div id="inv-summary"></div>' +
      '<div id="inv-list"><div class="card">Loading invoices...</div></div>';

        app.el('inv-month').addEventListener('change', function (e) {
            render(e.target.value);
        });

        app.el('btn-run-inv').addEventListener('click', async function () {
            if (!window.confirm('Run invoices for ' + month + '? Existing invoices for this month will never be altered.')) return;
            var btn = app.el('btn-run-inv');
            btn.disabled = true;
            var runRes = await app.api('owner.runInvoices', { month: month });
            btn.disabled = false;
            if (!runRes.ok) {
                app.showError(app.plainError(runRes.error));
                return;
            }
            var s = runRes.data.summary;
            var flagsHtml = (s.flagged && s.flagged.length)
                ? '<br>Flags: ' + app.esc(s.flagged.map(function (f) { return f.customer_id + ' (' + f.flag + ')'; }).join(', '))
                : '';
            app.el('inv-summary').innerHTML =
                '<div class="card"><strong>Job Summary (' + app.esc(month) + '):</strong> Created ' + app.esc(s.created) +
                ', Skipped existing ' + app.esc(s.skipped_existing) +
                ', Not eligible ' + app.esc(s.skipped_not_eligible) +
                ', Zero ' + app.esc(s.skipped_zero) +
                ', Paise reused ' + app.esc(s.paise_reused) + flagsHtml + '</div>';
            render(month);
        });

        var res = await app.api('owner.listInvoices', { month: month });
        if (!res.ok) {
            app.el('inv-list').innerHTML = '<div class="card">Could not load invoices.</div>';
            app.showError(app.plainError(res.error), reload);
            return;
        }

        var invoices = res.data.invoices || [];
        if (invoices.length === 0) {
            app.el('inv-list').innerHTML = '<div class="card">No invoices for ' + app.esc(month) + '.</div>';
            return;
        }

        var rowsHtml = invoices.map(function (inv) {
            var stCls = inv.status === 'Paid' ? 'pill-paid' : (inv.status === 'Partial' ? 'pill-partial' : (inv.status === 'Overpaid' ? 'pill-credit' : 'pill-unpaid'));
            var canEdit = !inv.sent_at && Number(inv.amount_received || 0) === 0;
            var canQr = Number(inv.balance) > 0;
            return '<tr>' +
                '<td><a href="#customer-' + app.esc(inv.customer_id) + '" style="font-weight:600;color:var(--accent);text-decoration:none;">' + app.esc(inv.invoice_ref) + '</a>' +
                '<br><span style="font-size:12px;color:var(--muted);">' + app.esc(inv.customer_id) + (inv.sent_at ? ' &middot; Sent' : '') + '</span></td>' +
                '<td><span class="pill ' + stCls + '">' + app.esc(inv.status) + '</span></td>' +
                '<td class="num">' + app.esc(fmt.formatInr(inv.amount_due)) + '</td>' +
                '<td class="num">' + app.esc(fmt.formatInr(inv.balance)) + '</td>' +
                '<td style="display:flex;gap:6px;flex-wrap:wrap;">' +
                '<button type="button" class="btn btn-ghost btn-sm" data-lines="' + app.esc(inv.invoice_ref) + '">Lines</button>' +
                (canQr ? '<button type="button" class="btn btn-ghost btn-sm" data-qr="' + app.esc(inv.invoice_ref) + '">QR</button>' : '') +
                (canEdit ? '<button type="button" class="btn btn-ghost btn-sm" data-edit="' + app.esc(inv.invoice_ref) + '">Edit</button>' : '') +
                (!inv.sent_at ? '<button type="button" class="btn btn-sm" data-sent="' + app.esc(inv.invoice_ref) + '">Mark Sent</button>' : '') +
                '</td></tr>';
        }).join('');

        app.el('inv-list').innerHTML =
            '<div class="card" style="overflow-x:auto;"><table class="data-table">' +
            '<thead><tr><th>Invoice</th><th>Status</th><th class="num">Due</th><th class="num">Balance</th><th>Actions</th></tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody></table></div>';

        app.el('inv-list').addEventListener('click', async function (e) {
            var linesBtn = e.target.closest('[data-lines]');
            if (linesBtn) {
                var inv = invoices.find(function (x) { return x.invoice_ref === linesBtn.getAttribute('data-lines'); });
                if (inv) showLineItemsModal(inv);
                return;
            }
            var qrBtn = e.target.closest('[data-qr]');
            if (qrBtn) {
                var invQ = invoices.find(function (x) { return x.invoice_ref === qrBtn.getAttribute('data-qr'); });
                if (invQ) global.OwnerPaymentsView.openQrModal(invQ);
                return;
            }
            var editBtn = e.target.closest('[data-edit]');
            if (editBtn) {
                var invE = invoices.find(function (x) { return x.invoice_ref === editBtn.getAttribute('data-edit'); });
                if (invE) openEditAmountModal(invE, reload);
                return;
            }
            var sentBtn = e.target.closest('[data-sent]');
            if (sentBtn) {
                sentBtn.disabled = true;
                var sRes = await app.api('owner.markInvoiceSent', { invoiceRef: sentBtn.getAttribute('data-sent') });
                sentBtn.disabled = false;
                if (!sRes.ok) { app.showError(app.plainError(sRes.error)); return; }
                reload();
            }
        });
    }

    global.OwnerInvoicesView = { render: render };
})(window);

