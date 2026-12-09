/**
 * File: apps-script/GoLive.gs
 * Purpose: Editor-only sharing audit (auditSharing) and go-live readiness gate (goLiveCheck) (D-55, S-7..S-11)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: NOT in ROLE_PERMISSIONS; never throw on first failure; emails logged to Logger only, never Sheet or Audit.
 */

var SAMPLE_FIXTURE_NAMES_ = [
  'Ravi Kumar',
  'Lakshmi Devi',
  'Suresh Reddy',
  'Priya Sharma',
  'Kiran Rao',
  'Anitha Naidu'
];
var TEST_OWNER_PINS_ = ['123456', '654321', '000000', '111111'];
var TEST_WORKER_PINS_ = ['1111', '2222', '3333', '4444', '0000', '1234'];

function collectDriveFileEmails_(item) {
  var emails = [];
  try {
    var owner = item.getOwner && item.getOwner();
    if (owner && owner.getEmail()) emails.push(String(owner.getEmail()).toLowerCase().trim());
  } catch (e1) {}
  try {
    var editors = item.getEditors ? item.getEditors() : [];
    for (var i = 0; i < editors.length; i++) {
      var em = editors[i].getEmail && editors[i].getEmail();
      if (em) emails.push(String(em).toLowerCase().trim());
    }
  } catch (e2) {}
  try {
    var viewers = item.getViewers ? item.getViewers() : [];
    for (var j = 0; j < viewers.length; j++) {
      var vem = viewers[j].getEmail && viewers[j].getEmail();
      if (vem) emails.push(String(vem).toLowerCase().trim());
    }
  } catch (e3) {}
  var uniq = {};
  var out = [];
  for (var k = 0; k < emails.length; k++) {
    if (emails[k] && !uniq[emails[k]]) {
      uniq[emails[k]] = true;
      out.push(emails[k]);
    }
  }
  return out;
}

function checkPrivateSharingItem_(label, item, ownerEmail, adminEmail, rows) {
  try {
    var access = item.getSharingAccess();
    var isPriv = (access === DriveApp.Access.PRIVATE);
    var people = collectDriveFileEmails_(item);
    var allowedSet = {};
    if (ownerEmail) allowedSet[ownerEmail] = true;
    if (adminEmail) allowedSet[adminEmail] = true;

    var extra = people.filter(function (em) { return !allowedSet[em]; });
    var hasAdmin = !adminEmail || people.indexOf(adminEmail) !== -1;
    var ok = isPriv && extra.length === 0 && hasAdmin;
    rows.push({
      target: label,
      status: ok ? 'PASS' : 'FAIL',
      detail: 'access=' + String(access) + ', accounts=[' + people.join(', ') + ']' +
        (extra.length ? ' UNEXPECTED=' + extra.join(',') : '') +
        (!hasAdmin ? ' MISSING_ADMIN' : '')
    });
  } catch (err) {
    rows.push({
      target: label,
      status: 'NOT VERIFIED',
      detail: err && err.message ? err.message : String(err)
    });
  }
}

function auditSharing() {
  var rows = [];
  var adminEmail = String(getScriptProp('ADMIN_EMAIL') || '').toLowerCase().trim();
  if (!adminEmail) {
    rows.push({ target: 'ADMIN_EMAIL', status: 'FAIL', detail: 'Script Property ADMIN_EMAIL is missing.' });
  }

  var ownerEmail = '';
  try {
    var ssFile = DriveApp.getFileById(getSS().getId());
    var own = ssFile.getOwner();
    ownerEmail = own && own.getEmail() ? String(own.getEmail()).toLowerCase().trim() : '';
    checkPrivateSharingItem_('Spreadsheet', ssFile, ownerEmail, adminEmail, rows);
  } catch (errSs) {
    rows.push({ target: 'Spreadsheet', status: 'FAIL', detail: errSs && errSs.message ? errSs.message : String(errSs) });
  }

  // Script project file (may throw if Drive API doesn't allow opening bound/standalone script by ID)
  try {
    var scriptFile = DriveApp.getFileById(ScriptApp.getScriptId());
    checkPrivateSharingItem_('AppsScriptProject', scriptFile, ownerEmail, adminEmail, rows);
  } catch (errScr) {
    rows.push({ target: 'AppsScriptProject', status: 'NOT VERIFIED', detail: 'Drive cannot inspect script file directly: ' + (errScr && errScr.message ? errScr.message : String(errScr)) });
  }

  // /CarWash folder + subfolders
  try {
    var cwIter = DriveApp.getRootFolder().getFoldersByName('CarWash');
    if (!cwIter.hasNext()) {
      rows.push({ target: '/CarWash', status: 'FAIL', detail: 'Missing /CarWash folder.' });
    } else {
      var cwFolder = cwIter.next();
      checkPrivateSharingItem_('/CarWash', cwFolder, ownerEmail, adminEmail, rows);
      var subIter = cwFolder.getFolders();
      var photosFolder = null;
      while (subIter.hasNext()) {
        var sub = subIter.next();
        checkPrivateSharingItem_('/CarWash/' + sub.getName(), sub, ownerEmail, adminEmail, rows);
        if (sub.getName() === 'Photos') photosFolder = sub;
        var nestedIter = sub.getFolders();
        while (nestedIter.hasNext()) {
          var nested = nestedIter.next();
          checkPrivateSharingItem_('/CarWash/' + sub.getName() + '/' + nested.getName(), nested, ownerEmail, adminEmail, rows);
        }
      }

      // Sample up to 300 newest photo files in /CarWash/Photos for PRIVATE sharing (S-11)
      if (photosFolder) {
        var sampled = 0;
        var nonPrivateFiles = 0;
        var monthFolders = [];
        var mfIter = photosFolder.getFolders();
        while (mfIter.hasNext()) monthFolders.push(mfIter.next());
        monthFolders.sort(function (a, b) { return String(b.getName()).localeCompare(String(a.getName())); });

        for (var m = 0; m < monthFolders.length && sampled < 300; m++) {
          var fIter = monthFolders[m].getFiles();
          while (fIter.hasNext() && sampled < 300) {
            var pf = fIter.next();
            if (pf.isTrashed()) continue;
            sampled++;
            if (pf.getSharingAccess() !== DriveApp.Access.PRIVATE) {
              nonPrivateFiles++;
            }
          }
        }
        rows.push({
          target: '/CarWash/Photos sample',
          status: nonPrivateFiles === 0 ? 'PASS' : 'FAIL',
          detail: 'sampled=' + sampled + ', non_private=' + nonPrivateFiles
        });
      }
    }
  } catch (errDrive) {
    rows.push({ target: '/CarWash', status: 'FAIL', detail: errDrive && errDrive.message ? errDrive.message : String(errDrive) });
  }

  for (var r = 0; r < rows.length; r++) {
    Logger.log('[auditSharing] ' + rows[r].status + ' | ' + rows[r].target + ' | ' + rows[r].detail);
  }
  return rows;
}

function goLiveCheck() {
  var env = String(getScriptProp('ENV') || '');
  var salt = String(getScriptProp('SALT') || '');
  var signingSecret = String(getScriptProp('SIGNING_SECRET') || '');
  var lastIntegrityAt = String(getScriptProp('LAST_INTEGRITY_AT') || '');
  var lastIntegrityErrorsRaw = getScriptProp('LAST_INTEGRITY_ERRORS');
  var lastIntegrityErrors = lastIntegrityErrorsRaw === null ? 999 : Number(lastIntegrityErrorsRaw);

  var settingsRows = [];
  var workers = [];
  var customers = [];
  var auditRows = [];
  try { settingsRows = readTable('Settings', { useCache: false }); } catch (e1) {}
  try { workers = readTable('Workers', { useCache: false }); } catch (e2) {}
  try { customers = readTable('Customers', { useCache: false }); } catch (e3) {}
  try { auditRows = readTable('Audit', { useCache: false }); } catch (e4) {}

  var s = settingsRows.length ? settingsRows[0] : {};
  var ownerPinHash = String(s.owner_pin_hash || '');
  var ownerPinMatchesTest = false;
  if (salt && ownerPinHash) {
    for (var op = 0; op < TEST_OWNER_PINS_.length; op++) {
      if (constantTimeEqual_(ownerPinHash, hashSecret(salt, 'owner', TEST_OWNER_PINS_[op]))) {
        ownerPinMatchesTest = true;
      }
    }
  }

  var activeWorkerHasTestPin = false;
  if (salt) {
    for (var w = 0; w < workers.length; w++) {
      if (String(workers[w].active) !== 'Y') continue;
      var wHash = String(workers[w].pin_hash || '');
      for (var wp = 0; wp < TEST_WORKER_PINS_.length; wp++) {
        if (wHash && constantTimeEqual_(wHash, hashSecret(salt, 'worker:' + workers[w].worker_id, TEST_WORKER_PINS_[wp]))) {
          activeWorkerHasTestPin = true;
        }
      }
    }
  }

  var hasSampleCustomer = false;
  for (var c = 0; c < customers.length; c++) {
    var nm = String(customers[c].name || '').trim();
    var cid = String(customers[c].customer_id || '').trim();
    if (SAMPLE_FIXTURE_NAMES_.indexOf(nm) !== -1 ||
        nm.indexOf('Second-') === 0 ||
        nm.indexOf('ZZTEST-') === 0 ||
        nm.indexOf('ZZSEC-') === 0 ||
        cid.indexOf('CWT') === 0 ||
        cid.indexOf('VOLTEST-') === 0 ||
        cid.indexOf('PHOTOTEST-') === 0 ||
        (cid.indexOf('SW') === 0 && nm.indexOf('Second-') === 0)) {
      hasSampleCustomer = true;
      break;
    }
  }

  var hasSeedAuditRow = auditRows.some(function (a) { return String(a.action) === 'seed'; });

  var trigNames = {};
  try {
    var trigs = ScriptApp.getProjectTriggers();
    for (var t = 0; t < trigs.length; t++) {
      var fn = trigs[t].getHandlerFunction();
      trigNames[fn] = (trigNames[fn] || 0) + 1;
    }
  } catch (e5) {}
  var hasAllManagedTriggers = (typeof MANAGED_TRIGGERS !== 'undefined' ? MANAGED_TRIGGERS : ['runMonthlyInvoicesJob', 'runPhotoCleanup', 'runWeeklyBackup'])
    .every(function (fnName) { return trigNames[fnName] === 1; });

  var hasBackupFile = false;
  try {
    var cwIter = DriveApp.getRootFolder().getFoldersByName('CarWash');
    if (cwIter.hasNext()) {
      var bkIter = cwIter.next().getFoldersByName('Backups');
      if (bkIter.hasNext()) {
        var fIter = bkIter.next().getFiles();
        while (fIter.hasNext()) {
          if (!fIter.next().isTrashed()) {
            hasBackupFile = true;
            break;
          }
        }
      }
    }
  } catch (e6) {}

  var res = evaluateGoLiveChecks({
    env: env,
    nowMs: Date.now(),
    ownerSlug: String(s.owner_slug || ''),
    businessName: String(s.business_name || ''),
    ownerVpa: String(s.owner_vpa || ''),
    whatsappNumber: String(s.whatsapp_number || ''),
    firstBillingMonth: s.first_billing_month ? normalizeMonth_(s.first_billing_month) : '',
    retentionDays: s.photo_retention_days,
    hasOwnerPinHash: Boolean(ownerPinHash),
    ownerPinMatchesTestPin: ownerPinMatchesTest,
    activeWorkerHasTestPin: activeWorkerHasTestPin,
    hasSampleCustomer: hasSampleCustomer,
    hasSeedAuditRow: hasSeedAuditRow,
    hasAllManagedTriggers: hasAllManagedTriggers,
    lastBackupAt: s.last_backup_at ? normalizeIso_(s.last_backup_at) : '',
    hasBackupFile: hasBackupFile,
    hasSalt: Boolean(salt),
    hasSigningSecret: Boolean(signingSecret),
    lastIntegrityAt: lastIntegrityAt,
    lastIntegrityErrors: lastIntegrityErrors,
    loggingStartedOn: s.logging_started_on ? normalizeYmd_(s.logging_started_on) : '',
    reminderTemplate: String(s.reminder_template || ''),
    welcomeTemplate: String(s.welcome_template || ''),
    workerLanguage: String(s.worker_language || '')
  });

  for (var idx = 0; idx < res.checks.length; idx++) {
    Logger.log('[goLiveCheck] ' + res.checks[idx].status + ' | ' + res.checks[idx].check + ' (' + res.checks[idx].detail + ')');
  }
  Logger.log(res.reminder);
  Logger.log(res.verdict);
  return res;
}
