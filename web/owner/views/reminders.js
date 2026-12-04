/**
 * File: web/owner/views/reminders.js
 * Purpose: Owner WhatsApp click-to-chat reminders queue (O-10, D-27, D-28)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Server builds reminder text + appends S-2 sentence; logging happens when owner taps Send.
 */

(function (global) {
  'use strict';

  var showMode = 'due';

  async function openReminderModal(item, reload) {
    var app = global.OwnerApp;
    var fmt = global.CarWashFormat;
    app.openModal('<p>Building reminder...</p>');

    var res = await app.api('owner.buildReminder', {
      customerId: item.customer_id,
      invoiceRef: item.latest_invoice_ref || '',
      origin: window.location.origin,
      slug: global.CarWashConfig ? global.CarWashConfig.getOwnerSlug() : ''
    });
    if (!res.ok) {
      app.openModal(
        '<p style="color:var(--bad-ink);">' + app.esc(app.plainError(res.error)) + '</p>' +
        '<button type="button" class="btn btn-ghost" id="btn-close-rem">Close</button>'
      );
      app.el('btn-close-rem').onclick = app.closeModal;
      return;
    }

    var d = res.data;
    var waUrl = d.whatsapp_url || fmt.buildWhatsappUrl(d.phone, d.country_code || '91', d.message);

    app.openModal(
      '<h3 style="margin:0 0 8px;">Send WhatsApp Reminder</h3>' +
      '<p style="margin:0 0 10px;color:var(--muted);font-size:13px;">To: <strong>' + app.esc(item.name) + '</strong> (' + app.esc(d.phone) + ')</p>' +
      '<textarea readonly rows="6" style="background:#f8fafc;">' + app.esc(d.message) + '</textarea>' +
      '<p style="margin:8px 0 0;font-size:12px;color:var(--muted);">The S-2 payment verification note is automatically included by the server.</p>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">' +
      '<button type="button" class="btn btn-ghost" id="btn-cancel-rem">Cancel</button>' +
      '<button type="button" class="btn" id="btn-send-wa">Open WhatsApp &amp; Mark Reminded</button>' +
      '</div>'
    );

    app.el('btn-cancel-rem').onclick = app.closeModal;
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
    root.innerHTML = '<div class="card">Loading reminders...</div>';

    var res = await app.api('owner.getReminderQueue', {});
    if (!res.ok) {
      root.innerHTML = '<div class="card">Could not load reminders.</div>';
      app.showError(app.plainError(res.error), render);
      return;
    }

    var queue = res.data.queue || [];
    app.setLastUpdated(res.data.as_of);

    var filtered = queue.filter(function (q) {
      return showMode === 'due' ? q.due_for_reminder : true;
    });

    var rowsHtml = filtered.map(function (q) {
      var remBadge = q.reminded_at
        ? '<span class="pill pill-credit">Reminded ' + app.esc(fmt.formatIstDate(q.reminded_at)) + '</span>'
        : '<span class="pill pill-unpaid">Not reminded</span>';
      return '<tr>' +
        '<td><a href="#customer-' + app.esc(q.customer_id) + '" style="font-weight:600;color:var(--ink);text-decoration:none;">' + app.esc(q.name) + '</a><br>' +
        '<span style="font-size:12px;color:var(--muted);">' + app.esc(q.flat_or_address) + ' &middot; ' + app.esc(q.days_overdue) + 'd overdue</span></td>' +
        '<td class="num">' + app.esc(fmt.formatInr(q.total_due)) + '</td>' +
        '<td>' + remBadge + '</td>' +
        '<td><button type="button" class="btn btn-sm" data-rem-cid="' + app.esc(q.customer_id) + '">Remind</button></td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="4">No customers in this view.</td></tr>';

    root.innerHTML =
      '<div class="card">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">' +
      '<h1 class="section-title" style="margin:0;">Reminders (' + app.esc(filtered.length) + ')</h1>' +
      '<div class="chips" style="margin:0;">' +
      '<button type="button" class="chip' + (showMode === 'due' ? ' active' : '') + '" data-rmode="due">Due Now</button>' +
      '<button type="button" class="chip' + (showMode === 'all' ? ' active' : '') + '" data-rmode="all">All Unpaid</button>' +
      '</div></div>' +
      '<div style="overflow-x:auto;">' +
      '<table class="data-table"><thead><tr><th>Customer</th><th class="num">Total Due</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
      rowsHtml + '</tbody></table></div></div>';

    root.querySelectorAll('[data-rmode]').forEach(function (btn) {
      btn.onclick = function () {
        showMode = btn.getAttribute('data-rmode');
        render();
      };
    });
    root.querySelectorAll('[data-rem-cid]').forEach(function (btn) {
      btn.onclick = function () {
        var cid = btn.getAttribute('data-rem-cid');
        var item = queue.find(function (x) { return x.customer_id === cid; });
        if (item) openReminderModal(item, render);
      };
    });
  }

  global.OwnerRemindersView = { render: render };
})(window);

