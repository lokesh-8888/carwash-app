/**
 * File: apps-script/Setup.gs
 * Purpose: setup() to initialize tabs, headers, Drive folders, secrets, and defaults on a blank Sheet (CFG-2)
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Idempotent; installs managed time triggers via installAllTriggers(); never overwrites existing secrets or data.
 */

function setup() {
  if (!getScriptProp('SHEET_ID')) {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      setScriptProp('SHEET_ID', active.getId());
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
    triggersInstalled: []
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

  // Default Settings row if empty, or backfill blank Phase 4b defaults
  var existingSettings = readTable('Settings', { useCache: false });
  if (existingSettings.length === 0) {
    appendRows('Settings', [{
      business_name: 'Your Car Wash',
      logo_url: '',
      owner_slug: 'test1',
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
      first_billing_month: ''
    }]);
    summary.defaultsSeeded.push('Settings');
  } else {
    var curSet = existingSettings[0];
    var patchSet = {};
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

  Logger.log('setup() summary: ' + JSON.stringify(summary));
  return summary;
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

