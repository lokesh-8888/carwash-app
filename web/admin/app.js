/**
 * File: web/admin/app.js
 * Purpose: Zero-touch multi-owner admin console (memory-only ADMIN_SECRET, zero storage).
 */

(function (global) {
  'use strict';

  var adminSecret = '';

  function el(id) {
    return document.getElementById(id);
  }

  function showMsg(text, isOk) {
    var box = el('msg');
    box.textContent = text;
    box.className = 'alert ' + (isOk ? 'alert-ok' : 'alert-err');
  }

  function clearMsg() {
    el('msg').className = 'alert hidden';
    el('msg').textContent = '';
  }

  function defaultMonth() {
    var d = new Date(Date.now() + 330 * 60 * 1000);
    var y = d.getUTCFullYear();
    var m = d.getUTCMonth() + 1;
    return y + '-' + (m < 10 ? '0' + m : String(m));
  }

  function renderOwners(owners) {
    var host = el('owners-list');
    host.textContent = '';
    if (!owners || owners.length === 0) {
      var empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No owners yet.';
      host.appendChild(empty);
      return;
    }
    var origin = window.location.origin;
    owners.forEach(function (o) {
      var item = document.createElement('div');
      item.className = 'owner-item';

      var left = document.createElement('div');
      var title = document.createElement('strong');
      title.textContent = o.business_name + ' (' + o.owner_slug + ')';
      var meta = document.createElement('div');
      meta.className = 'owner-meta';
      meta.textContent = o.owner_name + ' · Prefix ' + o.invoice_prefix + ' · ' + (o.whatsapp_number || 'No WA') + ' · ' + (o.owner_vpa || 'No UPI') + ' · ' + o.env;
      left.appendChild(title);
      left.appendChild(meta);

      var links = document.createElement('div');
      links.className = 'owner-links';
      var ownerA = document.createElement('a');
      ownerA.href = origin + '/owner/?o=' + encodeURIComponent(o.owner_slug);
      ownerA.target = '_blank';
      ownerA.rel = 'noopener';
      ownerA.textContent = 'Owner Portal';
      var workerA = document.createElement('a');
      workerA.href = origin + '/worker/?o=' + encodeURIComponent(o.owner_slug);
      workerA.target = '_blank';
      workerA.rel = 'noopener';
      workerA.textContent = 'Worker App';
      links.appendChild(ownerA);
      links.appendChild(workerA);

      item.appendChild(left);
      item.appendChild(links);
      host.appendChild(item);
    });
  }

  async function loadOwners() {
    var res = await global.CarWashApi.call('admin.listOwners', { adminSecret: adminSecret });
    if (!res.ok) {
      showMsg((res.error && res.error.message) || 'Could not load owners.', false);
      return false;
    }
    renderOwners(res.data.owners || []);
    return true;
  }

  function showCreated(owner) {
    var box = el('created-box');
    box.textContent = '';
    var origin = window.location.origin;
    var ownerUrl = origin + '/owner/?o=' + encodeURIComponent(owner.owner_slug);
    var workerUrl = origin + '/worker/?o=' + encodeURIComponent(owner.owner_slug);

    var p1 = document.createElement('div');
    p1.textContent = 'Created ' + owner.business_name + ' (' + owner.owner_slug + '). Share these links:';
    var p2 = document.createElement('div');
    p2.textContent = 'Owner: ';
    var a1 = document.createElement('a');
    a1.href = ownerUrl;
    a1.target = '_blank';
    a1.rel = 'noopener';
    a1.textContent = ownerUrl;
    p2.appendChild(a1);

    var p3 = document.createElement('div');
    p3.textContent = 'Worker: ';
    var a2 = document.createElement('a');
    a2.href = workerUrl;
    a2.target = '_blank';
    a2.rel = 'noopener';
    a2.textContent = workerUrl;
    p3.appendChild(a2);

    box.appendChild(p1);
    box.appendChild(p2);
    box.appendChild(p3);
    box.classList.remove('hidden');
  }

  function lock() {
    adminSecret = '';
    el('admin-secret').value = '';
    el('admin-panel').classList.add('hidden');
    el('btn-signout').classList.add('hidden');
    el('auth-card').classList.remove('hidden');
    el('created-box').classList.add('hidden');
    clearMsg();
  }

  function init() {
    el('f-month').value = defaultMonth();

    el('auth-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      clearMsg();
      var btn = el('btn-unlock');
      btn.disabled = true;
      adminSecret = el('admin-secret').value.trim();
      var ok = await loadOwners();
      btn.disabled = false;
      if (!ok) {
        adminSecret = '';
        return;
      }
      el('auth-card').classList.add('hidden');
      el('admin-panel').classList.remove('hidden');
      el('btn-signout').classList.remove('hidden');
    });

    el('btn-signout').addEventListener('click', lock);
    el('btn-reload').addEventListener('click', function () {
      clearMsg();
      loadOwners();
    });

    el('btn-backup').addEventListener('click', async function () {
      clearMsg();
      var btn = el('btn-backup');
      btn.disabled = true;
      btn.textContent = 'Exporting...';
      var res = await global.CarWashApi.call('admin.exportBackup', { adminSecret: adminSecret });
      btn.disabled = false;
      btn.textContent = 'Download Backup';
      if (!res.ok) {
        showMsg((res.error && res.error.message) || 'Backup failed.', false);
        return;
      }
      var ymd = String(res.data.exported_at || '').slice(0, 10) || 'backup';
      var blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'carwash-d1-backup-' + ymd + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showMsg('Backup downloaded and last_backup_at updated.', true);
    });

    el('create-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      clearMsg();
      var btn = el('btn-create');
      btn.disabled = true;
      btn.textContent = 'Creating...';
      var res = await global.CarWashApi.call('admin.createOwner', {
        adminSecret: adminSecret,
        ownerSlug: el('f-slug').value.trim().toLowerCase(),
        businessName: el('f-biz').value.trim(),
        ownerName: el('f-owner').value.trim(),
        pin: el('f-pin').value.trim(),
        whatsappNumber: el('f-wa').value.trim(),
        ownerVpa: el('f-vpa').value.trim(),
        invoicePrefix: el('f-prefix').value.trim().toUpperCase(),
        firstBillingMonth: el('f-month').value.trim(),
        carPrice: Number(el('f-car').value),
        bikePrice: Number(el('f-bike').value),
        comboPrice: Number(el('f-combo').value),
        workerLanguage: el('f-lang').value,
        env: 'prod'
      });
      btn.disabled = false;
      btn.textContent = 'Create Owner';
      if (!res.ok) {
        showMsg((res.error && res.error.message) || 'Could not create owner.', false);
        return;
      }
      showMsg('Owner created successfully — ready to use immediately.', true);
      showCreated(res.data.owner);
      el('create-form').reset();
      el('f-month').value = defaultMonth();
      el('f-prefix').value = 'CW';
      el('f-car').value = '400';
      el('f-bike').value = '150';
      el('f-combo').value = '500';
      loadOwners();
    });
  }

  init();
})(window);
