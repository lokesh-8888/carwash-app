/**
 * File: web/owner/views/plans.js
 * Purpose: Owner Plans add/edit screen (O-5)
 * Owning phase: Phase 4b (v0.0.5)
 */

(function (global) {
    'use strict';

    function openPlanModal(plan, onDone) {
        var app = global.OwnerApp;
        var isEdit = Boolean(plan);
        var p = plan || { plan_code: '', label: '', price: 500, active: 'Y' };

        app.openModal(
            '<h3 class="m-0 mb-12">' + (isEdit ? 'Edit Plan' : 'Add Plan') + '</h3>' +
            '<form id="form-plan">' +
            '<label class="field-label">Plan Code *<input name="plan_code" required placeholder="CAR_DAILY" value="' + app.esc(p.plan_code) + '"' + (isEdit ? ' readonly class="bg-subtle"' : '') + '></label>' +
            '<label class="field-label">Plan Label *<input name="label" required placeholder="Daily Car Wash" value="' + app.esc(p.label) + '"></label>' +
            '<label class="field-label">Price per Month (INR) *<input name="price" type="number" step="0.01" min="1" required value="' + app.esc(p.price) + '"></label>' +
            (isEdit ? '<label class="field-label">Status<select name="active"><option value="Y"' + (p.active === 'Y' ? ' selected' : '') + '>Active</option><option value="N"' + (p.active !== 'Y' ? ' selected' : '') + '>Inactive</option></select></label>' : '') +
            '<div id="plan-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-plan">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-save-plan">' + (isEdit ? 'Save Plan' : 'Create Plan') + '</button>' +
            '</div></form>'
        );

        app.el('btn-cancel-plan').onclick = app.closeModal;
        app.el('form-plan').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var btn = app.el('btn-save-plan');
            var errEl = app.el('plan-err');
            errEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Saving...';

            var payload = isEdit
                ? {
                    planCode: p.plan_code,
                    patch: {
                        label: f.label.value.trim(),
                        price: Number(f.price.value),
                        active: f.active.value
                    }
                }
                : {
                    requestId: app.newId('plan'),
                    fields: {
                        plan_code: f.plan_code.value.trim().toUpperCase(),
                        label: f.label.value.trim(),
                        price: Number(f.price.value),
                        active: 'Y'
                    }
                };

            var res = await app.api(isEdit ? 'owner.updatePlan' : 'owner.createPlan', payload);
            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = isEdit ? 'Save Plan' : 'Create Plan';
                errEl.textContent = app.plainError(res.error);
                return;
            }
            app.closeModal();
            onDone();
        };
    }

            async function render() {
                var app = global.OwnerApp;
                var fmt = global.CarWashFormat;
                var root = app.el('app-root');
                app.setRefreshFn(render);
                root.innerHTML = app.skeletonHtml(4);

                var rt = app.routeToken();
                var res = await app.api('owner.listPlans', {});
                if (!app.isCurrentRoute(rt)) return;
                if (!res.ok) {
                    root.innerHTML = '<div class="card">Could not load plans.</div>';
                    app.showError(app.plainError(res.error), render);
                    return;
                }

                var plans = res.data.plans || [];
                app.setLastUpdated(res.data.as_of);

                var rowsHtml = plans.map(function (p) {
                    var pill = p.active === 'Y' ? '<span class="pill pill-paid">Active</span>' : '<span class="pill pill-unpaid">Inactive</span>';
                    return '<tr>' +
                        '<td><strong>' + app.esc(p.label) + '</strong><br><span class="meta-xs">' + app.esc(p.plan_code) + '</span></td>' +
                        '<td class="num">' + app.esc(fmt.formatInr(p.price)) + '</td>' +
                        '<td class="num">' + app.esc(p.active_customers || 0) + '</td>' +
                        '<td>' + pill + '</td>' +
                        '<td><button type="button" class="btn btn-ghost btn-sm" data-plan-edit="' + app.esc(p.plan_code) + '">Edit</button></td>' +
                        '</tr>';
                }).join('') || '<tr><td colspan="5">No plans yet.</td></tr>';

                var mobHtml = plans.map(function (p) {
                    var pill = p.active === 'Y' ? '<span class="pill pill-paid">Active</span>' : '<span class="pill pill-unpaid">Inactive</span>';
                    return '<div class="card mb-8">' +
                        '<div class="flex-between"><div><strong>' + app.esc(p.label) + '</strong> <span class="meta-xs">(' + app.esc(p.plan_code) + ')</span></div>' +
                        pill + '</div>' +
                        '<div class="flex-between mt-8">' +
                        '<span class="meta-sm"><strong class="num">' + app.esc(fmt.formatInr(p.price)) + '</strong>/mo &middot; ' + app.esc(p.active_customers || 0) + ' customers</span>' +
                        '<button type="button" class="btn btn-ghost btn-sm" data-plan-edit="' + app.esc(p.plan_code) + '">Edit</button>' +
                        '</div></div>';
                }).join('') || '<p class="m-0 meta-sm">No plans yet.</p>';

                root.innerHTML =
                    '<div class="card">' +
                    '<div class="flex-between mb-12">' +
                    '<h1 class="section-title m-0">Plans (' + app.esc(plans.length) + ')</h1>' +
                    '<button type="button" class="btn" id="btn-add-plan">+ Add Plan</button>' +
                    '</div>' +
                    '<div class="table-wrap desktop-only">' +
                    '<table class="data-table"><thead><tr><th>Plan</th><th class="num">Price/mo</th><th class="num">Customers</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
                    rowsHtml + '</tbody></table></div>' +
                    '<div class="mobile-list">' + mobHtml + '</div></div>';

                app.el('btn-add-plan').onclick = function () { openPlanModal(null, render); };
                root.querySelectorAll('[data-plan-edit]').forEach(function (btn) {
                    btn.onclick = function () {
                        var code = btn.getAttribute('data-plan-edit');
                        var found = plans.find(function (x) { return x.plan_code === code; });
                        if (found) openPlanModal(found, render);
                    };
                });
            }

            global.OwnerPlansView = { render: render };
        }) (window);
