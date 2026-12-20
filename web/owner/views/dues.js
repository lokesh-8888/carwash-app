/**
 * File: web/owner/views/dues.js
 * Purpose: Dues list sorted by days overdue with filter chips & search (O-2, D-18)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Build DOM in one pass (no per-row network calls) so 300+ rows render smoothly.
 */

(function (global) {
    'use strict';

    var cachedRows = [];

    function statusPill(status) {
        var cls = 'pill';
        var label = status === 'no_invoice' ? 'No invoice' : status;
        if (status === 'paid') cls += ' pill-paid';
        else if (status === 'partial') cls += ' pill-partial';
        else if (status === 'credit') cls += ' pill-credit';
        else cls += ' pill-unpaid';
        return '<span class="' + cls + '">' + global.OwnerApp.esc(label) + '</span>';
    }

    function renderList(query) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var q = String(query || '').trim().toLowerCase();
        var filtered = cachedRows.filter(function (r) {
            if (!q) return true;
            return String(r.name).toLowerCase().indexOf(q) !== -1 ||
                String(r.customer_id).toLowerCase().indexOf(q) !== -1;
        });

        var container = app.el('dues-list-wrap');
        if (!container) return;

        if (filtered.length === 0) {
            container.innerHTML = '<div class="card">No matching customers.</div>';
            return;
        }

        var deskRows = '';
        var mobRows = '';
        for (var i = 0; i < filtered.length; i++) {
            var r = filtered[i];
            var dueText = r.customer_status === 'credit'
                ? ('Credit ' + fmt.formatPaiseInr(r.credit_amount_paise))
                : fmt.formatPaiseInr(r.total_due_paise);

      deskRows +=
        '<tr class="clickable" data-cid="' + app.esc(r.customer_id) + '">' +
        '<td><strong>' + app.esc(r.name) + '</strong><br><span class="meta-xs">' + app.esc(r.customer_id) + ' &middot; ' + app.esc(r.plan_label) + '</span></td>' +
        '<td>' + statusPill(r.customer_status) + '</td>' +
        '<td class="num">' + app.esc(dueText) + '</td>' +
        '<td class="num">' + app.esc(r.days_overdue) + ' d</td>' +
        '<td class="num">' + app.esc(r.open_invoice_count) + '</td>' +
        '</tr>';

      var overdueText = Number(r.days_overdue) > 0 ? (' &middot; ' + app.esc(r.days_overdue) + 'd overdue') : '';
      mobRows +=
        '<button type="button" class="mobile-row" data-cid="' + app.esc(r.customer_id) + '">' +
        '<div><strong>' + app.esc(r.name) + '</strong><div class="meta-xs">' + app.esc(r.customer_id) + (r.plan_label ? ' &middot; ' + app.esc(r.plan_label) : '') + overdueText + '</div></div>' +
        '<div class="text-right"><div class="num font-bold">' + app.esc(dueText) + '</div>' + statusPill(r.customer_status) + '</div>' +
        '</button>';
    }

    container.innerHTML =
      '<div class="card desktop-only"><table class="data-table">' +
      '<thead><tr><th>Customer</th><th>Status</th><th class="num">Due / Credit</th><th class="num">Overdue</th><th class="num">Open Inv</th></tr></thead>' +
      '<tbody>' + deskRows + '</tbody></table></div>' +
      '<div class="mobile-list">' + mobRows + '</div>';
  }

    async function render() {
        var app = global.OwnerApp;
        var root = app.el('app-root');
        app.setRefreshFn(render);
        var filter = app.state.duesFilter || 'all';

        root.innerHTML =
            '<div class="card">' +
            '<div class="chips" id="dues-chips">' +
            ['unpaid', 'partial', 'paid', 'all'].map(function (f) {
                var label = f.charAt(0).toUpperCase() + f.slice(1);
                return '<button type="button" class="chip' + (filter === f ? ' active' : '') + '" data-filter="' + f + '">' + label + '</button>';
            }).join('') +
            '</div>' +
            '<label for="dues-search">Search by name or customer ID</label>' +
            '<input id="dues-search" type="search" placeholder="e.g. Ravi or CW001">' +
            '</div>' +
            '<div id="dues-list-wrap">' + app.skeletonHtml(5) + '</div>';

        app.el('dues-chips').addEventListener('click', function (e) {
            var btn = e.target.closest('[data-filter]');
            if (!btn) return;
            app.state.duesFilter = btn.getAttribute('data-filter');
            render();
        });

        var searchTimer = null;
        app.el('dues-search').addEventListener('input', function (e) {
            var val = e.target.value;
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () { renderList(val); }, 120);
        });

        app.el('dues-list-wrap').addEventListener('click', function (e) {
            var row = e.target.closest('[data-cid]');
            if (!row) return;
            app.navigate('#customer-' + row.getAttribute('data-cid'));
        });

        var res = await app.api('owner.listDues', { filter: filter });
        var listWrap = app.el('dues-list-wrap');
        var searchEl = app.el('dues-search');
        if (!listWrap || !searchEl) return;
        if (!res.ok) {
            listWrap.innerHTML = '<div class="card">Could not load dues list.</div>';
            app.showError(app.plainError(res.error), render);
            return;
        }

        cachedRows = res.data.rows || [];
        app.setLastUpdated(res.data.as_of);
        renderList(searchEl.value);
    }

    global.OwnerDuesView = { render: render };
})(window);

