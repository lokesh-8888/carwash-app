/**
 * File: web/owner/views/reminders.js
 * Purpose: Owner WhatsApp click-to-chat reminders queue (O-10, D-27, D-28)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Server builds reminder text + appends S-2 sentence; logging happens when owner taps Send.
 */

(function (global) {
    'use strict';

    var showMode = 'due';

    var MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function formatShortDayMonth(ts, fmt) {
        var ymd = fmt.formatIstDate(ts);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
        var day = parseInt(ymd.slice(8, 10), 10);
        var mon = MONTHS_SHORT[parseInt(ymd.slice(5, 7), 10) - 1] || '';
        return day + ' ' + mon;
    }

    async function openReminderModal(item, queueList, idx, reload) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        app.openModal('<p>Building reminder...</p>');

    var res = await app.api('owner.buildReminder', {
      customerId: item.customer_id,
      invoiceRef: item.oldest_invoice_ref || item.latest_invoice_ref || '',
      origin: window.location.origin,
      slug: global.CarWashConfig ? global.CarWashConfig.getOwnerSlug() : ''
    });
    if (!res.ok) {
      app.openModal(
        '<p class="text-bad">' + app.esc(app.plainError(res.error)) + '</p>' +
        '<button type="button" class="btn btn-ghost" id="btn-close-rem">Close</button>'
      );
      app.el('btn-close-rem').onclick = app.closeModal;
      return;
    }

        var d = res.data;
        var waUrl = d.whatsapp_url || fmt.buildWhatsappUrl(d.phone, d.country_code || '91', d.message);
        var nextItem = (queueList && idx + 1 < queueList.length) ? queueList[idx + 1] : null;

    app.openModal(
      '<h3 class="m-0 mb-8">Send WhatsApp Reminder</h3>' +
      '<p class="m-0 mb-10 meta-sm">To: <strong>' + app.esc(item.name) + '</strong> (' + app.esc(d.phone) + ')</p>' +
      '<textarea readonly rows="6" class="bg-subtle">' + app.esc(d.message) + '</textarea>' +
      '<p class="m-0 mt-8 meta-xs">The S-2 payment verification note is automatically included by the server.</p>' +
      '<div class="modal-actions-14">' +
      '<button type="button" class="btn btn-ghost" id="btn-cancel-rem">Cancel</button>' +
      (nextItem ? '<button type="button" class="btn btn-ghost" id="btn-rem-next">Next</button>' : '') +
      '<button type="button" class="btn" id="btn-send-wa">Open WhatsApp &amp; Mark Reminded</button>' +
      '</div>'
    );

        app.el('btn-cancel-rem').onclick = app.closeModal;
        if (nextItem && app.el('btn-rem-next')) {
            app.el('btn-rem-next').onclick = function () {
                openReminderModal(nextItem, queueList, idx + 1, reload);
            };
        }
        app.el('btn-send-wa').onclick = async function () {
            var btn = app.el('btn-send-wa');
            btn.disabled = true;
            btn.textContent = 'Logging...';
            if (waUrl) window.open(waUrl, '_blank', 'noopener');
            var lr = await app.api('owner.logReminder', {
                customerId: item.customer_id,
                invoiceRef: item.latest_invoice_ref || ''
            });
            if (!lr.ok) {
                btn.disabled = false;
                btn.textContent = 'Open WhatsApp & Mark Reminded';
                app.showError(app.plainError(lr.error));
                return;
            }
            app.closeModal();
            reload();
        };
    }

    async function render() {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var root = app.el('app-root');
        app.setRefreshFn(render);
        root.innerHTML = app.skeletonHtml(4);

        var res = await app.api('owner.getReminderQueue', {});
        if (!res.ok) {
            root.innerHTML = '<div class="card">Could not load reminders.</div>';
            app.showError(app.plainError(res.error), render);
            return;
        }

        var queue = res.data.queue || [];
        app.setLastUpdated(res.data.as_of);

        var filtered = queue.filter(function (q) {
            return showMode === 'due' ? Boolean(q.due || q.due_for_reminder) : true;
        });

    var rowsHtml = filtered.map(function (q) {
      var remindedAt = q.last_reminded_at || q.reminded_at;
      var remBadge = remindedAt
        ? '<span class="pill pill-credit">Reminded ' + app.esc(formatShortDayMonth(remindedAt, fmt)) + '</span>'
        : '<span class="pill pill-unpaid">Not reminded</span>';
      return '<tr>' +
        '<td><a href="#customer-' + app.esc(q.customer_id) + '" class="link-ink">' + app.esc(q.name) + '</a><br>' +
        '<span class="meta-xs">' + (q.flat_or_address ? app.esc(q.flat_or_address) + ' &middot; ' : '') + app.esc(q.days_overdue) + 'd overdue</span></td>' +
        '<td class="num">' + app.esc(fmt.formatInr(q.total_due)) + '</td>' +
        '<td>' + remBadge + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-rem-cid="' + app.esc(q.customer_id) + '">Remind</button></td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="4">No customers in this view.</td></tr>';

    var mobHtml = filtered.map(function (q) {
      var remindedAt = q.last_reminded_at || q.reminded_at;
      var remBadge = remindedAt
        ? '<span class="pill pill-credit">Reminded ' + app.esc(formatShortDayMonth(remindedAt, fmt)) + '</span>'
        : '<span class="pill pill-unpaid">Not reminded</span>';
      return '<div class="card mb-8">' +
        '<div class="flex-between"><div><a href="#customer-' + app.esc(q.customer_id) + '" class="link-ink">' + app.esc(q.name) + '</a>' +
        '<div class="meta-xs">' + (q.flat_or_address ? app.esc(q.flat_or_address) + ' &middot; ' : '') + app.esc(q.days_overdue) + 'd overdue</div></div>' +
        '<strong class="num">' + app.esc(fmt.formatInr(q.total_due)) + '</strong></div>' +
        '<div class="flex-between mt-8">' + remBadge +
        '<button type="button" class="btn btn-sm" data-rem-cid="' + app.esc(q.customer_id) + '">Remind</button>' +
        '</div></div>';
    }).join('') || '<p class="m-0 meta-sm">No customers in this view.</p>';

    root.innerHTML =
      '<div class="card">' +
      '<div class="flex-between mb-12">' +
      '<h1 class="section-title m-0">Reminders (' + app.esc(filtered.length) + ')</h1>' +
      '<div class="chips m-0">' +
      '<button type="button" class="chip' + (showMode === 'due' ? ' active' : '') + '" data-rmode="due">Due Now</button>' +
      '<button type="button" class="chip' + (showMode === 'all' ? ' active' : '') + '" data-rmode="all">All Unpaid</button>' +
      '</div></div>' +
      '<div class="table-wrap desktop-only">' +
      '<table class="data-table"><thead><tr><th>Customer</th><th class="num">Total Due</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
      rowsHtml + '</tbody></table></div>' +
      '<div class="mobile-list">' + mobHtml + '</div></div>';

        root.querySelectorAll('[data-rmode]').forEach(function (btn) {
            btn.onclick = function () {
                showMode = btn.getAttribute('data-rmode');
                render();
            };
        });
        root.querySelectorAll('[data-rem-cid]').forEach(function (btn) {
            btn.onclick = function () {
                var cid = btn.getAttribute('data-rem-cid');
                var idx = filtered.findIndex(function (x) { return x.customer_id === cid; });
                if (idx !== -1) openReminderModal(filtered[idx], filtered, idx, render);
            };
        });
    }

    global.OwnerRemindersView = { render: render };
})(window);

