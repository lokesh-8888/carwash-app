/**
 * File: web/owner/views/settings.js
 * Purpose: Owner Settings editor & PIN-gated UPI ID change with S-1 WhatsApp alert (O-13/S-1, D-26)
 * Owning phase: Phase 4b (v0.0.5)
 */

(function (global) {
    'use strict';

    function openChangeVpaModal(currentVpa, onDone) {
        var app = global.OwnerApp;
        var fmt = global.CarWashFormat;
        app.openModal(
            '<h3 class="m-0 mb-8">Change UPI ID (VPA)</h3>' +
            '<div class="alert alert-warn fs-13">Changing your UPI ID requires your owner PIN and records an audit entry. After saving, send the security alert to your WhatsApp.</div>' +
            '<form id="form-vpa">' +
            '<label class="field-label">Current UPI ID<input readonly value="' + app.esc(currentVpa || '(not set)') + '" class="bg-subtle"></label>' +
            '<label class="field-label">New UPI ID *<input name="newVpa" required placeholder="name@upi"></label>' +
            '<label class="field-label">Owner PIN *<input name="pin" type="password" inputmode="numeric" required placeholder="Enter your owner PIN"></label>' +
            '<div id="vpa-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-cancel-vpa">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-save-vpa">Update UPI ID</button>' +
            '</div></form>'
        );

        app.el('btn-cancel-vpa').onclick = app.closeModal;
        app.el('form-vpa').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var btn = app.el('btn-save-vpa');
            var errEl = app.el('vpa-err');
            errEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Updating...';

            var res = await app.api('owner.changeVpa', {
                newVpa: f.newVpa.value.trim(),
                pin: f.pin.value.trim(),
                deviceId: app.state.session ? app.state.session.deviceId : ''
            });
            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = 'Update UPI ID';
                errEl.textContent = app.plainError(res.error);
                return;
            }

            var d = res.data;
            var waUrl = fmt.buildWhatsappUrl(d.whatsapp_number, d.default_country_code || '91', d.alertMessage);
            app.openModal(
                '<h3 class="m-0 mb-8">UPI ID Updated</h3>' +
                '<p>Changed from <strong>' + app.esc(d.oldMasked) + '</strong> to <strong>' + app.esc(d.newMasked) + '</strong>.</p>' +
                '<p class="meta-sm">Tap below to send the S-1 security alert to your WhatsApp (' + app.esc(d.whatsapp_number) + '):</p>' +
                '<div class="modal-actions-14">' +
                '<button type="button" class="btn btn-ghost" id="btn-vpa-done">Close</button>' +
                (waUrl ? '<a class="btn" href="' + app.esc(waUrl) + '" target="_blank" rel="noopener" id="btn-vpa-wa">Send WhatsApp Alert</a>' : '') +
                '</div>'
            );
            app.el('btn-vpa-done').onclick = function () { app.closeModal(); onDone(); };
            if (app.el('btn-vpa-wa')) {
                app.el('btn-vpa-wa').onclick = function () { setTimeout(function () { app.closeModal(); onDone(); }, 300); };
            }
        };
    }

    function openChangePinModal() {
        var app = global.OwnerApp;
        app.openModal(
            '<h3 class="m-0 mb-8">Change Owner PIN</h3>' +
            '<form id="form-chg-pin">' +
            '<label class="field-label">Current 6-Digit PIN<input name="oldPin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="current-password" required></label>' +
            '<label class="field-label">New 6-Digit PIN<input name="newPin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="new-password" required></label>' +
            '<label class="field-label">Confirm New PIN<input name="confirmPin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="new-password" required></label>' +
            '<div id="pin-err" class="form-err"></div>' +
            '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" id="btn-pin-cancel">Cancel</button>' +
            '<button type="submit" class="btn" id="btn-pin-save">Update PIN</button>' +
            '</div></form>'
        );
        app.el('btn-pin-cancel').onclick = app.closeModal;
        app.el('form-chg-pin').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var oldPin = f.oldPin.value.trim();
            var newPin = f.newPin.value.trim();
            var confirmPin = f.confirmPin.value.trim();
            if (newPin !== confirmPin) {
                app.el('pin-err').textContent = 'New PIN and confirmation do not match.';
                return;
            }
            var btn = app.el('btn-pin-save');
            btn.disabled = true;
            btn.textContent = 'Updating...';
            app.el('pin-err').textContent = '';
            var r = await app.api('owner.changePin', { oldPin: oldPin, newPin: newPin });
            if (!r.ok) {
                btn.disabled = false;
                btn.textContent = 'Update PIN';
                app.el('pin-err').textContent = app.plainError(r.error);
                return;
            }
            app.closeModal();
            app.el('btn-logout-top').click();
        };
    }

    async function render() {
        var app = global.OwnerApp;
        var root = app.el('app-root');
        app.setRefreshFn(render);
        root.innerHTML = app.skeletonHtml(4);

        var rt = app.routeToken();
        var res = await app.api('owner.getSettings', {});
        if (!app.isCurrentRoute(rt)) return;
        if (!res.ok) {
            root.innerHTML = '<div class="card">Could not load settings.</div>';
            app.showError(app.plainError(res.error), render);
            return;
        }

        var s = res.data.settings || {};
        app.state.settings = s;

    root.innerHTML =
      '<div class="card">' +
      '<h1 class="section-title m-0 mb-12">Business &amp; App Settings</h1>' +
      '<form id="form-settings">' +
      '<label class="field-label">Business Name *<input name="business_name" required value="' + app.esc(s.business_name || '') + '"></label>' +
      '<label class="field-label">Owner Name *<input name="owner_name" required value="' + app.esc(s.owner_name || '') + '"></label>' +
      '<label class="field-label">Owner WhatsApp Number (for security alerts)<input name="whatsapp_number" value="' + app.esc(s.whatsapp_number || '') + '"></label>' +
      '<label class="field-label">Default Country Code<input name="default_country_code" value="' + app.esc(s.default_country_code || '91') + '"></label>' +
      '<label class="field-label">Invoice Prefix (locked once invoices exist)<input name="invoice_prefix" value="' + app.esc(s.invoice_prefix || 'CW') + '"></label>' +
      '<label class="field-label">Billing Day (1-28)<input name="billing_day" type="number" min="1" max="28" value="' + app.esc(s.billing_day || 1) + '"></label>' +
      '<label class="field-label">Reminder Days Overdue (comma-separated, e.g. 5,10,20)<input name="reminder_days" value="' + app.esc(s.reminder_days || '5,10,20') + '"></label>' +
      '<label class="field-label">Reminder Template (placeholders: {name}, {amount}, {ref}, {link}, {business}, {month})<textarea name="reminder_template">' + app.esc(s.reminder_template || '') + '</textarea></label>' +
      '<label class="field-label">Welcome Template (placeholders: {name}, {business}, {owner_name}, {link})<textarea name="welcome_template">' + app.esc(s.welcome_template || '') + '</textarea></label>' +
      '<label class="field-label">First Billing Month (YYYY-MM, blank = no restriction)<input name="first_billing_month" type="month" value="' + app.esc(s.first_billing_month ? String(s.first_billing_month).slice(0, 7) : '') + '"></label>' +
      '<label class="field-label">Logging Started On (YYYY-MM-DD, blank = no restriction)<input name="logging_started_on" type="date" value="' + app.esc(s.logging_started_on ? String(s.logging_started_on).slice(0, 10) : '') + '"><div class="meta-xs mt-4">Daily wash records start on this date. Earlier days show as \'Not recorded yet\' to customers.</div></label>' +
      '<label class="field-label">Photo Retention Days (7-365)<input name="photo_retention_days" type="number" min="7" max="365" value="' + app.esc(s.photo_retention_days || 90) + '"></label>' +
      '<label class="field-label">Worker Default Language<select name="worker_language"><option value="te"' + ((s.worker_language || 'te') === 'te' ? ' selected' : '') + '>Telugu (te)</option><option value="en"' + (s.worker_language === 'en' ? ' selected' : '') + '>English (en)</option></select></label>' +
      '<div id="set-msg" class="fs-13 my-8"></div>' +
      '<button type="submit" class="btn" id="btn-save-settings">Save Settings</button>' +
      '</form></div>' +

            '<div class="card">' +
            '<h2 class="m-0 mb-8 fs-16">UPI Payment ID (PIN Protected)</h2>' +
            '<p class="m-0 mb-10">Current UPI ID: <strong>' + app.esc(s.owner_vpa || '(not set)') + '</strong></p>' +
            '<button type="button" class="btn btn-ghost" id="btn-open-vpa">Change UPI ID</button>' +
            '</div>' +

            '<div class="card">' +
            '<h2 class="m-0 mb-8 fs-16">Owner PIN</h2>' +
            '<p class="m-0 mb-10 meta-sm">Changing your 6-digit PIN signs out all devices.</p>' +
            '<button type="button" class="btn btn-ghost" id="btn-open-pin">Change Owner PIN</button>' +
            '</div>';

        app.el('btn-open-vpa').onclick = function () { openChangeVpaModal(s.owner_vpa, render); };
        app.el('btn-open-pin').onclick = openChangePinModal;
        app.el('form-settings').onsubmit = async function (e) {
            e.preventDefault();
            var f = e.target;
            var btn = app.el('btn-save-settings');
            var msgEl = app.el('set-msg');
            msgEl.textContent = '';
            btn.disabled = true;
            btn.textContent = 'Saving...';

      var r = await app.api('owner.updateSettings', {
        patch: {
          business_name: f.business_name.value.trim(),
          owner_name: f.owner_name.value.trim(),
          whatsapp_number: f.whatsapp_number.value.trim(),
          default_country_code: f.default_country_code.value.trim(),
          invoice_prefix: f.invoice_prefix.value.trim(),
          billing_day: Number(f.billing_day.value),
          reminder_days: f.reminder_days.value.trim(),
          reminder_template: f.reminder_template.value.trim(),
          welcome_template: f.welcome_template.value.trim(),
          first_billing_month: f.first_billing_month.value.trim(),
          logging_started_on: f.logging_started_on.value.trim(),
          photo_retention_days: Number(f.photo_retention_days.value),
          worker_language: f.worker_language.value
        }
      });
      btn.disabled = false;
      btn.textContent = 'Save Settings';
      if (!r.ok) {
        msgEl.style.color = 'var(--bad-ink)';
        msgEl.textContent = app.plainError(r.error);
        return;
      }
      app.state.settings = r.data.settings;
      app.el('side-biz-name').textContent = r.data.settings.business_name || 'Car Wash Owner';
      app.el('top-biz-name').textContent = r.data.settings.business_name || 'Car Wash Owner';
      msgEl.style.color = 'var(--ok-ink)';
      msgEl.textContent = 'Settings saved.';
    };
  }

    global.OwnerSettingsView = { render: render };
})(window);

