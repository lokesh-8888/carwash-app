/**
 * File: web/owner/views/import.js
 * Purpose: Owner CSV customer+vehicle bulk import (D-43) and WhatsApp welcome links queue (D-44)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: RFC 4180 client CSV parsing; zero network for template; dry-run preview before commit; escape all API strings.
 */

(function (global) {
  'use strict';

  var EXPECTED_HEADERS = [
    'customer_ref', 'name', 'phone', 'flat_or_address', 'plan_code',
    'custom_price', 'start_date', 'end_date', 'notes',
    'vehicle_type', 'number_plate', 'model', 'colour'
  ];
  var MAX_FILE_BYTES = 300 * 1024;
  var welcomeTab = 'to_send';

  function parseCsvRfc4180(text) {
    var src = String(text || '');
    if (src.charCodeAt(0) === 0xFEFF) src = src.slice(1);
    var rows = [];
    var row = [];
    var cell = '';
    var inQuotes = false;
    var lineNum = 1;
    var rowStartLine = 1;

    for (var i = 0; i < src.length; i++) {
      var ch = src.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < src.length && src.charAt(i + 1) === '"') {
            cell += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          if (ch === '\n') lineNum++;
          cell += ch;
        }
      } else if (ch === '"' && cell.length === 0) {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r') {
        if (i + 1 < src.length && src.charAt(i + 1) === '\n') i++;
        lineNum++;
        row.push(cell);
        rows.push({ rowNum: rowStartLine, cols: row });
        row = [];
        cell = '';
        rowStartLine = lineNum;
      } else if (ch === '\n') {
        lineNum++;
        row.push(cell);
        rows.push({ rowNum: rowStartLine, cols: row });
        row = [];
        cell = '';
        rowStartLine = lineNum;
      } else {
        cell += ch;
      }
    }
    if (inQuotes) {
      throw new Error('Malformed CSV: unclosed quote near line ' + rowStartLine + '.');
    }
    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push({ rowNum: rowStartLine, cols: row });
    }
    return rows.filter(function (r) {
      return r.cols.some(function (c) { return String(c || '').trim() !== ''; });
    });
  }

  function downloadTemplateCsv() {
    var lines = [
      EXPECTED_HEADERS.join(','),
      'C01,Ravi Kumar,9876543210,A-101 Sunrise Apts,CAR,,01/12/2026,,Morning wash,car,TS09EA4521,Swift,White'
    ];
    var blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'car-wash-import-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function tabBarHtml(activeMode) {
    return '<div class="chips mb-14">' +
      '<a href="#import" class="chip chip-link' + (activeMode === 'import' ? ' active' : '') + '">Import Customers</a>' +
      '<a href="#welcome" class="chip chip-link' + (activeMode === 'welcome' ? ' active' : '') + '">Welcome Links</a>' +
      '</div>';
  }

  function renderImportTab(root) {
    var app = global.OwnerApp;
    var fmt = global.CarWashFormat;
    var dryState = null;
    var parsedRows = null;

    root.innerHTML =
      tabBarHtml('import') +
      '<div class="card">' +
      '<div class="flex-between mb-10">' +
      '<h1 class="section-title m-0">Import Customers (CSV)</h1>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="btn-dl-template">Download Template</button>' +
      '</div>' +
      '<p class="m-0 mb-12 meta-md">One row per vehicle (max 700 rows, 300 KB). Import only creates new customers and never modifies existing ones.</p>' +
      '<div class="flex-end">' +
      '<label class="field-label field-flex-1-lg">Billing starts from (for blank start_date)<input class="input" type="date" id="imp-default-start" value="' + app.esc(fmt.istDayToday()) + '"></label>' +
      '<label class="field-label field-flex-2-lg">CSV File<input class="input" type="file" id="imp-file" accept=".csv,text/csv"></label>' +
      '<button type="button" class="btn" id="btn-imp-preview">Preview CSV</button>' +
      '</div>' +
      '<div id="imp-msg" class="mt-10"></div>' +
      '</div>' +
      '<div id="imp-preview-area"></div>';

    app.el('btn-dl-template').onclick = downloadTemplateCsv;

    async function runPreview() {
      var fileInput = app.el('imp-file');
      var msgEl = app.el('imp-msg');
      var prevEl = app.el('imp-preview-area');
      msgEl.innerHTML = '';
      prevEl.innerHTML = '';
      dryState = null;

      var file = fileInput.files && fileInput.files[0];
      if (!file) {
        msgEl.innerHTML = '<div class="alert alert-warn">Please select a CSV file first.</div>';
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        msgEl.innerHTML = '<div class="alert alert-danger">File exceeds 300 KB limit.</div>';
        return;
      }

      var text;
      btn.disabled = true;
      try {
        text = await file.text();
      } catch (readErr) {
        btn.disabled = false;
        if (app.el('imp-msg')) {
          app.el('imp-msg').innerHTML = '<div class="alert alert-danger">Could not read the selected file.</div>';
        }
        return;
      }
      btn.disabled = false;
      var matrix;
      try {
        matrix = parseCsvRfc4180(text);
      } catch (parseErr) {
        msgEl.innerHTML = '<div class="alert alert-danger">' + app.esc(parseErr.message || String(parseErr)) + '</div>';
        return;
      }
      if (matrix.length < 2) {
        msgEl.innerHTML = '<div class="alert alert-danger">CSV must have a header row and at least one data row.</div>';
        return;
      }

      var headers = matrix[0].cols.map(function (h) { return String(h || '').trim(); });
      if (headers.length !== EXPECTED_HEADERS.length || EXPECTED_HEADERS.some(function (h, idx) { return headers[idx] !== h; })) {
        msgEl.innerHTML = '<div class="alert alert-danger">Invalid CSV columns. Expected: ' + app.esc(EXPECTED_HEADERS.join(', ')) + '</div>';
        return;
      }

      parsedRows = matrix.slice(1).map(function (entry) {
        var obj = { _rowNumber: entry.rowNum };
        for (var c = 0; c < EXPECTED_HEADERS.length; c++) {
          obj[EXPECTED_HEADERS[c]] = entry.cols[c] !== undefined ? String(entry.cols[c]).trim() : '';
        }
        return obj;
      });

      var btn = app.el('btn-imp-preview');
      btn.disabled = true;
      btn.textContent = 'Checking...';
      var defaultStart = app.el('imp-default-start').value.trim();

      var res = await app.api('owner.importDryRun', { rows: parsedRows, defaultStartDate: defaultStart });
      btn.disabled = false;
      btn.textContent = 'Preview CSV';

      if (!res.ok) {
        msgEl.innerHTML = '<div class="alert alert-danger">' + app.esc(app.plainError(res.error)) + '</div>';
        return;
      }

      dryState = res.data;
      renderPreviewResult(prevEl, dryState, parsedRows, defaultStart);
    }

    function renderPreviewResult(prevEl, data, rows, defaultStart) {
      var errs = data.errors || [];
      var warns = data.warnings || [];
      var preview = data.preview || [];

      var summaryHtml =
        '<div class="card">' +
        '<div class="flex-row mb-10">' +
        '<span class="pill pill-credit">Customers: ' + app.esc(data.counts.customers) + '</span>' +
        '<span class="pill pill-credit">Vehicles: ' + app.esc(data.counts.vehicles) + '</span>' +
        '<span class="pill ' + (errs.length ? 'pill-unpaid' : 'pill-paid') + '">Errors: ' + app.esc(errs.length) + '</span>' +
        '<span class="pill ' + (warns.length ? 'pill-partial' : 'pill-paid') + '">Warnings: ' + app.esc(warns.length) + '</span>' +
        '</div>';

      if (errs.length > 0) {
        summaryHtml += '<div class="alert alert-danger alert-col">' +
          '<strong>Fix these errors before importing:</strong><ul class="alert-list">' +
          errs.map(function (e) {
            return '<li>Row ' + app.esc(e.row) + ' (' + app.esc(e.field) + '): ' + app.esc(e.message) + '</li>';
          }).join('') + '</ul></div>';
      }

      if (warns.length > 0) {
        summaryHtml += '<div class="alert alert-warn alert-col">' +
          '<strong>Warnings (allowed):</strong><ul class="alert-list">' +
          warns.map(function (w) {
            return '<li>Row ' + app.esc(w.row) + ' (' + app.esc(w.field) + '): ' + app.esc(w.message) + '</li>';
          }).join('') + '</ul></div>';
      }

      if (preview.length > 0) {
        summaryHtml += '<div class="table-wrap desktop-only"><table class="data-table">' +
          '<thead><tr><th>Row</th><th>Customer</th><th>Vehicles</th><th>Plan &amp; Price</th><th>Billing Starts</th></tr></thead><tbody>' +
          preview.map(function (p) {
            return '<tr><td>' + app.esc(p.row) + '</td>' +
              '<td><strong>' + app.esc(p.customer) + '</strong>' + (p.phone ? '<br><span class="meta-xs">' + app.esc(p.phone) + '</span>' : '') + '</td>' +
              '<td>' + app.esc((p.vehicles || []).join(', ')) + '</td>' +
              '<td>' + app.esc(p.plan) + '<br><span class="meta-xs">' + app.esc(p.price_note) + '</span></td>' +
              '<td>' + app.esc(p.start_label) + '</td></tr>';
          }).join('') +
          '</tbody></table></div>' +
          '<div class="mobile-list">' +
          preview.map(function (p) {
            return '<div class="card mb-8">' +
              '<div class="flex-between"><strong>#' + app.esc(p.row) + ' ' + app.esc(p.customer) + '</strong>' +
              '<span class="meta-xs">' + app.esc(p.start_label) + '</span></div>' +
              (p.phone ? '<div class="meta-xs mt-4">' + app.esc(p.phone) + '</div>' : '') +
              '<div class="meta-sm mt-4">' + app.esc((p.vehicles || []).join(', ')) + '</div>' +
              '<div class="meta-xs mt-4">' + app.esc(p.plan) + ' &middot; ' + app.esc(p.price_note) + '</div>' +
              '</div>';
          }).join('') + '</div>';
      }

      if (errs.length === 0 && preview.length > 0) {
        summaryHtml +=
          '<div class="confirm-row">' +
          '<label class="confirm-label">' +
          '<input type="checkbox" id="chk-imp-confirm" class="confirm-check"> I checked the preview</label>' +
          '<button type="button" class="btn" id="btn-imp-commit" disabled>Commit Import (' + app.esc(data.counts.customers) + ' customers)</button>' +
          '</div>';
      }

      summaryHtml += '</div>';
      prevEl.innerHTML = summaryHtml;

      var chk = app.el('chk-imp-confirm');
      var commitBtn = app.el('btn-imp-commit');
      if (chk && commitBtn) {
        chk.onchange = function () { commitBtn.disabled = !chk.checked; };
        commitBtn.onclick = async function () {
          commitBtn.disabled = true;
          commitBtn.textContent = 'Importing...';
          var cRes = await app.api('owner.importCommit', {
            rows: rows,
            defaultStartDate: defaultStart,
            importKey: data.importKey
          });
          if (!cRes.ok) {
            commitBtn.disabled = false;
            commitBtn.textContent = 'Commit Import';
            var curMsg = app.el('imp-msg');
            if (curMsg) {
              curMsg.innerHTML = '<div class="alert alert-danger">' + app.esc(app.plainError(cRes.error)) + '</div>';
            }
            return;
          }
          if (cRes.data.duplicate) {
            prevEl.innerHTML = '<div class="card"><div class="alert alert-warn m-0">Already imported: this exact CSV was already committed earlier. No duplicate rows were added.</div></div>';
            return;
          }
          prevEl.innerHTML =
            '<div class="card">' +
            '<div class="alert alert-info m-0 mb-12">Imported ' + app.esc(cRes.data.counts.customers) + ' customers and ' + app.esc(cRes.data.counts.vehicles) + ' vehicles.</div>' +
            '<a href="#welcome" class="btn">Go to Welcome Links &rarr;</a>' +
            '</div>';
        };
      }
    }

    app.el('btn-imp-preview').onclick = runPreview;
  }

  async function openWelcomeModal(queue, idx, reload, sentAny) {
    var app = global.OwnerApp;
    var fmt = global.CarWashFormat;
    var item = queue[idx];
    if (!item) {
      app.closeModal();
      if (sentAny) reload();
      return;
    }

    app.openModal('<p>Building welcome message...</p>');
    var mt = app.modalToken();
    var res = await app.api('owner.buildWelcome', {
      customerId: item.customer_id,
      origin: window.location.origin,
      slug: global.CarWashConfig ? global.CarWashConfig.getOwnerSlug() : ''
    });
    if (!app.isCurrentModal(mt)) return;
    if (!res.ok) {
      app.openModal('<p class="text-bad">' + app.esc(app.plainError(res.error)) + '</p><button type="button" class="btn btn-ghost" id="btn-w-close">Close</button>');
      app.el('btn-w-close').onclick = function () {
        app.closeModal();
        if (sentAny) reload();
      };
      return;
    }

    var d = res.data;
    var waUrl = fmt.buildWhatsappUrl(d.phone, d.default_country_code || '91', d.message);
    var hasNext = idx + 1 < queue.length;

    app.openModal(
      '<h3 class="m-0 mb-6">Send Welcome Link</h3>' +
      '<p class="m-0 mb-10 meta-sm">To: <strong>' + app.esc(d.name) + '</strong> (' + app.esc(d.phone) + ')</p>' +
      '<textarea readonly rows="6" class="bg-subtle">' + app.esc(d.message) + '</textarea>' +
      '<p class="m-0 mt-8 meta-xs">Marked as sent when you tap Send; check WhatsApp to confirm.</p>' +
      '<div class="modal-actions-14">' +
      '<button type="button" class="btn btn-ghost" id="btn-w-cancel">Close</button>' +
      (hasNext ? '<button type="button" class="btn btn-ghost" id="btn-w-next">Next &rarr;</button>' : '') +
      '<button type="button" class="btn" id="btn-w-send">Send on WhatsApp</button>' +
      '</div>'
    );

    app.el('btn-w-cancel').onclick = function () {
      app.closeModal();
      if (sentAny) reload();
    };
    if (app.el('btn-w-next')) {
      app.el('btn-w-next').onclick = function () { openWelcomeModal(queue, idx + 1, reload, sentAny); };
    }
    app.el('btn-w-send').onclick = async function () {
      var btn = app.el('btn-w-send');
      btn.disabled = true;
      btn.textContent = 'Logging...';
      if (waUrl) window.open(waUrl, '_blank', 'noopener');
      var lr = await app.api('owner.logWelcome', { customerId: item.customer_id });
      if (!lr.ok) {
        btn.disabled = false;
        btn.textContent = 'Send on WhatsApp';
        app.showError(app.plainError(lr.error));
        return;
      }
      if (hasNext) {
        openWelcomeModal(queue, idx + 1, reload, true);
      } else {
        app.closeModal();
        reload();
      }
    };
  }

  async function renderWelcomeTab(root) {
    var app = global.OwnerApp;
    var fmt = global.CarWashFormat;
    root.innerHTML = tabBarHtml('welcome') + app.skeletonHtml(4);

    var rt = app.routeToken();
    var res = await app.api('owner.getWelcomeQueue', {});
    if (!app.isCurrentRoute(rt)) return;
    if (!res.ok) {
      root.innerHTML = tabBarHtml('welcome') + '<div class="card">Could not load welcome queue.</div>';
      app.showError(app.plainError(res.error), function () { renderWelcomeTab(root); });
      return;
    }

    var d = res.data;
    app.setLastUpdated(d.as_of);
    var toSend = d.to_send || [];
    var sent = d.sent || [];
    var noPhone = d.no_phone || [];
    var activeList = welcomeTab === 'sent' ? sent : (welcomeTab === 'no_phone' ? noPhone : toSend);

    var rowsHtml = activeList.map(function (item, idx) {
      var actionCell = '';
      if (welcomeTab === 'to_send') {
        actionCell = '<button type="button" class="btn btn-sm" data-wel-idx="' + idx + '">Send</button>';
      } else if (welcomeTab === 'sent') {
        actionCell = '<span class="pill pill-paid">Sent ' + app.esc(fmt.formatIstDate(item.welcomed_at)) + '</span>';
      } else {
        actionCell = '<a href="#customer-' + app.esc(item.customer_id) + '" class="btn btn-ghost btn-sm">Add phone</a>';
      }
      return '<tr>' +
        '<td><a href="#customer-' + app.esc(item.customer_id) + '" class="link-ink">' + app.esc(item.name) + '</a>' +
        '<br><span class="meta-xs">' + app.esc(item.flat_or_address || item.customer_id) + (item.phone ? ' &middot; ' + app.esc(item.phone) : '') + '</span></td>' +
        '<td class="text-right">' + actionCell + '</td></tr>';
    }).join('') || '<tr><td colspan="2">No customers in this tab.</td></tr>';

    root.innerHTML =
      tabBarHtml('welcome') +
      '<div class="card">' +
      '<h1 class="section-title m-0 mb-10">Welcome Links</h1>' +
      '<p class="m-0 mb-10 meta-sm">Marked as sent when you tap Send; check WhatsApp to confirm.</p>' +
      '<div class="chips">' +
      '<button type="button" class="chip' + (welcomeTab === 'to_send' ? ' active' : '') + '" data-wtab="to_send">To send (' + app.esc(toSend.length) + ')</button>' +
      '<button type="button" class="chip' + (welcomeTab === 'sent' ? ' active' : '') + '" data-wtab="sent">Sent (' + app.esc(sent.length) + ')</button>' +
      '<button type="button" class="chip' + (welcomeTab === 'no_phone' ? ' active' : '') + '" data-wtab="no_phone">No phone (' + app.esc(noPhone.length) + ')</button>' +
      '</div>' +
      '<div class="table-wrap"><table class="data-table"><tbody>' + rowsHtml + '</tbody></table></div>' +
      '</div>';

    root.querySelectorAll('[data-wtab]').forEach(function (btn) {
      btn.onclick = function () {
        welcomeTab = btn.getAttribute('data-wtab');
        renderWelcomeTab(root);
      };
    });
    root.querySelectorAll('[data-wel-idx]').forEach(function (btn) {
      btn.onclick = function () {
        var idx = parseInt(btn.getAttribute('data-wel-idx'), 10);
        openWelcomeModal(toSend, idx, function () { renderWelcomeTab(root); });
      };
    });
  }

  function render(mode) {
    var app = global.OwnerApp;
    var root = app.el('app-root');
    var target = mode === 'welcome' ? 'welcome' : 'import';
    app.setRefreshFn(function () { render(target); });
    if (target === 'welcome') {
      renderWelcomeTab(root);
    } else {
      renderImportTab(root);
    }
  }

  global.OwnerImportView = { render: render };
})(window);
