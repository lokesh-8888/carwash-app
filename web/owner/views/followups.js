/**
 * File: web/owner/views/followups.js
 * Purpose: Owner Follow-ups list (O-11, D-4)
 * Owning phase: Phase 4b (v0.0.5)
 */

(function (global) {
    'use strict';

    async function render() {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var root = app.el('app-root');
        app.setRefreshFn(render);
        root.innerHTML = app.skeletonHtml(4);

        var rt = app.routeToken();
        var res = await app.api('owner.listFollowups', {});
        if (!app.isCurrentRoute(rt)) return;
        if (!res.ok) {
            root.innerHTML = '<div class="card">Could not load follow-ups.</div>';
            app.showError(app.plainError(res.error), render);
            return;
        }

        var list = res.data.followups || [];
        var today = res.data.today || fmt.istDayToday();

        var overdue = list.filter(function (f) { return f.next_followup_date < today; });
        var dueToday = list.filter(function (f) { return f.next_followup_date === today; });
        var upcoming = list.filter(function (f) { return f.next_followup_date > today; });

    function renderGroup(title, items, pillCls) {
      if (!items.length) return '';
      return '<div class="card">' +
        '<h2 class="m-0 mb-10 fs-16">' + app.esc(title) + ' (' + app.esc(items.length) + ')</h2>' +
        items.map(function (f) {
          return '<div class="followup-row">' +
            '<div><a href="#customer-' + app.esc(f.customer_id) + '" class="link-ink">' +
            app.esc(f.customer_name || f.customer_id) + '</a> ' +
            '<span class="pill ' + pillCls + '">' + app.esc(f.next_followup_date) + '</span>' +
            '<div class="fs-14 mt-4">' + app.esc(f.note) + '</div></div>' +
            '<button type="button" class="btn btn-sm btn-ghost" data-done-cid="' + app.esc(f.customer_id) + '">Mark Done</button>' +
            '</div>';
        }).join('') +
        '</div>';
    }

    root.innerHTML =
      '<div class="card"><h1 class="section-title m-0">Follow-ups (' + app.esc(list.length) + ')</h1>' +
      '<p class="m-0 mt-6 meta-sm">Add or update follow-up notes from any Customer page.</p></div>' +
      (list.length ? '' : '<div class="card">No active follow-ups scheduled.</div>') +
      renderGroup('Overdue', overdue, 'pill-unpaid') +
      renderGroup('Due Today', dueToday, 'pill-partial') +
      renderGroup('Upcoming', upcoming, 'pill-credit');

        root.querySelectorAll('[data-done-cid]').forEach(function (btn) {
            btn.onclick = async function () {
                btn.disabled = true;
                btn.textContent = 'Saving...';
                var r = await app.api('owner.completeFollowup', { customerId: btn.getAttribute('data-done-cid') });
                if (!r.ok) {
                    btn.disabled = false;
                    btn.textContent = 'Mark Done';
                    app.showError(app.plainError(r.error));
                    return;
                }
                render();
            };
        });
    }

    global.OwnerFollowupsView = { render: render };
})(window);

