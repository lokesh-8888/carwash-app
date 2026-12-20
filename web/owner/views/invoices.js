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
            '<h2 class="m-0 mb-8">' + app.esc(inv.invoice_ref) + '</h2>' +
            (flags.length ? '<div class="alert alert-warn">Flags: ' + app.esc(flags.join(', ')) + '</div>' : '') +
            '<table class="data-table"><thead><tr><th>Plan</th><th>Days</th><th class="num">Amount</th></tr></thead><tbody>' + rows + '</tbody></table>' +
            '<button type="button" class="btn btn-ghost w-100 mt-12" id="btn-close-lines">Close</button>'
        );
        app.el('btn-close-lines').onclick = app.closeModal;
    }

    function openEditAmountModal(inv, onDone) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        app.openModal(
            '<h2 class="m-0 mb-8">Edit Amount — ' + app.esc(inv.invoice_ref) + '</h2>' +
            '<p class="m-0 mb-12 text-muted">Current amount: <strong>' + app.esc(fmt.formatInr(inv.amount_due)) + '</strong></p>' +
            '<form id="edit-amt-form">' +
            '<div class="form-row"><label for="edit-amt-val">New Amount (INR)</label>' +
            '<input id="edit-amt-val" type="number" step="0.01" min="0.01" value="' + app.esc(Number(inv.amount_due).toFixed(2)) + '" required></div>' +
            '<div class="form-row"><label for="edit-amt-reason">Reason (min 3 chars)</label>' +
            '<input id="edit-amt-reason" type="text" minlength="3" required></div>' +
            '<div class="flex-row-nowrap">' +
            '<button type="submit" class="btn flex-1" id="btn-save-amt">Save Amount</button>' +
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
                newAmount: app.el('edit-amt-val').value,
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

    async function render(selectedMonth, summaryHtml) {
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
      (firstBilling ? '<div class="alert alert-warn"><span>Billing starts from <strong>' + app.esc(firstBilling) + '</strong>. Earlier months are disabled.</span></div>' : '') +
      '<div class="card flex-end">' +
      '<div class="field-flex-1-md"><label for="inv-month">Month</label><input id="inv-month" type="month"' + (firstBilling ? ' min="' + app.esc(firstBilling) + '"' : '') + ' value="' + app.esc(month) + '"></div>' +
      '<button type="button" class="btn btn-ghost" id="btn-preview-inv"' + (beforeFirst ? ' disabled' : '') + '>Preview</button>' +
      '<button type="button" class="btn" id="btn-run-inv"' + (beforeFirst ? ' disabled' : '') + '>Run Invoices Now</button>' +
      '</div>' +
      '<div id="inv-preview"></div>' +
      '<div id="inv-summary">' + (summaryHtml || '') + '</div>' +
      '<div id="inv-list">' + app.skeletonHtml(5) + '</div>';

        var lastPreview = null;

        app.el('inv-month').addEventListener('change', function (e) {
            render(e.target.value);
        });

        app.el('btn-preview-inv').addEventListener('click', async function () {
            var pBtn = app.el('btn-preview-inv');
            pBtn.disabled = true;
            pBtn.textContent = 'Previewing...';
            var pRes = await app.api('owner.previewInvoices', { month: month });
            pBtn.disabled = false;
            pBtn.textContent = 'Preview';
            if (!pRes.ok) {
                app.showError(app.plainError(pRes.error));
                return;
            }
            var pv = pRes.data;
            lastPreview = pv;
            var pvRows = (pv.rows || []).map(function (r) {
                var lineStr = (r.lines || []).map(function (ln) {
                    return ln.label + ' (' + fmt.formatInr(ln.amount) + (ln.prorated ? ', pro-rated' : '') + ')';
                }).join(', ');
                return '<tr>' +
                    '<td><strong>' + app.esc(r.name) + '</strong><br><span class="meta-xs">' + app.esc(r.customer_id) + '</span></td>' +
                    '<td>' + app.esc(lineStr) + '</td>' +
                    '<td class="num">' + app.esc(fmt.formatInr(r.amount_due_indicative)) + '</td>' +
                    '<td>' + app.esc((r.flags || []).join(', ') || '-') + '</td></tr>';
            }).join('');
            var pvMobRows = (pv.rows || []).map(function (r) {
                var lineStr = (r.lines || []).map(function (ln) {
                    return ln.label + ' (' + fmt.formatInr(ln.amount) + (ln.prorated ? ', pro-rated' : '') + ')';
                }).join(', ');
                var flags = (r.flags || []).join(', ');
                return '<div class="card mb-8">' +
                    '<div class="flex-between"><div><strong>' + app.esc(r.name) + '</strong> <span class="meta-xs">(' + app.esc(r.customer_id) + ')</span></div>' +
                    '<strong class="num">' + app.esc(fmt.formatInr(r.amount_due_indicative)) + '</strong></div>' +
                    '<div class="meta-sm mt-4">' + app.esc(lineStr) + '</div>' +
                    (flags ? '<div class="meta-xs text-warn mt-4">Flags: ' + app.esc(flags) + '</div>' : '') +
                    '</div>';
            }).join('');
            var previewEl = app.el('inv-preview');
            if (!previewEl) return;
            previewEl.innerHTML =
                '<div class="card">' +
                '<div class="flex-between mb-8"><h2 class="m-0 fs-16">Preview (' + app.esc(pv.month) + ') — Read-Only</h2>' +
                '<span class="meta-sm">' + app.esc(pv.totals.customer_count) + ' customers &middot; Expected total: <strong>' + app.esc(fmt.formatInr(pv.totals.expected_total)) + '</strong></span></div>' +
                '<p class="m-0 mb-10 meta-xs">' + app.esc(pv.note || '') + '</p>' +
                (pvRows ? '<div class="table-wrap desktop-only"><table class="data-table"><thead><tr><th>Customer</th><th>Lines</th><th class="num">Indicative Due</th><th>Flags</th></tr></thead><tbody>' + pvRows + '</tbody></table></div>' +
                    '<div class="mobile-list">' + pvMobRows + '</div>'
                    : '<p class="m-0 meta-sm">No new invoices would be generated for ' + app.esc(pv.month) + '.</p>') +
                '</div>';
        });

        app.el('btn-run-inv').addEventListener('click', async function () {
            var confirmMsg = 'Run invoices for ' + month + '? Existing invoices for this month will never be altered.';
            if (lastPreview && lastPreview.month === month && lastPreview.totals) {
                confirmMsg = 'Run invoices for ' + month + '?\nExpected total: ' + fmt.formatInr(lastPreview.totals.expected_total) + ' across ' + lastPreview.totals.customer_count + ' customers.\nExisting invoices will never be altered.';
            }
            if (!window.confirm(confirmMsg)) return;
            var btn = app.el('btn-run-inv');
            btn.disabled = true;
            var runRes = await app.api('owner.runInvoices', { month: month });
            btn.disabled = false;
            if (!runRes.ok) {
                app.showError(app.plainError(runRes.error));
                return;
            }
            if (!app.el('inv-list')) return;
            var s = runRes.data.summary;
            var flagsHtml = (s.flagged && s.flagged.length)
                ? '<br>Flags: ' + app.esc(s.flagged.map(function (f) { return f.customer_id + ' (' + f.flag + ')'; }).join(', '))
                : '';
            var summaryHtml =
                '<div class="card"><strong>Job Summary (' + app.esc(month) + '):</strong> Created ' + app.esc(s.created) +
                ', Skipped existing ' + app.esc(s.skipped_existing) +
                ', Not eligible ' + app.esc(s.skipped_not_eligible) +
                ', Zero ' + app.esc(s.skipped_zero) +
                ', Paise reused ' + app.esc(s.paise_reused) + flagsHtml + '</div>';
            render(month, summaryHtml);
        });

        var res = await app.api('owner.listInvoices', { month: month });
        var invListEl = app.el('inv-list');
        var invMonthEl = app.el('inv-month');
        if (!invListEl || (invMonthEl && invMonthEl.value !== month)) return;
        if (!res.ok) {
            invListEl.innerHTML = '<div class="card">Could not load invoices.</div>';
            app.showError(app.plainError(res.error), reload);
            return;
        }

        var invoices = res.data.invoices || [];
        if (invoices.length === 0) {
            invListEl.innerHTML = '<div class="card">No invoices for ' + app.esc(month) + '.</div>';
            return;
        }

        var rowsHtml = invoices.map(function (inv) {
            var stCls = inv.status === 'Paid' ? 'pill-paid' : (inv.status === 'Partial' ? 'pill-partial' : (inv.status === 'Overpaid' ? 'pill-credit' : 'pill-unpaid'));
            var canEdit = !inv.sent_at && Number(inv.amount_received || 0) === 0;
            var canQr = Number(inv.balance) > 0;
            return '<tr>' +
                '<td><a href="#customer-' + app.esc(inv.customer_id) + '" class="link-accent">' + app.esc(inv.invoice_ref) + '</a>' +
                '<br><span class="meta-xs">' + app.esc(inv.customer_name || inv.customer_id) + ' (' + app.esc(inv.customer_id) + ')' + (inv.sent_at ? ' &middot; Sent' : '') + '</span></td>' +
                '<td><span class="pill ' + stCls + '">' + app.esc(inv.status) + '</span></td>' +
                '<td class="num">' + app.esc(fmt.formatInr(inv.amount_due)) + '</td>' +
                '<td class="num">' + app.esc(fmt.formatInr(inv.balance)) + '</td>' +
                '<td class="flex-row-6">' +
                '<button type="button" class="btn btn-ghost btn-sm" data-lines="' + app.esc(inv.invoice_ref) + '">Lines</button>' +
                (canQr ? '<button type="button" class="btn btn-ghost btn-sm" data-qr="' + app.esc(inv.invoice_ref) + '">QR</button>' : '') +
                (canEdit ? '<button type="button" class="btn btn-ghost btn-sm" data-edit="' + app.esc(inv.invoice_ref) + '">Edit</button>' : '') +
                (!inv.sent_at ? '<button type="button" class="btn btn-sm" data-sent="' + app.esc(inv.invoice_ref) + '">Mark Sent</button>' : '') +
                '</td></tr>';
        }).join('');

        var mobHtml = invoices.map(function (inv) {
            var stCls = inv.status === 'Paid' ? 'pill-paid' : (inv.status === 'Partial' ? 'pill-partial' : (inv.status === 'Overpaid' ? 'pill-credit' : 'pill-unpaid'));
            var canEdit = !inv.sent_at && Number(inv.amount_received || 0) === 0;
            var canQr = Number(inv.balance) > 0;
            return '<div class="card">' +
                '<div class="flex-between">' +
                '<div><a href="#customer-' + app.esc(inv.customer_id) + '" class="link-accent">' + app.esc(inv.invoice_ref) + '</a>' +
                '<div class="meta-xs">' + app.esc(inv.customer_name || inv.customer_id) + ' (' + app.esc(inv.customer_id) + ')' + (inv.sent_at ? ' &middot; Sent' : '') + '</div></div>' +
                '<span class="pill ' + stCls + '">' + app.esc(inv.status) + '</span>' +
                '</div>' +
                '<div class="flex-between mt-8">' +
                '<span class="meta-sm">Due: <strong class="num">' + app.esc(fmt.formatInr(inv.amount_due)) + '</strong></span>' +
                '<span class="meta-sm">Balance: <strong class="num">' + app.esc(fmt.formatInr(inv.balance)) + '</strong></span>' +
                '</div>' +
                '<div class="flex-row-6 mt-10">' +
                '<button type="button" class="btn btn-ghost btn-sm" data-lines="' + app.esc(inv.invoice_ref) + '">Lines</button>' +
                (canQr ? '<button type="button" class="btn btn-ghost btn-sm" data-qr="' + app.esc(inv.invoice_ref) + '">QR</button>' : '') +
                (canEdit ? '<button type="button" class="btn btn-ghost btn-sm" data-edit="' + app.esc(inv.invoice_ref) + '">Edit</button>' : '') +
                (!inv.sent_at ? '<button type="button" class="btn btn-sm" data-sent="' + app.esc(inv.invoice_ref) + '">Mark Sent</button>' : '') +
                '</div></div>';
        }).join('');

        invListEl.innerHTML =
            '<div class="card table-wrap desktop-only"><table class="data-table">' +
            '<thead><tr><th>Invoice</th><th>Status</th><th class="num">Due</th><th class="num">Balance</th><th>Actions</th></tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody></table></div>' +
            '<div class="mobile-list">' + mobHtml + '</div>';

        invListEl.addEventListener('click', async function (e) {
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

