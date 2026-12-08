/**
 * File: apps-script/Import.gs
 * Purpose: Owner-only CSV customer+vehicle bulk import (dry-run preview + idempotent commit) (D-43)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Reuses ManageCore validators and Manage.gs buildNewCustomerRecord_; never updates existing customers; no PII in Audit.
 */

function ownerImportDryRun(actor, payload) {
  var rows = Array.isArray(payload && payload.rows) ? payload.rows : [];
  var defaultStartDate = payload && payload.defaultStartDate ? String(payload.defaultStartDate).trim() : '';

  var plans = readTable('Plans', { useCache: false });
  var customers = readTable('Customers', { useCache: false });
  var vehicles = readTable('Vehicles', { useCache: false });
  var settings = readTable('Settings', { useCache: false })[0] || {};

  var res = validateImportBatch({
    rows: rows,
    defaultStartDate: defaultStartDate,
    plans: plans,
    existingCustomers: customers,
    existingVehicles: vehicles,
    settings: settings,
    today: todayIstYmd_()
  });

  return {
    importKey: res.importKey,
    counts: res.counts,
    errors: res.errors,
    warnings: res.warnings,
    preview: res.preview
  };
}

function ownerImportCommit(actor, payload) {
  var rows = Array.isArray(payload && payload.rows) ? payload.rows : [];
  var defaultStartDate = payload && payload.defaultStartDate ? String(payload.defaultStartDate).trim() : '';
  var expectedKey = String((payload && payload.importKey) || '').trim();
  var secrets = requireSecrets_();

  var result = withScriptLock_(function () {
    var plans = readTable('Plans', { useCache: false });
    var customers = readTable('Customers', { useCache: false });
    var vehicles = readTable('Vehicles', { useCache: false });
    var settings = readTable('Settings', { useCache: false })[0] || {};
    var today = todayIstYmd_();

    // Compute canonical batch key first (independent of live Vehicles) so retries match Audit idempotently
    var pureRes = validateImportBatch({
      rows: rows,
      defaultStartDate: defaultStartDate,
      plans: plans,
      existingCustomers: [],
      existingVehicles: [],
      settings: settings,
      today: today
    });

    if (!expectedKey || expectedKey !== pureRes.importKey) {
      throw new AppError_('BAD_REQUEST', 'File changed since preview.', false);
    }

    var auditRows = readTable('Audit', { useCache: false });
    for (var a = 0; a < auditRows.length; a++) {
      if (String(auditRows[a].action) === 'owner.importCommit' && String(auditRows[a].target) === expectedKey) {
        return { duplicate: true, importKey: expectedKey, counts: pureRes.counts };
      }
    }

    var res = validateImportBatch({
      rows: rows,
      defaultStartDate: defaultStartDate,
      plans: plans,
      existingCustomers: customers,
      existingVehicles: vehicles,
      settings: settings,
      today: today
    });

    if (res.errors.length > 0) {
      throw new AppError_('BAD_REQUEST', 'Import failed validation: ' + res.errors[0].message, false);
    }

    var prefix = String(settings.invoice_prefix || 'CW');
    var existingCustIds = customers.map(function (c) { return c.customer_id; });
    var existingVehIds = vehicles.map(function (v) { return v.vehicle_id; });

    var newCustRows = [];
    var newVehRows = [];
    for (var g = 0; g < res.groups.length; g++) {
      var grp = res.groups[g];
      var custId = nextId(prefix, existingCustIds, 3);
      existingCustIds.push(custId);
      newCustRows.push(buildNewCustomerRecord_(grp.customer, custId, secrets));

      for (var v = 0; v < grp.vehicles.length; v++) {
        var vehId = nextId('V', existingVehIds, 3);
        existingVehIds.push(vehId);
        newVehRows.push({
          vehicle_id: vehId,
          customer_id: custId,
          type: grp.vehicles[v].type,
          number_plate: grp.vehicles[v].number_plate,
          model: grp.vehicles[v].model,
          colour: grp.vehicles[v].colour,
          active: 'Y'
        });
      }
    }

    if (newCustRows.length > 0) {
      appendRowsUnlocked_('Customers', newCustRows);
    }
    if (newVehRows.length > 0) {
      appendRowsUnlocked_('Vehicles', newVehRows);
    }

    var auditRow = {
      audit_id: generateId('AUD'),
      at: nowIstString(),
      actor_role: String(actor.role || ''),
      actor_id: String(actor.id || ''),
      action: 'owner.importCommit',
      target: res.importKey,
      detail: buildImportAuditDetail(res.importKey, res.counts),
      device_id: String(actor.deviceId || '')
    };
    appendRowsUnlocked_('Audit', [auditRow]);
    SpreadsheetApp.flush();

    return { duplicate: false, importKey: res.importKey, counts: res.counts };
  });

  return result;
}
