/**
 * File: web/owner/views/export.js
 * Purpose: Owner month CSV export screen (O-13, D-29)
 * Owning phase: Phase 4b (v0.0.5)
 */

(function (global) {
    'use strict';

    function downloadCsv(filename, csvText) {
        var blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    function render() {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var root = app.el('app-root');
        app.setRefreshFn(render);

        var curMonth = fmt.istDayToday().slice(0, 7);

    root.innerHTML =
      '<div class="card">' +
      '<h1 class="section-title m-0 mb-8">Export Month CSVs</h1>' +
      '<p class="m-0 mb-14 meta-md">Downloads two Excel-ready CSV files (Invoices and Payments) with UTF-8 BOM for Telugu names and formula-injection protection.</p>' +
      '<form id="form-export" class="flex-end">' +
      '<label class="fs-13">Month *<input name="month" type="month" required max="' + app.esc(curMonth) + '" value="' + app.esc(curMonth) + '"></label>' +
      '<button type="submit" class="btn" id="btn-export-csv">Download CSVs</button>' +
      '</form>' +
      '<div id="exp-status" class="mt-10 fs-13"></div>' +
      '</div>';

        app.el('form-export').onsubmit = async function (e) {
            e.preventDefault();
            var month = e.target.month.value;
            var btn = app.el('btn-export-csv');
            var st = app.el('exp-status');
            st.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Exporting...';

            var res = await app.api('owner.exportMonth', { month: month });
            btn.disabled = false;
            btn.textContent = 'Download CSVs';
            if (!res.ok) {
                st.style.color = 'var(--bad-ink)';
                st.textContent = app.plainError(res.error);
                return;
            }

            var base = res.data.filenameBase || ('carwash-' + month);
            downloadCsv(base + '-invoices.csv', res.data.invoicesCsv || '');
            setTimeout(function () {
                downloadCsv(base + '-payments.csv', res.data.paymentsCsv || '');
            }, 250);
            st.style.color = 'var(--ok-ink)';
            st.textContent = 'Downloaded ' + base + '-invoices.csv and ' + base + '-payments.csv.';
        };
    }

    global.OwnerExportView = { render: render };
})(window);

