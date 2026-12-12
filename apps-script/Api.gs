/**
 * File: apps-script/Api.gs
 * Purpose: Action router and single permission table
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Nothing is reachable unless listed in ROLE_PERMISSIONS; enforce role checks before dispatching (S-10).
 */

function dispatchAction(payload) {
  var action;
  try {
    action = validateApiAction(payload && payload.action);
  } catch (err) {
    rethrowCoreError_(err);
  }

  if (!Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, action)) {
    throw new AppError_('NOT_ALLOWED', 'Not allowed.', false);
  }

  var allowedRoles = ROLE_PERMISSIONS[action];
  var actor = authenticateRequest(payload, allowedRoles);

  if (!isRoleAllowed(action, actor.role)) {
    throw new AppError_('NOT_ALLOWED', 'Not allowed.', false);
  }

  switch (action) {
    case 'ping':
      return { serverTimeIst: nowIstString(), version: VERSION };
    case 'echo':
      return { echo: payload };
    case 'login.worker':
      return loginWorker(payload);
    case 'login.owner':
      return loginOwner(payload);
    case 'session.whoami':
      return { role: actor.role, id: actor.id };
    case 'worker.listVehicles':
      return handleWorkerListVehicles_();
    case 'worker.listToday':
      return workerListToday(actor, payload);
    case 'worker.logWash':
      return workerLogWash(actor, payload);
    case 'worker.myCount':
      return workerMyCount(actor);
    case 'owner.getSettings':
      return handleOwnerGetSettings_();
    case 'owner.bootstrap':
      return ownerBootstrap();
    case 'owner.getCustomerBundle':
      return ownerGetCustomerBundle(actor, payload);
    case 'owner.listCustomers':
      return handleOwnerListCustomers_();
    case 'owner.listWorkers':
      return handleOwnerListWorkers_();
    case 'owner.changePin':
      return ownerChangePin(actor, payload);
    case 'owner.regenerateCustomerToken':
      return ownerRegenerateCustomerToken(actor, payload);
    case 'owner.deactivateWorker':
      return ownerDeactivateWorker(actor, payload);
    case 'customer.report':
      return customerReport(actor, payload);
    case 'customer.washPhoto':
      return customerWashPhoto(actor, payload);
    case 'uploadPhoto':
      return handleUploadPhoto(actor, payload);
    case 'getPhoto':
      return handleGetPhoto(actor, payload);
    case 'owner.previewInvoices':
      return previewInvoicesForMonth(actor, payload.month);
    case 'owner.runInvoices':
      return runInvoicesForMonth(actor, payload.month);
    case 'owner.listInvoices':
      return ownerListInvoices(payload);
    case 'owner.getInvoice':
      return ownerGetInvoice(payload);
    case 'owner.updateInvoiceAmount':
      return ownerUpdateInvoiceAmount(actor, payload);
    case 'owner.markInvoiceSent':
      return ownerMarkInvoiceSent(actor, payload);
    case 'owner.recordPayment':
      return ownerRecordPayment(actor, payload);
    case 'owner.reversePayment':
      return ownerReversePayment(actor, payload);
    case 'owner.listPayments':
      return ownerListPayments(payload);
    case 'owner.getHome':
      return ownerGetHome();
    case 'owner.listDues':
      return ownerListDues(payload);
    case 'owner.getCustomer':
      return ownerGetCustomer(payload);
    case 'owner.listCustomerDirectory':
      return ownerListCustomerDirectory();
    case 'owner.createCustomer':
      return ownerCreateCustomer(actor, payload);
    case 'owner.updateCustomer':
      return ownerUpdateCustomer(actor, payload);
    case 'owner.stopCustomer':
      return ownerStopCustomer(actor, payload);
    case 'owner.reactivateCustomer':
      return ownerReactivateCustomer(actor, payload);
    case 'owner.addVehicle':
      return ownerAddVehicle(actor, payload);
    case 'owner.updateVehicle':
      return ownerUpdateVehicle(actor, payload);
    case 'owner.deactivateVehicle':
      return ownerDeactivateVehicle(actor, payload);
    case 'owner.reactivateVehicle':
      return ownerReactivateVehicle(actor, payload);
    case 'owner.listPlans':
      return ownerListPlans();
    case 'owner.createPlan':
      return ownerCreatePlan(actor, payload);
    case 'owner.updatePlan':
      return ownerUpdatePlan(actor, payload);
    case 'owner.createWorker':
      return ownerCreateWorker(actor, payload);
    case 'owner.resetWorkerPin':
      return ownerResetWorkerPin(actor, payload);
    case 'owner.reactivateWorker':
      return ownerReactivateWorker(actor, payload);
    case 'owner.workerWashCounts':
      return ownerWorkerWashCounts(payload);
    case 'owner.updateSettings':
      return ownerUpdateSettings(actor, payload);
    case 'owner.changeVpa':
      return ownerChangeVpa(actor, payload);
    case 'owner.getReportLink':
      return ownerGetReportLink(actor, payload);
    case 'owner.addFollowup':
      return ownerAddFollowup(actor, payload);
    case 'owner.completeFollowup':
      return ownerCompleteFollowup(actor, payload);
    case 'owner.listFollowups':
      return ownerListFollowups();
    case 'owner.getReminderQueue':
      return ownerGetReminderQueue();
    case 'owner.buildReminder':
      return ownerBuildReminder(actor, payload);
    case 'owner.logReminder':
      return ownerLogReminder(actor, payload);
    case 'owner.customerNotes':
      return ownerCustomerNotes(payload);
    case 'owner.exportMonth':
      return ownerExportMonth(payload);
    case 'owner.importDryRun':
      return ownerImportDryRun(actor, payload);
    case 'owner.importCommit':
      return ownerImportCommit(actor, payload);
    case 'owner.getWelcomeQueue':
      return ownerGetWelcomeQueue();
    case 'owner.buildWelcome':
      return ownerBuildWelcome(actor, payload);
    case 'owner.logWelcome':
      return ownerLogWelcome(actor, payload);
    default:
      throw new AppError_('NOT_ALLOWED', 'Not allowed.', false);
  }
}

function handleWorkerListVehicles_() {
  var customers = readTable('Customers');
  var activeCustomerNames = {};
  for (var i = 0; i < customers.length; i++) {
    var c = customers[i];
    if (String(c.active) === 'Y') {
      activeCustomerNames[String(c.customer_id)] = String(c.name || '');
    }
  }

  var vehicles = readTable('Vehicles');
  var list = [];
  for (var j = 0; j < vehicles.length; j++) {
    var v = vehicles[j];
    var cid = String(v.customer_id);
    if (String(v.active) === 'Y' && Object.prototype.hasOwnProperty.call(activeCustomerNames, cid)) {
      var plate = String(v.number_plate || '');
      list.push({
        vehicle_id: String(v.vehicle_id),
        type: String(v.type),
        plate_last4: plate.slice(-4),
        customer_display_name: activeCustomerNames[cid]
      });
    }
  }
  return { vehicles: list };
}

function stripHashFields_(row) {
  var out = {};
  var keys = Object.keys(row);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (!/_hash$/i.test(k)) {
      out[k] = row[k];
    }
  }
  return out;
}

function handleOwnerGetSettings_() {
  var rows = readTable('Settings');
  if (!rows.length) return { settings: null };
  var s = stripHashFields_(rows[0]);
  if (s.first_billing_month) s.first_billing_month = normalizeMonth_(s.first_billing_month);
  if (s.logging_started_on) s.logging_started_on = normalizeYmd_(s.logging_started_on);
  return { settings: s };
}

function handleOwnerListCustomers_() {
  var rows = readTable('Customers');
  return { customers: rows.map(stripHashFields_) };
}

function handleOwnerListWorkers_() {
  var rows = readTable('Workers');
  return { workers: rows.map(stripHashFields_) };
}

