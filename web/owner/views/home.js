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

    var d = res.data;
    app.setLastUpdated(d.as_of);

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
      driveHtml;

    root.querySelectorAll('[data-jump]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        app.state.duesFilter = btn.getAttribute('data-jump') || 'all';
        app.navigate('#dues');
      });
    });
  }

  global.OwnerHomeView = { render: render };
})(window);

