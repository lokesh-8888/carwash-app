/**
 * File: web/owner/views/home.js
 * Purpose: Owner Home summary (O-1, D-17, D-20)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Numbers come directly from server; tap a card to jump to filtered Dues.
 */

(function (global) {
    'use strict';

    async function render() {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var root = app.el('app-root');
        app.setRefreshFn(render);
        root.innerHTML = '<div class="card">Loading home summary...</div>';

        var res = await app.api('owner.getHome', {});
        if (!res.ok) {
            root.innerHTML = '<div class="card">Could not load home summary.</div>';
            app.showError(app.plainError(res.error), render);
            return;
        }

        var folRes = await app.api('owner.listFollowups', {});
        var followups = (folRes.ok && folRes.data && folRes.data.followups) ? folRes.data.followups : [];
        var today = (folRes.ok && folRes.data && folRes.data.today) ? folRes.data.today : fmt.istDayToday();
        var dueFollowups = followups.filter(function (f) {
            return f.next_followup_date && f.next_followup_date <= today;
        });

        var folHtml = '';
        if (dueFollowups.length) {
            folHtml =
                '<div class="card">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
                '<strong>Today\'s Follow-ups (' + app.esc(dueFollowups.length) + ')</strong>' +
                '<a href="#followups" style="font-size:13px;color:var(--accent);text-decoration:none;font-weight:600;">All follow-ups &rarr;</a>' +
                '</div>' +
                dueFollowups.slice(0, 8).map(function (f) {
                    var badge = f.overdue
                        ? '<span class="pill pill-unpaid">Overdue (' + app.esc(f.next_followup_date) + ')</span>'
                        : '<span class="pill pill-partial">Today</span>';
                    return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--border);flex-wrap:wrap;">' +
                        '<div><a href="#customer-' + app.esc(f.customer_id) + '" style="font-weight:600;color:var(--ink);text-decoration:none;">' +
                        app.esc(f.customer_name || f.customer_id) + '</a> ' + badge +
                        '<div style="font-size:13px;color:var(--muted);margin-top:2px;">' + app.esc(f.note) + '</div></div>' +
                        '<button type="button" class="btn btn-sm btn-ghost" data-fol-done="' + app.esc(f.customer_id) + '">Done</button>' +
                        '</div>';
                }).join('') +
                '</div>';
        } else {
            folHtml =
                '<div class="card" style="display:flex;justify-content:space-between;align-items:center;">' +
                '<span><strong>Follow-ups:</strong> No follow-ups due today.</span>' +
                '<a href="#followups" style="font-size:13px;color:var(--accent);text-decoration:none;font-weight:600;">View all &rarr;</a>' +
                '</div>';
        }

        var d = res.data;
        app.setLastUpdated(d.as_of);

        var ops = d.ops || {};
        var warnIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="flex-shrink:0;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
        var opsBanners = '';
        if (ops.backup_stale) {
            opsBanners += '<div class="alert alert-warn" style="justify-content:flex-start;">' + warnIcon +
                '<div><strong>Backup warning:</strong> No verified backup in the last 10 days (last backup: ' +
                app.esc(ops.last_backup_at ? fmt.formatIstDateTime(ops.last_backup_at) : 'Never') +
                '). Tell Data Strive Labs.</div></div>';
        }
        if (ops.cleanup_stale) {
            opsBanners += '<div class="alert alert-warn" style="justify-content:flex-start;">' + warnIcon +
                '<div><strong>Photo cleanup warning:</strong> Cleanup has not run in the last 3 days (last run: ' +
                app.esc(ops.last_cleanup_at ? fmt.formatIstDateTime(ops.last_cleanup_at) : 'Never') +
                '). Tell Data Strive Labs.</div></div>';
        }
        if (ops.first_billing_month_missing) {
            opsBanners += '<div class="alert alert-warn">' +
                '<div style="display:flex;align-items:center;gap:10px;">' + warnIcon +
                '<span><strong>First billing month not set:</strong> Set it in Settings before running monthly bills.</span></div>' +
                '<a href="#settings" class="btn btn-sm btn-ghost">Settings</a></div>';
        }

        var opsCardHtml =
            '<div class="card" style="font-size:13px;color:var(--muted);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;">' +
            '<span><strong>Last backup:</strong> ' + app.esc(ops.last_backup_at ? fmt.formatIstDateTime(ops.last_backup_at) : 'Never') + '</span>' +
            '<span><strong>Last cleanup:</strong> ' + app.esc(ops.last_cleanup_at ? fmt.formatIstDateTime(ops.last_cleanup_at) : 'Never') + '</span>' +
            '<span><strong>First billing month:</strong> ' + app.esc(ops.first_billing_month || 'Not set') + '</span>' +
            '</div>';

        var drive = d.drive || {};
        var driveHtml = '';
        if (drive.available) {
            var warnBanner = drive.warn
                ? '<div class="alert alert-warn" style="margin-top:8px;">Drive storage is at ' + app.esc(drive.percent) + '% (80%+ warning).</div>'
                : '';
            driveHtml =
                '<div class="card">' +
                '<div style="display:flex;justify-content:space-between;font-weight:600;">' +
                '<span>Google Drive Storage</span><span class="num">' + app.esc(drive.percent) + '% used</span></div>' +
                '<div style="height:8px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin-top:8px;">' +
                '<div style="height:100%;width:' + Math.min(100, Number(drive.percent || 0)) + '%;background:' + (drive.warn ? '#b45309' : '#0b57d0') + ';"></div></div>' +
                warnBanner + '</div>';
        } else {
            driveHtml = '<div class="card"><strong>Google Drive Storage:</strong> <span style="color:var(--muted);">not available</span></div>';
        }

    root.innerHTML =
      opsBanners +
      '<div class="kpi-grid">' +
      '<button type="button" class="kpi-card" data-jump="unpaid">' +
      '<div class="kpi-label">Total Due</div><div class="kpi-val">' + app.esc(fmt.formatPaiseInr(d.total_due_paise)) + '</div></button>' +
      '<button type="button" class="kpi-card" data-jump="paid">' +
      '<div class="kpi-label">Collected This Month</div><div class="kpi-val">' + app.esc(fmt.formatPaiseInr(d.collected_this_month_paise)) + '</div></button>' +
      '<button type="button" class="kpi-card" data-jump="unpaid">' +
      '<div class="kpi-label">Unpaid Customers</div><div class="kpi-val">' + app.esc(d.unpaid_customers) + '</div></button>' +
      '<button type="button" class="kpi-card" data-jump="partial">' +
      '<div class="kpi-label">Partial Customers</div><div class="kpi-val">' + app.esc(d.partial_customers) + '</div></button>' +
      '<button type="button" class="kpi-card" data-jump="all">' +
      '<div class="kpi-label">Washes Today</div><div class="kpi-val">' + app.esc(d.washes_today) + '</div></button>' +
      '</div>' +
      folHtml +
      driveHtml +
      opsCardHtml;

        root.querySelectorAll('[data-jump]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                app.state.duesFilter = btn.getAttribute('data-jump') || 'all';
                app.navigate('#dues');
            });
        });

        root.querySelectorAll('[data-fol-done]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
                var cid = btn.getAttribute('data-fol-done');
                btn.disabled = true;
                btn.textContent = 'Saving...';
                var r = await app.api('owner.completeFollowup', { customerId: cid });
                if (!r.ok) {
                    btn.disabled = false;
                    btn.textContent = 'Done';
                    app.showError(app.plainError(r.error));
                    return;
                }
                render();
            });
        });
    }

    global.OwnerHomeView = { render: render };
})(window);

