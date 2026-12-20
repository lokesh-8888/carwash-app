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
        root.innerHTML = app.skeletonHtml(5);

        var rt = app.routeToken();
        var bootRes = await app.api('owner.bootstrap', {});
        if (!app.isCurrentRoute(rt)) return;
        if (!bootRes.ok) {
            root.innerHTML = '<div class="card">Could not load home summary.</div>';
            app.showError(app.plainError(bootRes.error), render);
            return;
        }
        if (bootRes.data && bootRes.data.settings && typeof app.applySettings === 'function') {
            app.applySettings(bootRes.data.settings);
        }
        if (typeof app.prefetchTabs === 'function') {
            app.prefetchTabs();
        }
        var folData = (bootRes.data && bootRes.data.followups) ? bootRes.data.followups : {};
        var followups = folData.followups || [];
        var today = folData.today || fmt.istDayToday();
        var dueFollowups = followups.filter(function (f) {
            return f.next_followup_date && f.next_followup_date <= today;
        });

        var folHtml = '';
        if (dueFollowups.length) {
            folHtml =
                '<div class="card">' +
                '<div class="flex-between mb-8">' +
                '<strong>Today\'s Follow-ups (' + app.esc(dueFollowups.length) + ')</strong>' +
                '<a href="#followups" class="link-accent-sm">All follow-ups &rarr;</a>' +
                '</div>' +
                dueFollowups.slice(0, 8).map(function (f) {
                    var badge = f.overdue
                        ? '<span class="pill pill-unpaid">Overdue (' + app.esc(f.next_followup_date) + ')</span>'
                        : '<span class="pill pill-partial">Today</span>';
                    return '<div class="list-row">' +
                        '<div><a href="#customer-' + app.esc(f.customer_id) + '" class="link-ink">' +
                        app.esc(f.customer_name || f.customer_id) + '</a> ' + badge +
                        '<div class="meta-sm mt-4">' + app.esc(f.note) + '</div></div>' +
                        '<button type="button" class="btn btn-sm btn-ghost" data-fol-done="' + app.esc(f.customer_id) + '">Done</button>' +
                        '</div>';
                }).join('') +
                '</div>';
        } else {
            folHtml =
                '<div class="card flex-between">' +
                '<span><strong>Follow-ups:</strong> No follow-ups due today.</span>' +
                '<a href="#followups" class="link-accent-sm">View all &rarr;</a>' +
                '</div>';
        }

        var d = bootRes.data.home;
        app.setLastUpdated(d.as_of);

        var ops = d.ops || {};
        var warnIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" class="flex-shrink-0"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
        var opsBanners = '';
        if (ops.backup_stale) {
            opsBanners += '<div class="alert alert-warn alert-start">' + warnIcon +
                '<div><strong>Backup warning:</strong> No verified backup in the last 10 days (last backup: ' +
                app.esc(ops.last_backup_at ? fmt.formatIstDateTime(ops.last_backup_at) : 'Never') +
                '). Tell Data Strive Labs.</div></div>';
        }
        if (ops.cleanup_stale) {
            opsBanners += '<div class="alert alert-warn alert-start">' + warnIcon +
                '<div><strong>Photo cleanup warning:</strong> Cleanup has not run in the last 3 days (last run: ' +
                app.esc(ops.last_cleanup_at ? fmt.formatIstDateTime(ops.last_cleanup_at) : 'Never') +
                '). Tell Data Strive Labs.</div></div>';
        }
        if (ops.first_billing_month_missing) {
            opsBanners += '<div class="alert alert-warn">' +
                '<div class="flex-center">' + warnIcon +
                '<span><strong>First billing month not set:</strong> Set it in Settings before running monthly bills.</span></div>' +
                '<a href="#settings" class="btn btn-sm btn-ghost">Settings</a></div>';
        }

        var opsCardHtml =
            '<div class="card meta-sm flex-between">' +
            '<span><strong>Last backup:</strong> ' + app.esc(ops.last_backup_at ? fmt.formatIstDateTime(ops.last_backup_at) : 'Never') + '</span>' +
            '<span><strong>Last cleanup:</strong> ' + app.esc(ops.last_cleanup_at ? fmt.formatIstDateTime(ops.last_cleanup_at) : 'Never') + '</span>' +
            '<span><strong>First billing month:</strong> ' + app.esc(ops.first_billing_month || 'Not set') + '</span>' +
            '</div>';

        var drive = d.drive || {};
        var driveHtml = '';
        if (drive.available) {
            var warnBanner = drive.warn
                ? '<div class="alert alert-warn mt-8">Drive storage is at ' + app.esc(drive.percent) + '% (80%+ warning).</div>'
                : '';
            driveHtml =
                '<div class="card">' +
                '<div class="flex-between font-semibold">' +
                '<span>Google Drive Storage</span><span class="num">' + app.esc(drive.percent) + '% used</span></div>' +
                '<div class="drive-bar-track">' +
                '<div id="drive-bar-fill" class="' + (drive.warn ? 'drive-bar-fill-warn' : 'drive-bar-fill') + '"></div></div>' +
                warnBanner + '</div>';
        } else {
            driveHtml = '<div class="card"><strong>Google Drive Storage:</strong> <span class="text-muted">not available</span></div>';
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

    var driveFill = app.el('drive-bar-fill');
    if (driveFill && drive && drive.available) {
      driveFill.style.width = Math.min(100, Number(drive.percent || 0)) + '%';
    }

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

