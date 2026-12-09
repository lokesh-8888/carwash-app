/**
 * File: apps-script/Setup.gs
 * Purpose: setup() & setupOwnerPin() for blank-Sheet creation, headers, plain-text formatting, folders, secrets, defaults, and triggers (CFG-2, D-48, D-49)
 * Owning phase: Phase 1 / Phase 6a / Phase 6b (v0.0.7)
 * Rule: Idempotent; sets ENV=prod only if unset; never overwrites existing secrets or owner PIN without explicit reset flag.
 */

var SETUP_SLUG_RE_ = /^[a-z0-9-]{2,40}$/;

function setup() {
  var t0 = Date.now();
  var initialBiz = String(getScriptProp('INITIAL_BUSINESS_NAME') || '').trim();
  var initialSlug = String(getScriptProp('INITIAL_SLUG') || '').trim();
  if (initialSlug && !SETUP_SLUG_RE_.test(initialSlug)) {
    throw new Error('INITIAL_SLUG must match ^[a-z0-9-]{2,40}$.');
  }

  if (!getScriptProp('ENV')) {
    setScriptProp('ENV', 'prod');
  }

  var sheetCreatedUrl = '';
  if (!getScriptProp('SHEET_ID')) {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      setScriptProp('SHEET_ID', active.getId());
    } else {
      var createdSs = SpreadsheetApp.create('CarWash - ' + (initialBiz || 'New owner'));
      setScriptProp('SHEET_ID', createdSs.getId());
      sheetCreatedUrl = createdSs.getUrl();
      Logger.log('Created new Spreadsheet: ' + sheetCreatedUrl);
    }
  }

  var ss = getSS();
  var summary = {
    tabsCreated: [],
    tabsSkipped: [],
    columnsAdded: [],
    foldersCreated: [],
    secretsCreated: [],
    defaultsSeeded: [],
    triggersInstalled: [],
    sheetUrl: sheetCreatedUrl || ss.getUrl(),
    elapsedSeconds: 0
  };

  var tabNames = Object.keys(SCHEMA);
  for (var i = 0; i < tabNames.length; i++) {
    var name = tabNames[i];
    var headers = SCHEMA[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      summary.tabsCreated.push(name);
    } else {
      if (sheet.getLastRow() === 0) {
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      } else {
        // D-11: append any missing schema columns at the end of existing tabs without touching data
        var lastCol = Math.max(sheet.getLastColumn(), 1);
        var existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
        var missing = [];
        for (var h = 0; h < headers.length; h++) {
          if (existingHeaders.indexOf(headers[h]) === -1) {
            missing.push(headers[h]);
          }
        }
        if (missing.length > 0) {
          sheet.getRange(1, existingHeaders.length + 1, 1, missing.length).setValues([missing]);
          summary.columnsAdded.push(name + ':' + missing.join(','));
        }
      }
      if (sheet.getFrozenRows() < 1) {
        sheet.setFrozenRows(1);
      }
      summary.tabsSkipped.push(name);
    }
    // D-49: ensure free-text columns carry plain-text '@' format
    applyTextFormatToSheetColumns_(sheet, name);
  }

  // Create /CarWash/Photos and /CarWash/Backups in Drive
  var carWashFolder = ensureFolder_(DriveApp.getRootFolder(), 'CarWash', summary.foldersCreated);
  ensureFolder_(carWashFolder, 'Photos', summary.foldersCreated);
  ensureFolder_(carWashFolder, 'Backups', summary.foldersCreated);

  // Generate SALT and SIGNING_SECRET if missing (never overwrite)
  if (getOrCreateSecretProp('SALT').created) {
    summary.secretsCreated.push('SALT');
  }
  if (getOrCreateSecretProp('SIGNING_SECRET').created) {
    summary.secretsCreated.push('SIGNING_SECRET');
  }

  // Default Settings row if empty, or backfill blank defaults (including INITIAL_SLUG / INITIAL_BUSINESS_NAME only when blank)
  var existingSettings = readTable('Settings', { useCache: false });
  if (existingSettings.length === 0) {
    appendRows('Settings', [{
      business_name: initialBiz || 'Your Car Wash',
      logo_url: '',
      owner_slug: initialSlug || 'test1',
      owner_name: '',
      owner_vpa: '',
      whatsapp_number: '',
      owner_pin_hash: '',
      invoice_prefix: 'CW',
      billing_day: 1,
      reminder_days: '5,10,20',
      reminder_template: DEFAULT_REMINDER_TEMPLATE,
      worker_language: 'te',
      photo_retention_days: 90,
      last_backup_at: '',
      default_country_code: '91',
      welcome_template: DEFAULT_WELCOME_TEMPLATE,
      first_billing_month: '',
      logging_started_on: ''
    }]);
    summary.defaultsSeeded.push('Settings');
  } else {
    var curSet = existingSettings[0];
    var patchSet = {};
    if (initialBiz && !String(curSet.business_name || '').trim()) patchSet.business_name = initialBiz;
    if (initialSlug && !String(curSet.owner_slug || '').trim()) patchSet.owner_slug = initialSlug;
    if (!String(curSet.default_country_code || '').trim()) patchSet.default_country_code = '91';
    if (!String(curSet.reminder_days || '').trim()) patchSet.reminder_days = '5,10,20';
    if (!String(curSet.reminder_template || '').trim()) patchSet.reminder_template = DEFAULT_REMINDER_TEMPLATE;
    if (!String(curSet.welcome_template || '').trim()) patchSet.welcome_template = DEFAULT_WELCOME_TEMPLATE;
    if (Object.keys(patchSet).length > 0) {
      updateRow('Settings', 'owner_slug', curSet.owner_slug, patchSet);
    }
  }

  // Default Plans if empty
  if (readTable('Plans', { useCache: false }).length === 0) {
    appendRows('Plans', [
      { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
      { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' },
      { plan_code: 'BIKE', label: '1 Bike', price: '', active: 'N' }
    ]);
    summary.defaultsSeeded.push('Plans');
  }

  summary.triggersInstalled = installAllTriggers();
  summary.elapsedSeconds = Number(((Date.now() - t0) / 1000).toFixed(2));

  Logger.log('setup() summary (' + summary.elapsedSeconds + 's): ' + JSON.stringify(summary));
  return summary;
}

/**
 * Editor-only helper to set the owner's first 6-digit PIN safely (D-48). NOT in ROLE_PERMISSIONS.
 * Reads Script Properties INITIAL_OWNER_PIN and optional OWNER_PIN_RESET ('yes').
 */
function setupOwnerPin() {
  var props = PropertiesService.getScriptProperties();
  var pin = String(props.getProperty('INITIAL_OWNER_PIN') || '').trim();
  if (!/^\d{6}$/.test(pin)) {
    throw new Error('Script Property INITIAL_OWNER_PIN must be a 6-digit PIN.');
  }
  if (isWeakPin(pin) || (getScriptProp('ENV') !== 'test' && pin === '123456')) {
    throw new Error('Refusing weak INITIAL_OWNER_PIN. Choose a non-trivial 6-digit PIN.');
  }

  var secrets = requireSecrets_();
  var settingsRows = readTable('Settings', { useCache: false });
  if (!settingsRows.length) {
    throw new Error('Settings row missing. Run setup() first.');
  }
  var cur = settingsRows[0];
  var resetFlag = String(props.getProperty('OWNER_PIN_RESET') || '').trim();
  if (String(cur.owner_pin_hash || '').trim() && resetFlag !== 'yes') {
    throw new Error('owner_pin_hash already exists. Set OWNER_PIN_RESET=yes to overwrite.');
  }

  var newHash = hashSecret(secrets.salt, 'owner', pin);
  updateRowByKey('Settings', 'owner_slug', cur.owner_slug, { owner_pin_hash: newHash });
  props.setProperty('OWNER_PIN_CHANGED_AT', nowIsoString());
  props.deleteProperty('INITIAL_OWNER_PIN');
  if (resetFlag) {
    props.deleteProperty('OWNER_PIN_RESET');
  }
  logAudit('system', 'EDITOR', 'setupOwnerPin', String(cur.owner_slug || 'OWNER'), 'Owner PIN configured', '');
  Logger.log('setupOwnerPin(): configured owner PIN for slug ' + cur.owner_slug);
  return { ok: true, slug: cur.owner_slug };
}

function ensureFolder_(parent, name, createdList) {
  var iter = parent.getFoldersByName(name);
  if (iter.hasNext()) {
    return iter.next();
  }
  var folder = parent.createFolder(name);
  createdList.push(name);
  return folder;
}
