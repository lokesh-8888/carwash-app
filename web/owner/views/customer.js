/**
 * File: web/owner/views/customer.js
 * Purpose: Owner Customer read view (O-3, D-19) with on-demand photo modal, QR, Mark Paid, and Correct Payment
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Owner may see full plates; load 1 photo at a time on tap via getPhoto; never load 30 photos at once.
 */

(function (global) {
    'use strict';

    async function viewPhotoModal(fileId) {
        var app = global.OwnerApp;
        app.openModal('<p>Loading photo...</p>');
        var mt = app.modalToken();
        var res = await app.api('getPhoto', { fileId: fileId, thumbnail: false });
        if (!app.isCurrentModal(mt)) return;
        if (!res.ok) {
            app.openModal(
                '<p class="text-bad">' + app.esc(app.plainError(res.error)) + '</p>' +
                '<button type="button" class="btn btn-ghost" id="btn-close-photo">Close</button>'
            );
            app.el('btn-close-photo').onclick = app.closeModal;
            return;
        }
        app.openModal(
            '<img src="' + app.esc(res.data.dataUrl) + '" alt="Wash photo" class="photo-preview-img">' +
            '<button type="button" class="btn btn-ghost w-100" id="btn-close-photo">Close</button>'
        );
        app.el('btn-close-photo').onclick = app.closeModal;
    }

    async function openEditCustomerModal(customer, reload) {
        var app = global.OwnerApp;
        var rt = app.routeToken();
        var plansRes = await app.api('owner.listPlans', {});
        if (!app.isCurrentRoute(rt)) return;
        var plans = (plansRes.ok && plansRes.data && plansRes.data.plans) ? plansRes.data.plans : [];
        var planOptions = plans.filter(function (p) { return p.active === 'Y' || p.plan_code === customer.plan_code; }).map(function (p) {
            var sel = p.plan_code === customer.plan_code ? ' selected' : '';
            return '<option value="' + app.esc(p.plan_code) + '"' + sel + '>' + app.esc(p.label) + ' (' + app.esc(p.plan_code) + ' - ' + app.esc(p.price) + ')</option>';
        }).join('');

        app.openModal(
            '<h3 class="m-0 mb-12">Edit Customer</h3>' +
            '<form id="form-edit-cust">' +
            '<label class="field-label">Name *<input class="input" name="name" required value="' + app.esc(customer.name) + '"></label>' +
            '<label class="field-label">Flat / Address *<input class="input" name="flat_or_address" required value="' + app.esc(customer.flat_or_address) + '"></label>' +
            '<label class="field-label">Phone *<input class="input" name="phone" required value="' + app.esc(customer.phone) + '"></label>' +
            '<label class="field-label">Plan *<select class="input" name="plan_code">' + planOptions + '</select></label>' +
            '<label class="field-label">Custom Price (blank = use plan)<input class="input" name="custom_price" type="number" step="0.01" min="0" value="' + app.esc(customer.custom_price || '') + '"></label>' +
            '<label class="field-label">Start Date (YYYY-MM-DD)<input class="input" name="start_date" type="date" value="' + app.esc(customer.start_date || '') + '"></label>' +
            '<div id="edit-cust-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-edit-cust">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-save-edit-cust">Save Changes</button>' +
            '</div></form>'
        );
        app.el('btn-cancel-edit-cust').onclick = app.closeModal;
        app.el('form-edit-cust').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var btn = app.el('btn-save-edit-cust');
            var errEl = app.el('edit-cust-err');
            errEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Saving...';
            var res = await app.api('owner.updateCustomer', {
                customerId: customer.customer_id,
                patch: {
                    name: f.name.value.trim(),
                    flat_or_address: f.flat_or_address.value.trim(),
                    phone: f.phone.value.trim(),
                    plan_code: f.plan_code.value,
                    custom_price: f.custom_price.value.trim(),
                    start_date: f.start_date.value.trim()
                }
            });
            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = 'Save Changes';
                errEl.textContent = app.plainError(res.error);
                return;
            }
            app.closeModal();
            reload();
        };
    }

    function openVehicleModal(customerId, vehicle, reload) {
        var app = global.OwnerApp;
        var isEdit = Boolean(vehicle);
        var v = vehicle || { type: 'car', number_plate: '', model: '', colour: '' };
        var types = ['car', 'bike'].map(function (t) {
            var label = t === 'car' ? 'Car' : 'Bike';
            return '<option value="' + t + '"' + (String(v.type).toLowerCase() === t ? ' selected' : '') + '>' + label + '</option>';
        }).join('');

        app.openModal(
            '<h3 class="m-0 mb-12">' + (isEdit ? 'Edit Vehicle' : 'Add Vehicle') + '</h3>' +
            (!isEdit ? '<div class="alert alert-warn mb-10 fs-13">Note: Adding a vehicle mid-month bills it for the full month (D-7).</div>' : '') +
            '<form id="form-veh">' +
            '<label class="field-label">Type *<select class="input" name="type">' + types + '</select></label>' +
            '<label class="field-label">Number Plate *<input class="input" name="number_plate" required placeholder="TS09AB1234" value="' + app.esc(v.number_plate) + '"></label>' +
            '<label class="field-label">Model<input class="input" name="model" placeholder="Swift" value="' + app.esc(v.model || '') + '"></label>' +
            '<label class="field-label">Colour<input class="input" name="colour" placeholder="White" value="' + app.esc(v.colour || '') + '"></label>' +
            '<div id="veh-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-veh">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-save-veh">' + (isEdit ? 'Save' : 'Add Vehicle') + '</button>' +
            '</div></form>'
        );
        app.el('btn-cancel-veh').onclick = app.closeModal;
        app.el('form-veh').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var btn = app.el('btn-save-veh');
            var errEl = app.el('veh-err');
            errEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Saving...';
            var res = isEdit
                ? await app.api('owner.updateVehicle', {
                    vehicleId: v.vehicle_id,
                    patch: {
                        type: f.type.value,
                        number_plate: f.number_plate.value.trim(),
                        model: f.model.value.trim(),
                        colour: f.colour.value.trim()
                    }
                })
                : await app.api('owner.addVehicle', {
                    customerId: customerId,
                    requestId: app.newId('veh'),
                    fields: {
                        type: f.type.value,
                        number_plate: f.number_plate.value.trim(),
                        model: f.model.value.trim(),
                        colour: f.colour.value.trim()
                    }
                });
        if (!res.ok) {
            btn.disabled = false;
            btn.textContent = isEdit ? 'Save' : 'Add Vehicle';
            errEl.textContent = app.plainError(res.error);
            return;
        }
        app.closeModal();
        reload();
    };
}

    async function render(customerId) {
    var app = global.OwnerApp;
    var rt = app.routeToken();
    var fmt = global.CarWashFormat;
    var root = app.el('app-root');
    var reload = function () { render(customerId); };
    app.setRefreshFn(reload);
    root.innerHTML = app.skeletonHtml(5);

    var res = await app.api('owner.getCustomerBundle', { customerId: customerId });
    if (!app.isCurrentRoute(rt)) return;

    if (!res.ok) {
        root.innerHTML = '<div class="card">Could not load customer.</div>';
        app.showError(app.plainError(res.error), reload);
        return;
    }

    var d = res.data.customer;
    var c = d.customer;
    var notes = res.data.notes || [];
    var linkData = res.data.link || {};
    app.setLastUpdated(d.as_of);

    var openTotal = 0;
    (d.invoices || []).forEach(function (inv) {
        if (Number(inv.balance) > 0) openTotal += Math.round(Number(inv.balance) * 100);
    });

    var priceText = c.custom_price ? (fmt.formatInr(c.custom_price) + ' (Custom)') : d.plan_label;
    var activeLabel = c.active === 'Y' ? 'Active' : ('Inactive' + (c.end_date ? ' (ended ' + c.end_date + ')' : ''));

    var vehHtml = (d.vehicles || []).map(function (v) {
        var toggleBtn = v.active === 'Y'
            ? '<button type="button" class="btn btn-ghost btn-sm" data-veh-deact="' + app.esc(v.vehicle_id) + '">Deactivate</button>'
            : '<button type="button" class="btn btn-ghost btn-sm" data-veh-react="' + app.esc(v.vehicle_id) + '">Reactivate</button>';
        return '<li class="list-row">' +
            '<span><strong>' + app.esc(v.number_plate) + '</strong> &mdash; ' + app.esc(v.type) + ' ' + app.esc(v.model) + ' (' + app.esc(v.colour) + ')' +
            (v.active === 'Y' ? '' : ' <span class="pill pill-unpaid">Inactive</span>') + '</span>' +
            '<span class="flex-row-6">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-veh-edit="' + app.esc(v.vehicle_id) + '">Edit</button>' +
            toggleBtn + '</span></li>';
    }).join('') || '<li>No vehicles</li>';

    var washesHtml = (d.washes || []).map(function (w) {
        var photoBtn = w.photo_state === 'available'
            ? '<button type="button" class="btn btn-ghost btn-sm" data-photo="' + app.esc(w.photo_file_id) + '">View photo</button>'
            : '<span class="meta-sm">Photo removed</span>';
        var srcBadge = (w.source === 'late' || w.source === 'manual') ? ' <span class="pill pill-partial">' + app.esc(w.source) + '</span>' : '';
        return '<tr><td>' + app.esc(fmt.formatIstDateTime(w.washed_at)) + srcBadge + '</td>' +
            '<td>' + app.esc(w.number_plate) + '</td><td>' + app.esc(w.worker_id) + '</td><td>' + photoBtn + '</td></tr>';
    }).join('') || '<tr><td colspan="4">No washes logged.</td></tr>';

    var washesMobHtml = (d.washes || []).map(function (w) {
        var srcBadge = (w.source === 'late' || w.source === 'manual') ? ' <span class="pill pill-partial">' + app.esc(w.source) + '</span>' : '';
        var photoBtn = (w.photo_state === 'available' && w.photo_file_id)
            ? '<button type="button" class="btn btn-ghost btn-sm" data-photo="' + app.esc(w.photo_file_id) + '">View Photo</button>'
            : '<span class="meta-xs">Photo removed</span>';
        return '<div class="card mb-8">' +
            '<div class="flex-between"><strong>' + app.esc(w.number_plate) + '</strong>' + srcBadge + '</div>' +
            '<div class="flex-between mt-4"><span class="meta-xs">' + app.esc(fmt.formatIstDateTime(w.washed_at)) + ' &middot; ' + app.esc(w.worker_id) + '</span>' +
            photoBtn + '</div></div>';
    }).join('') || '<p class="m-0 meta-sm">No washes logged.</p>';

    var invHtml = (d.invoices || []).map(function (inv) {
        var stCls = inv.status === 'Paid' ? 'pill-paid' : (inv.status === 'Partial' ? 'pill-partial' : (inv.status === 'Overpaid' ? 'pill-credit' : 'pill-unpaid'));
        var canPay = Number(inv.balance) > 0;
        return '<tr>' +
            '<td><strong>' + app.esc(inv.invoice_ref) + '</strong><br><span class="meta-xs">' + app.esc(inv.month) + '</span></td>' +
            '<td><span class="pill ' + stCls + '">' + app.esc(inv.status) + '</span></td>' +
            '<td class="num">' + app.esc(fmt.formatInr(inv.amount_due)) + '</td>' +
            '<td class="num">' + app.esc(fmt.formatInr(inv.balance)) + '</td>' +
            '<td>' +
            (canPay ? '<button type="button" class="btn btn-ghost btn-sm" data-qr="' + app.esc(inv.invoice_ref) + '">QR</button> ' : '') +
            (canPay ? '<button type="button" class="btn btn-sm" data-pay-inv="' + app.esc(inv.invoice_ref) + '" data-bal="' + app.esc(inv.balance) + '">Mark Paid</button>' : '') +
            '</td></tr>';
    }).join('') || '<tr><td colspan="5">No invoices.</td></tr>';

    var invMobHtml = (d.invoices || []).map(function (inv) {
        var stCls = inv.status === 'Paid' ? 'pill-paid' : (inv.status === 'Partial' ? 'pill-partial' : (inv.status === 'Overpaid' ? 'pill-credit' : 'pill-unpaid'));
        var canPay = Number(inv.balance) > 0;
        return '<div class="card mb-8">' +
            '<div class="flex-between"><div><strong>' + app.esc(inv.invoice_ref) + '</strong> <span class="meta-xs">(' + app.esc(inv.month) + ')</span></div>' +
            '<span class="pill ' + stCls + '">' + app.esc(inv.status) + '</span></div>' +
            '<div class="flex-between mt-8"><span class="meta-sm">Due: <strong class="num">' + app.esc(fmt.formatInr(inv.amount_due)) + '</strong></span>' +
            '<span class="meta-sm">Balance: <strong class="num">' + app.esc(fmt.formatInr(inv.balance)) + '</strong></span></div>' +
            (canPay ? '<div class="flex-row-6 mt-8"><button type="button" class="btn btn-ghost btn-sm" data-qr="' + app.esc(inv.invoice_ref) + '">QR</button>' +
                '<button type="button" class="btn btn-sm" data-pay-inv="' + app.esc(inv.invoice_ref) + '" data-bal="' + app.esc(inv.balance) + '">Mark Paid</button></div>' : '') +
            '</div>';
    }).join('') || '<p class="m-0 meta-sm">No invoices.</p>';

    var payHtml = (d.payments || []).map(function (p) {
        var tag = p.is_reversal ? ' <span class="pill pill-unpaid">Reversal</span>' : (p.is_reversed ? ' <span class="pill pill-partial">Reversed</span>' : '');
        var canCorrect = !p.is_reversal && !p.is_reversed;
        return '<tr>' +
            '<td>' + app.esc(p.paid_on) + tag + '<br><span class="meta-xs">' + app.esc(p.mode) + (p.utr ? ' &middot; ' + app.esc(p.utr) : '') + '</span></td>' +
            '<td>' + app.esc(p.invoice_ref || 'Unallocated') + '</td>' +
            '<td class="num">' + app.esc(fmt.formatInr(p.amount)) + '</td>' +
            '<td>' + (canCorrect ? '<button type="button" class="btn btn-ghost btn-sm" data-correct="' + app.esc(p.payment_id) + '" data-amt="' + app.esc(p.amount) + '">Correct</button>' : '') + '</td>' +
            '</tr>';
    }).join('') || '<tr><td colspan="4">No payments.</td></tr>';

    var payMobHtml = (d.payments || []).map(function (p) {
        var tag = p.is_reversal ? ' <span class="pill pill-unpaid">Reversal</span>' : (p.is_reversed ? ' <span class="pill pill-partial">Reversed</span>' : '');
        var canCorrect = !p.is_reversal && !p.is_reversed;
        return '<div class="card mb-8">' +
            '<div class="flex-between"><div><strong>' + app.esc(p.paid_on) + '</strong>' + tag + '<div class="meta-xs">' + app.esc(p.mode) + (p.utr ? ' &middot; ' + app.esc(p.utr) : '') + '</div></div>' +
            '<strong class="num">' + app.esc(fmt.formatInr(p.amount)) + '</strong></div>' +
            '<div class="flex-between mt-8"><span class="meta-xs">' + app.esc(p.invoice_ref || 'Unallocated') + '</span>' +
            (canCorrect ? '<button type="button" class="btn btn-ghost btn-sm" data-correct="' + app.esc(p.payment_id) + '" data-amt="' + app.esc(p.amount) + '">Correct</button>' : '') +
            '</div></div>';
    }).join('') || '<p class="m-0 meta-sm">No payments.</p>';

    var slug = global.CarWashConfig ? global.CarWashConfig.getOwnerSlug() : '';
    var reportUrl = linkData.token ? fmt.buildReportUrl(window.location.origin, linkData.token, slug) : '';
    var cc = (app.state.settings && app.state.settings.default_country_code) || '91';
    var waShareUrl = reportUrl ? fmt.buildWhatsappUrl(c.whatsapp || c.phone, cc, 'Hello ' + c.name + ', view your car wash report here: ' + reportUrl) : '';

    var reportHtml =
        '<div class="card">' +
        '<div class="flex-between">' +
        '<strong>Customer Report Link</strong>' +
        '<div class="flex-row-6">' +
        (reportUrl ? '<button type="button" class="btn btn-ghost btn-sm" id="btn-copy-rlink">Copy</button>' : '') +
        (waShareUrl ? '<a class="btn btn-ghost btn-sm" href="' + app.esc(waShareUrl) + '" target="_blank" rel="noopener">Share WhatsApp</a>' : '') +
        '<button type="button" class="btn btn-ghost btn-sm" id="btn-regen-rlink">Regenerate</button>' +
        '</div></div>' +
        (linkData.needs_regenerate
            ? '<p class="m-0 mt-8 fs-13 text-warn">Legacy token &mdash; tap Regenerate to create a shareable link.</p>'
            : (reportUrl ? '<p class="m-0 mt-8 meta-sm break-all">' + app.esc(reportUrl) + '</p>' : '<p class="m-0 mt-8 meta-sm">Report link unavailable.</p>')) +
        '</div>';

    var notesHtml = notes.map(function (n) {
        return '<div class="note-row">' +
            '<div><span class="pill ' + (n.kind === 'reminder' ? 'pill-partial' : (n.kind === 'followup_done' ? 'pill-paid' : 'pill-credit')) + '">' + app.esc(n.kind) + '</span> ' +
            '<span class="meta-xs">' + app.esc(fmt.formatIstDateTime(n.created_at)) +
            (n.next_followup_date ? ' &middot; Follow-up: ' + app.esc(n.next_followup_date) : '') + '</span></div>' +
            '<div class="mt-4">' + app.esc(n.note) + '</div></div>';
    }).join('') || '<p class="m-0 mt-8 meta-sm">No notes or reminders logged yet.</p>';

    root.innerHTML =
        '<p class="m-0 mb-10"><a href="#dues" class="link-accent">&larr; Back to Dues</a></p>' +
        '<div class="card">' +
        '<div class="flex-between-start">' +
        '<div><h1 class="m-0 fs-20">' + app.esc(c.name) + ' <span class="meta-md">(' + app.esc(c.customer_id) + ')</span></h1>' +
        '<p class="my-4 text-muted">' + app.esc(c.flat_or_address) + ' &middot; Phone: ' + app.esc(c.phone) + '</p>' +
        '<p class="my-4">Plan: <strong>' + app.esc(priceText) + '</strong> &middot; ' + app.esc(activeLabel) + '</p></div>' +
        '<div class="flex-row">' +
        '<button type="button" class="btn btn-ghost" id="btn-edit-cust">Edit</button>' +
        (c.active === 'Y'
            ? '<button type="button" class="btn btn-ghost" id="btn-stop-cust">Stop</button>'
            : '<button type="button" class="btn btn-ghost" id="btn-react-cust">Reactivate</button>') +
        '<button type="button" class="btn" id="btn-cust-mark-paid">Mark Paid (' + app.esc(fmt.formatPaiseInr(openTotal)) + ')</button>' +
        '</div></div></div>' +

        reportHtml +

        '<details class="card" open><summary class="summary-toggle">Vehicles (' + d.vehicles.length + ')</summary>' +
        '<div class="mt-8"><button type="button" class="btn btn-sm" id="btn-add-veh">+ Add Vehicle</button></div>' +
        '<ul class="list-plain">' + vehHtml + '</ul></details>' +

        '<details class="card" open><summary class="summary-toggle">Notes &amp; Follow-ups (' + notes.length + ')</summary>' +
        '<form id="form-add-note" class="flex-end-8 mt-10">' +
        '<label class="field-flex-2 fs-13">Note<input class="input" name="note" required maxlength="500" placeholder="Called customer, promised to pay..."></label>' +
        '<label class="field-flex-1 fs-13">Follow-up Date<input class="input" name="nextDate" type="date" min="' + app.esc(fmt.istDayToday()) + '"></label>' +
        '<button type="submit" class="btn btn-sm" id="btn-save-note">Add Note</button>' +
        '</form>' +
        '<div class="mt-8">' + notesHtml + '</div></details>' +

        '<details class="card" open><summary class="summary-toggle">Invoices (' + d.invoices.length + ')</summary><div class="table-wrap desktop-only mt-8"><table class="data-table"><thead><tr><th>Ref</th><th>Status</th><th class="num">Due</th><th class="num">Balance</th><th>Actions</th></tr></thead><tbody>' + invHtml + '</tbody></table></div><div class="mobile-list mt-8">' + invMobHtml + '</div></details>' +
        '<details class="card" open><summary class="summary-toggle">Payments (' + d.payments.length + ')</summary><div class="table-wrap desktop-only mt-8"><table class="data-table"><thead><tr><th>Date / Mode</th><th>Invoice</th><th class="num">Amount</th><th>Action</th></tr></thead><tbody>' + payHtml + '</tbody></table></div><div class="mobile-list mt-8">' + payMobHtml + '</div></details>' +
        '<details class="card"><summary class="summary-toggle">Last 30 Washes (' + d.washes.length + ')</summary><div class="table-wrap desktop-only mt-8"><table class="data-table"><thead><tr><th>When</th><th>Plate</th><th>Worker</th><th>Photo</th></tr></thead><tbody>' + washesHtml + '</tbody></table></div><div class="mobile-list mt-8">' + washesMobHtml + '</div></details>';

    app.el('btn-cust-mark-paid').addEventListener('click', function () {
        global.OwnerPaymentsView.openMarkPaidModal({
            customerId: c.customer_id,
            customerName: c.name,
            invoices: d.invoices,
            defaultAmount: openTotal > 0 ? (openTotal / 100).toFixed(2) : '',
            onDone: reload
        });
    });

    app.el('btn-edit-cust').onclick = function () { openEditCustomerModal(c, reload); };
    app.el('btn-add-veh').onclick = function () { openVehicleModal(c.customer_id, null, reload); };

    if (app.el('btn-stop-cust')) {
        app.el('btn-stop-cust').onclick = async function () {
            if (!window.confirm('Stop ' + c.name + ' from today? Future months will not be billed.')) return;
            var btn = app.el('btn-stop-cust');
            btn.disabled = true;
            var r = await app.api('owner.stopCustomer', { customerId: c.customer_id, endDate: fmt.istDayToday() });
            if (!r.ok) { btn.disabled = false; app.showError(app.plainError(r.error)); return; }
            reload();
        };
    }
    if (app.el('btn-react-cust')) {
        app.el('btn-react-cust').onclick = async function () {
            var reason = window.prompt('Reason for reactivating ' + c.name + ' (min 3 chars):', 'Customer resumed');
            if (!reason || reason.trim().length < 3) return;
            var btn = app.el('btn-react-cust');
            btn.disabled = true;
            var r = await app.api('owner.reactivateCustomer', { customerId: c.customer_id, reason: reason.trim() });
            if (!r.ok) { btn.disabled = false; app.showError(app.plainError(r.error)); return; }
            reload();
        };
    }

    if (app.el('btn-copy-rlink')) {
        app.el('btn-copy-rlink').onclick = function () {
            if (navigator.clipboard && reportUrl) {
                navigator.clipboard.writeText(reportUrl);
                app.el('btn-copy-rlink').textContent = 'Copied!';
            }
        };
    }
    app.el('btn-regen-rlink').onclick = async function () {
        if (!window.confirm('Regenerate report link? Any previous link sent to this customer will stop working immediately.')) return;
        var btn = app.el('btn-regen-rlink');
        btn.disabled = true;
        btn.textContent = 'Regenerating...';
        var r = await app.api('owner.regenerateCustomerToken', { customerId: c.customer_id });
        if (!r.ok) { btn.disabled = false; btn.textContent = 'Regenerate'; app.showError(app.plainError(r.error)); return; }
        reload();
    };

    app.el('form-add-note').onsubmit = async function (e) {
        e.preventDefault();
        var f = e.target;
        var btn = app.el('btn-save-note');
        btn.disabled = true;
        btn.textContent = 'Saving...';
        var r = await app.api('owner.addFollowup', {
            customerId: c.customer_id,
            note: f.note.value.trim(),
            nextDate: f.nextDate.value.trim()
        });
        if (!r.ok) {
            btn.disabled = false;
            btn.textContent = 'Add Note';
            app.showError(app.plainError(r.error));
            return;
        }
        reload();
    };

    root.onclick = async function (e) {
        var photoBtn = e.target.closest('[data-photo]');
        if (photoBtn) { viewPhotoModal(photoBtn.getAttribute('data-photo')); return; }

        var vehEdit = e.target.closest('[data-veh-edit]');
        if (vehEdit) {
            var vid = vehEdit.getAttribute('data-veh-edit');
            var vObj = (d.vehicles || []).find(function (x) { return x.vehicle_id === vid; });
            if (vObj) openVehicleModal(c.customer_id, vObj, reload);
            return;
        }

        var vehDeact = e.target.closest('[data-veh-deact]');
        if (vehDeact) {
            if (!window.confirm('Deactivate this vehicle? It will be removed from the whole month\'s invoice (D-7).')) return;
            vehDeact.disabled = true;
            var rd = await app.api('owner.deactivateVehicle', { vehicleId: vehDeact.getAttribute('data-veh-deact') });
            if (!rd.ok) { vehDeact.disabled = false; app.showError(app.plainError(rd.error)); return; }
            reload();
            return;
        }

        var vehReact = e.target.closest('[data-veh-react]');
        if (vehReact) {
            if (!window.confirm('Reactivate this vehicle? It will be billed for the full month (D-7).')) return;
            vehReact.disabled = true;
            var rr = await app.api('owner.reactivateVehicle', { vehicleId: vehReact.getAttribute('data-veh-react') });
            if (!rr.ok) { vehReact.disabled = false; app.showError(app.plainError(rr.error)); return; }
            reload();
            return;
        }

        var qrBtn = e.target.closest('[data-qr]');
        if (qrBtn) {
            var ref = qrBtn.getAttribute('data-qr');
            var inv = (d.invoices || []).find(function (x) { return x.invoice_ref === ref; });
            if (inv) global.OwnerPaymentsView.openQrModal(inv);
            return;
        }

        var payBtn = e.target.closest('[data-pay-inv]');
        if (payBtn) {
            global.OwnerPaymentsView.openMarkPaidModal({
                customerId: c.customer_id,
                customerName: c.name,
                invoices: d.invoices,
                invoiceRef: payBtn.getAttribute('data-pay-inv'),
                defaultAmount: Number(payBtn.getAttribute('data-bal')).toFixed(2),
                onDone: reload
            });
            return;
        }

        var corrBtn = e.target.closest('[data-correct]');
        if (corrBtn) {
            global.OwnerPaymentsView.openReverseModal({
                paymentId: corrBtn.getAttribute('data-correct'),
                amount: corrBtn.getAttribute('data-amt'),
                onDone: reload
            });
        }
    };
}

global.OwnerCustomerView = { render: render };
}) (window);

