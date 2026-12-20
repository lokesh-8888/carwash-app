/**
 * File: web/owner/views/workers.js
 * Purpose: Owner Workers management + daily wash counts (O-12, D-24)
 * Owning phase: Phase 4b (v0.0.5)
 */

(function (global) {
    'use strict';

    function openAddWorkerModal(onDone) {
        var app = global.OwnerApp;
        app.openModal(
            '<h3 class="m-0 mb-12">Add Worker</h3>' +
            '<form id="form-add-worker">' +
            '<label class="field-label">Name *<input name="name" required placeholder="Ravi"></label>' +
            '<label class="field-label">Phone *<input name="phone" required placeholder="9876543210"></label>' +
            '<label class="field-label">4-digit PIN (blank = auto-generate)<input name="pin" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="Leave blank to auto-generate"></label>' +
            '<div id="add-wrk-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-wrk">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-save-wrk">Create Worker</button>' +
            '</div></form>'
        );

        app.el('btn-cancel-wrk').onclick = app.closeModal;
        app.el('form-add-worker').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var btn = app.el('btn-save-wrk');
            var errEl = app.el('add-wrk-err');
            errEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Creating...';

            var res = await app.api('owner.createWorker', {
                requestId: app.newId('wrk'),
                fields: {
                    name: f.name.value.trim(),
                    phone: f.phone.value.trim(),
                    pin: f.pin.value.trim()
                }
            });
            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = 'Create Worker';
                errEl.textContent = app.plainError(res.error);
                return;
            }

            if (res.data.pin) {
                app.openModal(
                    '<h3 class="m-0 mb-8">Worker Created</h3>' +
                    '<p>Share this PIN with <strong>' + app.esc(res.data.worker.name) + '</strong>. It is shown only once:</p>' +
                    '<div class="pin-display">' +
                    app.esc(res.data.pin) + '</div>' +
                    '<button type="button" class="btn w-100" id="btn-done-wrk-pin">Done</button>'
                );
                app.el('btn-done-wrk-pin').onclick = function () { app.closeModal(); onDone(); };
                return;
            }
            app.closeModal();
            onDone();
        };
    }

    function openResetPinModal(worker, onDone) {
        var app = global.OwnerApp;
        app.openModal(
            '<h3 class="m-0 mb-8">Reset PIN: ' + app.esc(worker.name) + '</h3>' +
            '<p class="m-0 mb-10 meta-sm">Resetting the PIN immediately ends any active worker session on their phone (D-24).</p>' +
            '<form id="form-reset-pin">' +
            '<label class="field-label">New 4-digit PIN (blank = auto-generate)<input name="pin" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="Leave blank to auto-generate"></label>' +
            '<div id="rpin-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-rpin">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-save-rpin">Reset PIN</button>' +
            '</div></form>'
        );

        app.el('btn-cancel-rpin').onclick = app.closeModal;
        app.el('form-reset-pin').onsubmit = async function (e) {
            e.preventDefault();
            var btn = app.el('btn-save-rpin');
            var errEl = app.el('rpin-err');
            errEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Resetting...';

            var res = await app.api('owner.resetWorkerPin', {
                workerId: worker.worker_id,
                pin: e.target.pin.value.trim()
            });
            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = 'Reset PIN';
                errEl.textContent = app.plainError(res.error);
                return;
            }
            app.openModal(
                '<h3 class="m-0 mb-8">PIN Reset</h3>' +
                '<p>New PIN for <strong>' + app.esc(worker.name) + '</strong> (shown once):</p>' +
                '<div class="pin-display">' +
                app.esc(res.data.pin) + '</div>' +
                '<button type="button" class="btn w-100" id="btn-done-rpin">Done</button>'
            );
            app.el('btn-done-rpin').onclick = function () { app.closeModal(); onDone(); };
        };
    }

    async function render(fromParam, toParam) {
        var app = global.OwnerApp;
        var root = app.el('app-root');
        app.setRefreshFn(function () { render(fromParam, toParam); });
        root.innerHTML = app.skeletonHtml(4);

        var payload = {};
        if (fromParam && toParam) { payload.from = fromParam; payload.to = toParam; }

        var rt = app.routeToken();
        var results = await Promise.all([
            app.api('owner.listWorkers', {}),
            app.api('owner.workerWashCounts', payload)
        ]);
        if (!app.isCurrentRoute(rt)) return;
        var wRes = results[0];
        var cRes = results[1];
        if (!wRes.ok) {
            root.innerHTML = '<div class="card">Could not load workers.</div>';
            app.showError(app.plainError(wRes.error), function () { render(fromParam, toParam); });
            return;
        }

        var workers = wRes.data.workers || [];
        var counts = (cRes.ok && cRes.data) ? cRes.data : { from: '', to: '', rows: [] };
        var countByWorker = {};
        (counts.rows || []).forEach(function (r) {
            if (!countByWorker[r.worker_id]) {
                countByWorker[r.worker_id] = { total: 0, by_day: {} };
            }
            var dayTotal = Number(r.app_count || 0) + Number(r.late_count || 0);
            countByWorker[r.worker_id].total += dayTotal;
            countByWorker[r.worker_id].by_day[r.day] = (countByWorker[r.worker_id].by_day[r.day] || 0) + dayTotal;
        });

        var rowsHtml = workers.map(function (w) {
            var stat = countByWorker[w.worker_id] || { total: 0, by_day: {} };
            var daysSummary = Object.keys(stat.by_day || {}).sort().reverse().slice(0, 5).map(function (d) {
                return d.slice(5) + ': ' + stat.by_day[d];
            }).join(' \u00b7 ') || 'No washes in range';
            var pill = w.active === 'Y' ? '<span class="pill pill-paid">Active</span>' : '<span class="pill pill-unpaid">Inactive</span>';
            var toggleBtn = w.active === 'Y'
                ? '<button type="button" class="btn btn-ghost btn-sm" data-w-deact="' + app.esc(w.worker_id) + '">Deactivate</button>'
                : '<button type="button" class="btn btn-ghost btn-sm" data-w-react="' + app.esc(w.worker_id) + '">Reactivate</button>';

            return '<tr>' +
                '<td><strong>' + app.esc(w.name) + '</strong><br><span class="meta-xs">' + app.esc(w.worker_id) + ' &middot; ' + app.esc(w.phone) + '</span></td>' +
                '<td>' + pill + '</td>' +
                '<td class="num"><strong>' + app.esc(stat.total) + '</strong><br><span class="meta-xs">' + app.esc(daysSummary) + '</span></td>' +
                '<td><div class="flex-row-6">' +
                '<button type="button" class="btn btn-ghost btn-sm" data-w-pin="' + app.esc(w.worker_id) + '">Reset PIN</button>' +
                toggleBtn + '</div></td></tr>';
        }).join('') || '<tr><td colspan="4">No workers yet.</td></tr>';

        var mobHtml = workers.map(function (w) {
            var stat = countByWorker[w.worker_id] || { total: 0, by_day: {} };
            var daysSummary = Object.keys(stat.by_day || {}).sort().reverse().slice(0, 5).map(function (d) {
                return d.slice(5) + ': ' + stat.by_day[d];
            }).join(' \u00b7 ') || 'No washes in range';
            var pill = w.active === 'Y' ? '<span class="pill pill-paid">Active</span>' : '<span class="pill pill-unpaid">Inactive</span>';
            var toggleBtn = w.active === 'Y'
                ? '<button type="button" class="btn btn-ghost btn-sm" data-w-deact="' + app.esc(w.worker_id) + '">Deactivate</button>'
                : '<button type="button" class="btn btn-ghost btn-sm" data-w-react="' + app.esc(w.worker_id) + '">Reactivate</button>';
            return '<div class="card mb-8">' +
                '<div class="flex-between"><div><strong>' + app.esc(w.name) + '</strong> <span class="meta-xs">' + app.esc(w.worker_id) + ' &middot; ' + app.esc(w.phone) + '</span></div>' +
                pill + '</div>' +
                '<div class="mt-8"><strong class="num">' + app.esc(stat.total) + ' washes</strong> <span class="meta-xs">(' + app.esc(daysSummary) + ')</span></div>' +
                '<div class="flex-row-6 mt-8">' +
                '<button type="button" class="btn btn-ghost btn-sm" data-w-pin="' + app.esc(w.worker_id) + '">Reset PIN</button>' +
                toggleBtn + '</div></div>';
        }).join('') || '<p class="m-0 meta-sm">No workers yet.</p>';

        root.innerHTML =
            '<div class="card">' +
            '<div class="flex-between mb-12">' +
            '<h1 class="section-title m-0">Workers (' + app.esc(workers.length) + ')</h1>' +
            '<button type="button" class="btn" id="btn-add-worker">+ Add Worker</button>' +
            '</div>' +
            '<form id="form-wrk-range" class="flex-end-8 mb-12">' +
            '<label class="fs-13">From<input name="from" type="date" value="' + app.esc(counts.from || '') + '"></label>' +
            '<label class="fs-13">To<input name="to" type="date" value="' + app.esc(counts.to || '') + '"></label>' +
            '<button type="submit" class="btn btn-ghost">Filter Counts</button>' +
            '</form>' +
            '<div class="table-wrap desktop-only">' +
            '<table class="data-table"><thead><tr><th>Worker</th><th>Status</th><th class="num">Washes (' + app.esc(counts.from) + ' .. ' + app.esc(counts.to) + ')</th><th>Actions</th></tr></thead><tbody>' +
            rowsHtml + '</tbody></table></div>' +
            '<div class="mobile-list">' + mobHtml + '</div></div>';

        app.el('btn-add-worker').onclick = function () { openAddWorkerModal(function () { render(fromParam, toParam); }); };
        app.el('form-wrk-range').onsubmit = function (e) {
            e.preventDefault();
            render(e.target.from.value, e.target.to.value);
        };

        root.querySelectorAll('[data-w-pin]').forEach(function (btn) {
            btn.onclick = function () {
                var wid = btn.getAttribute('data-w-pin');
                var w = workers.find(function (x) { return x.worker_id === wid; });
                if (w) openResetPinModal(w, function () { render(fromParam, toParam); });
            };
        });

        root.querySelectorAll('[data-w-deact]').forEach(function (btn) {
            btn.onclick = async function () {
                if (!window.confirm('Deactivate this worker? They will no longer be able to sign in.')) return;
                btn.disabled = true;
                var r = await app.api('owner.deactivateWorker', { workerId: btn.getAttribute('data-w-deact') });
                if (!r.ok) { btn.disabled = false; app.showError(app.plainError(r.error)); return; }
                render(fromParam, toParam);
            };
        });

        root.querySelectorAll('[data-w-react]').forEach(function (btn) {
            btn.onclick = async function () {
                btn.disabled = true;
                var r = await app.api('owner.reactivateWorker', { workerId: btn.getAttribute('data-w-react') });
                if (!r.ok) { btn.disabled = false; app.showError(app.plainError(r.error)); return; }
                render(fromParam, toParam);
            };
        });
    }

    global.OwnerWorkersView = { render: render };
})(window);

