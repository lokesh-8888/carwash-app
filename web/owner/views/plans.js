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
    var p = plan || { name: '', vehicle_type: 'Car', washes_per_month: 26, price_per_month: 500, active: 'Y' };
    var types = ['Car', 'Bike', 'SUV', 'Other'].map(function (t) {
      return '<option value="' + t + '"' + (p.vehicle_type === t ? ' selected' : '') + '>' + t + '</option>';
    }).join('');

    app.openModal(
      '<h3 style="margin:0 0 12px;">' + (isEdit ? 'Edit Plan' : 'Add Plan') + '</h3>' +
      '<form id="form-plan">' +
      '<label class="field-label">Plan Name *<input name="name" required placeholder="Daily Car Wash" value="' + app.esc(p.name) + '"></label>' +
      '<label class="field-label">Vehicle Type *<select name="vehicle_type">' + types + '</select></label>' +
      '<label class="field-label">Washes per Month *<input name="washes_per_month" type="number" min="1" max="62" required value="' + app.esc(p.washes_per_month) + '"></label>' +
      '<label class="field-label">Price per Month (INR) *<input name="price_per_month" type="number" step="0.01" min="1" required value="' + app.esc(p.price_per_month) + '"></label>' +
      (isEdit ? '<label class="field-label">Status<select name="active"><option value="Y"' + (p.active === 'Y' ? ' selected' : '') + '>Active</option><option value="N"' + (p.active !== 'Y' ? ' selected' : '') + '>Inactive</option></select></label>' : '') +
      '<div id="plan-err" style="color:var(--bad-ink);font-size:13px;margin:8px 0;"></div>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">' +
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
            planId: p.plan_id,
            patch: {
              name: f.name.value.trim(),
              vehicle_type: f.vehicle_type.value,
              washes_per_month: Number(f.washes_per_month.value),
              price_per_month: Number(f.price_per_month.value),
              active: f.active.value
            }
          }
        : {
            requestId: app.newId('plan'),
            plan: {
              name: f.name.value.trim(),
              vehicle_type: f.vehicle_type.value,
              washes_per_month: Number(f.washes_per_month.value),
              price_per_month: Number(f.price_per_month.value)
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
    root.innerHTML = '<div class="card">Loading plans...</div>';

    var res = await app.api('owner.listPlans', {});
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
        '<td><strong>' + app.esc(p.name) + '</strong><br><span style="font-size:12px;color:var(--muted);">' + app.esc(p.plan_id) + '</span></td>' +
        '<td>' + app.esc(p.vehicle_type) + '</td>' +
        '<td class="num">' + app.esc(p.washes_per_month) + '</td>' +
        '<td class="num">' + app.esc(fmt.formatInr(p.price_per_month)) + '</td>' +
        '<td>' + pill + '</td>' +
        '<td><button type="button" class="btn btn-ghost btn-sm" data-plan-edit="' + app.esc(p.plan_id) + '">Edit</button></td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="6">No plans yet.</td></tr>';

    root.innerHTML =
      '<div class="card">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">' +
      '<h1 class="section-title" style="margin:0;">Plans (' + app.esc(plans.length) + ')</h1>' +
      '<button type="button" class="btn" id="btn-add-plan">+ Add Plan</button>' +
      '</div>' +
      '<div style="overflow-x:auto;">' +
      '<table class="data-table"><thead><tr><th>Name</th><th>Type</th><th class="num">Washes/mo</th><th class="num">Price</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
      rowsHtml + '</tbody></table></div></div>';

    app.el('btn-add-plan').onclick = function () { openPlanModal(null, render); };
    root.querySelectorAll('[data-plan-edit]').forEach(function (btn) {
      btn.onclick = function () {
        var pid = btn.getAttribute('data-plan-edit');
        var found = plans.find(function (x) { return x.plan_id === pid; });
        if (found) openPlanModal(found, render);
      };
    });
  }

  global.OwnerPlansView = { render: render };
})(window);

