/**
 * File: web/owner/views/customers.js
 * Purpose: Owner Customers directory & Add Customer (O-4)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Escape all API text with OwnerApp.esc(); send requestId on create; disable submit while sending.
 */

(function (global) {
    'use strict';

    var filterMode = 'active';
    var searchQuery = '';

    function openAddCustomerModal(plans, onDone) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        var activePlans = (plans || []).filter(function (p) { return p.active === 'Y'; });
        var planOptions = activePlans.map(function (p) {
            return '<option value="' + app.esc(p.plan_code) + '">' + app.esc(p.label) + ' (' + app.esc(p.plan_code) + ' - ' + app.esc(p.price) + ')</option>';
        }).join('');

        app.openModal(
            '<h3 class="m-0 mb-12">Add Customer</h3>' +
            '<form id="form-add-cust">' +
            '<label class="field-label">Name *<input name="name" required placeholder="Ramesh Kumar"></label>' +
            '<label class="field-label">Flat / Address *<input name="flat_or_address" required placeholder="A-101"></label>' +
            '<label class="field-label">Phone *<input name="phone" required placeholder="9876543210"></label>' +
            '<label class="field-label">Plan *<select name="plan_code" required>' + planOptions + '</select></label>' +
            '<label class="field-label">Custom Price (optional)<input name="custom_price" type="number" step="0.01" min="0" placeholder="Leave blank for plan price"></label>' +
            '<label class="field-label">Start Date<input name="start_date" type="date" value="' + app.esc(fmt.istDayToday()) + '"></label>' +
            '<hr class="divider-line">' +
            '<div class="font-bold mb-8">First Vehicle</div>' +
            '<label class="field-label">Type *<select name="veh_type"><option value="car">Car</option><option value="bike">Bike</option></select></label>' +
            '<label class="field-label">Number Plate *<input name="number_plate" required placeholder="TS09AB1234"></label>' +
            '<label class="field-label">Model<input name="model" placeholder="Swift"></label>' +
            '<label class="field-label">Colour<input name="colour" placeholder="White"></label>' +
            '<div id="add-cust-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-add-cust">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-save-add-cust">Create Customer</button>' +
            '</div></form>'
        );

        app.el('btn-cancel-add-cust').onclick = app.closeModal;
        app.el('form-add-cust').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var btn = app.el('btn-save-add-cust');
            var errEl = app.el('add-cust-err');
            errEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Creating...';

            var res = await app.api('owner.createCustomer', {
                requestId: app.newId('cust'),
                fields: {
                    name: f.name.value.trim(),
                    flat_or_address: f.flat_or_address.value.trim(),
                    phone: f.phone.value.trim(),
                    plan_code: f.plan_code.value,
                    custom_price: f.custom_price.value.trim(),
                    start_date: f.start_date.value.trim()
                },
                vehicles: [{
                    type: f.veh_type.value,
                    number_plate: f.number_plate.value.trim(),
                    model: f.model.value.trim(),
                    colour: f.colour.value.trim()
                }]
            });
            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = 'Create Customer';
                errEl.textContent = app.plainError(res.error);
                return;
            }
            app.closeModal();
            onDone();
        };
    }

    async function render() {
        var app = global.OwnerApp;
        var root = app.el('app-root');
        app.setRefreshFn(render);
        root.innerHTML = app.skeletonHtml(5);
        var rt = app.routeToken();
        var results = await Promise.all([
            app.api('owner.listCustomerDirectory', {}),
            app.api('owner.listPlans', {})
        ]);
        if (!app.isCurrentRoute(rt)) return;
        var res = results[0];
        var plansRes = results[1];
        if (!res.ok) {
            root.innerHTML = '<div class="card">Could not load customers.</div>';
            app.showError(app.plainError(res.error), render);
            return;
        }

        var allCustomers = res.data.customers || [];
                var plans = (plansRes.ok && plansRes.data && plansRes.data.plans) ? plansRes.data.plans : [];
                app.setLastUpdated(res.data.as_of);

                function drawList() {
                var q = searchQuery.toLowerCase();
                var filtered = allCustomers.filter(function (c) {
                    if (filterMode === 'active' && c.active !== 'Y') return false;
                    if (filterMode === 'inactive' && c.active === 'Y') return false;
                    if (!q) return true;
                    var plates = (c.vehicles || []).map(function (v) { return v.number_plate; }).join(' ').toLowerCase();
                    return String(c.name || '').toLowerCase().indexOf(q) !== -1 ||
                        String(c.flat_or_address || '').toLowerCase().indexOf(q) !== -1 ||
                        String(c.phone || '').toLowerCase().indexOf(q) !== -1 ||
                        plates.indexOf(q) !== -1;
                });

                var rowsHtml = filtered.map(function (c) {
                    var plates = (c.vehicles || []).map(function (v) { return v.number_plate; }).join(', ') || 'No vehicles';
                    var statusPill = c.active === 'Y'
                        ? '<span class="pill pill-paid">Active</span>'
                        : '<span class="pill pill-unpaid">Stopped</span>';
                    return '<tr class="clickable" data-cid="' + app.esc(c.customer_id) + '">' +
                        '<td><strong>' + app.esc(c.name) + '</strong><br><span class="meta-xs">' + app.esc(c.flat_or_address) + '</span></td>' +
                        '<td>' + app.esc(c.phone) + '</td>' +
                        '<td>' + app.esc(plates) + '</td>' +
                        '<td>' + statusPill + '</td>' +
                        '</tr>';
                }).join('') || '<tr><td colspan="4">No customers match.</td></tr>';

                var mobHtml = filtered.map(function (c) {
                    var plates = (c.vehicles || []).map(function (v) { return v.number_plate; }).join(', ') || 'No vehicles';
                    return '<button type="button" class="mobile-row" data-cid="' + app.esc(c.customer_id) + '">' +
                        '<div><strong>' + app.esc(c.name) + '</strong><div class="meta-sm">' + app.esc(c.flat_or_address) + ' &middot; ' + app.esc(plates) + '</div></div>' +
                        '<div>' + (c.active === 'Y' ? '<span class="pill pill-paid">Active</span>' : '<span class="pill pill-unpaid">Stopped</span>') + '</div>' +
                        '</button>';
                }).join('') || '<div class="card">No customers match.</div>';

                var listWrap = app.el('cust-list-wrap');
                if (!listWrap) return;
                listWrap.innerHTML =
                    '<div class="card desktop-only table-wrap">' +
                    '<table class="data-table"><thead><tr><th>Customer</th><th>Phone</th><th>Vehicles</th><th>Status</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
                    '<div class="mobile-list">' + mobHtml + '</div>';

                listWrap.querySelectorAll('[data-cid]').forEach(function (node) {
                    node.onclick = function () {
                        app.navigate('#customer-' + node.getAttribute('data-cid'));
                    };
                });
            }

        root.innerHTML =
                '<div class="card">' +
                '<div class="flex-between mb-12">' +
                '<h1 class="section-title m-0">Customers (' + app.esc(allCustomers.length) + ')</h1>' +
                '<button type="button" class="btn" id="btn-open-add-cust">+ Add Customer</button>' +
                '</div>' +
                '<div class="flex-center">' +
                '<input id="cust-search" type="search" placeholder="Search name, flat, phone, or plate..." value="' + app.esc(searchQuery) + '" class="input-search-flex">' +
                '<div class="chips m-0">' +
                '<button type="button" class="chip' + (filterMode === 'active' ? ' active' : '') + '" data-cfilter="active">Active</button>' +
                '<button type="button" class="chip' + (filterMode === 'inactive' ? ' active' : '') + '" data-cfilter="inactive">Stopped</button>' +
                '<button type="button" class="chip' + (filterMode === 'all' ? ' active' : '') + '" data-cfilter="all">All</button>' +
                '</div></div></div>' +
                '<div id="cust-list-wrap"></div>';

            app.el('btn-open-add-cust').onclick = function () { openAddCustomerModal(plans, render); };
            var custSearchTimer = null;
            app.el('cust-search').oninput = function (e) {
                searchQuery = e.target.value;
                clearTimeout(custSearchTimer);
                custSearchTimer = setTimeout(drawList, 120);
            };
            root.querySelectorAll('[data-cfilter]').forEach(function (btn) {
                btn.onclick = function () {
                    filterMode = btn.getAttribute('data-cfilter');
                    root.querySelectorAll('[data-cfilter]').forEach(function (b) { b.classList.toggle('active', b === btn); });
                    drawList();
                };
            });

            drawList();
        }

        global.OwnerCustomersView = { render: render };
    }) (window);

