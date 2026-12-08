/**
 * File: apps-script/Seed.gs
 * Purpose: seedTestData() for populating Section 7 sample data in test environment only
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Runs ONLY when Script Property ENV === "test"; never commit generated tokens.
 */

function seedTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('seedTestData() aborted: Script Property ENV must equal "test".');
  }

  setup();
  var secrets = requireSecrets_();

  // 1. Set test owner PIN (123456)
  var settings = readTable('Settings', { useCache: false });
  if (settings.length > 0 && !settings[0].owner_pin_hash) {
    updateRowByKey('Settings', 'owner_slug', settings[0].owner_slug, {
      owner_pin_hash: hashSecret(secrets.salt, 'owner', '123456')
    });
  }

  // 2. Seed Section 7 Customers (idempotent) + generate one-time plain tokens
  var existingCustomers = readTable('Customers', { useCache: false });
  var existingCustIds = {};
  for (var i = 0; i < existingCustomers.length; i++) {
    existingCustIds[String(existingCustomers[i].customer_id)] = true;
  }

  var sampleCustomers = [
    { customer_id: 'CW001', name: 'Ravi Kumar', phone: '9000000001', flat_or_address: 'A-101 Sunrise Apts', plan_code: 'CAR', custom_price: '', start_date: '2026-11-01', end_date: '', active: 'Y', notes: 'TEST' },
    { customer_id: 'CW002', name: 'Lakshmi Devi', phone: '9000000002', flat_or_address: 'A-204 Sunrise Apts', plan_code: 'CAR_BIKE', custom_price: '', start_date: '2026-11-01', end_date: '', active: 'Y', notes: 'TEST' },
    { customer_id: 'CW003', name: 'Suresh Reddy', phone: '9000000003', flat_or_address: 'B-305 Sunrise Apts', plan_code: 'CAR', custom_price: 350, start_date: '2026-11-01', end_date: '', active: 'Y', notes: 'TEST' },
    { customer_id: 'CW004', name: 'Priya Sharma', phone: '9000000004', flat_or_address: 'B-102 Sunrise Apts', plan_code: 'CAR', custom_price: '', start_date: '2026-11-16', end_date: '', active: 'Y', notes: 'TEST' },
    { customer_id: 'CW005', name: 'Kiran Rao', phone: '9000000005', flat_or_address: 'C-401 Sunrise Apts', plan_code: 'CAR', custom_price: '', start_date: '2026-11-01', end_date: '', active: 'Y', notes: 'TEST' },
    { customer_id: 'CW006', name: 'Anitha Naidu', phone: '9000000006', flat_or_address: 'C-210 Sunrise Apts', plan_code: 'CAR_BIKE', custom_price: '', start_date: '2026-10-01', end_date: '2026-11-30', active: 'N', notes: 'TEST' }
  ];

  var toInsertCustomers = [];
  var plainTokens = [];
  for (var c = 0; c < sampleCustomers.length; c++) {
    var cust = sampleCustomers[c];
    if (!existingCustIds[cust.customer_id]) {
      var plain = newCustomerToken(uuidRandomBytes_);
      cust.report_token_hash = hashSecret(secrets.salt, 'customer', plain);
      toInsertCustomers.push(cust);
      plainTokens.push(cust.customer_id + ': ' + plain);
    }
  }
  if (toInsertCustomers.length > 0) {
    appendRows('Customers', toInsertCustomers);
  }

  // 3. Seed Section 7 Vehicles
  var existingVehicles = readTable('Vehicles', { useCache: false });
  var existingVehIds = {};
  for (var v = 0; v < existingVehicles.length; v++) {
    existingVehIds[String(existingVehicles[v].vehicle_id)] = true;
  }

  var sampleVehicles = [
    { vehicle_id: 'V001', customer_id: 'CW001', type: 'car', number_plate: 'TS09EA4521', model: 'Swift', colour: 'White', active: 'Y' },
    { vehicle_id: 'V002', customer_id: 'CW002', type: 'car', number_plate: 'TS08FB1190', model: 'Creta', colour: 'Grey', active: 'Y' },
    { vehicle_id: 'V003', customer_id: 'CW002', type: 'bike', number_plate: 'TS08GC7734', model: 'Activa', colour: 'Black', active: 'Y' },
    { vehicle_id: 'V004', customer_id: 'CW003', type: 'car', number_plate: 'AP39CD2208', model: 'i20', colour: 'Red', active: 'Y' },
    { vehicle_id: 'V005', customer_id: 'CW004', type: 'car', number_plate: 'TS07HJ6612', model: 'Nexon', colour: 'Blue', active: 'Y' },
    { vehicle_id: 'V006', customer_id: 'CW005', type: 'car', number_plate: 'TS10KK3301', model: 'Innova', colour: 'Silver', active: 'Y' },
    { vehicle_id: 'V007', customer_id: 'CW005', type: 'car', number_plate: 'TS10KL3302', model: 'Baleno', colour: 'White', active: 'Y' },
    { vehicle_id: 'V008', customer_id: 'CW006', type: 'car', number_plate: 'TS09MN8890', model: 'City', colour: 'Black', active: 'Y' },
    { vehicle_id: 'V009', customer_id: 'CW006', type: 'bike', number_plate: 'TS09MP8891', model: 'Pulsar', colour: 'Blue', active: 'Y' }
  ];
  var toInsertVehicles = sampleVehicles.filter(function (veh) {
    return !existingVehIds[veh.vehicle_id];
  });
  if (toInsertVehicles.length > 0) {
    appendRows('Vehicles', toInsertVehicles);
  }

  // 4. Seed Section 7 Workers (TEST ONLY PINs 1111/2222/3333)
  var existingWorkers = readTable('Workers', { useCache: false });
  var existingWorkerIds = {};
  for (var w = 0; w < existingWorkers.length; w++) {
    existingWorkerIds[String(existingWorkers[w].worker_id)] = true;
  }
  var sampleWorkers = [
    { worker_id: 'W1', name: 'Ramesh', phone: '', pin: '1111', active: 'Y' },
    { worker_id: 'W2', name: 'Venkat', phone: '', pin: '2222', active: 'Y' },
    { worker_id: 'W3', name: 'Srinu', phone: '', pin: '3333', active: 'Y' }
  ];
  var toInsertWorkers = [];
  for (var k = 0; k < sampleWorkers.length; k++) {
    var wk = sampleWorkers[k];
    if (!existingWorkerIds[wk.worker_id]) {
      toInsertWorkers.push({
        worker_id: wk.worker_id,
        name: wk.name,
        phone: wk.phone,
        pin_hash: hashSecret(secrets.salt, 'worker:' + wk.worker_id, wk.pin),
        active: wk.active
      });
    }
  }
  if (toInsertWorkers.length > 0) {
    appendRows('Workers', toInsertWorkers);
  }

  // 5. Seed TEST Washes rows with fake photo_file_id values for getPhoto scoping tests (column-only scan, no full-tab read)
  var washSheet = getSS().getSheetByName('Washes');
  var existingWashIds = {};
  if (washSheet && washSheet.getLastRow() >= 2) {
    var idCol = washSheet.getRange(2, 1, washSheet.getLastRow() - 1, 1).getValues();
    for (var x = 0; x < idCol.length; x++) {
      existingWashIds[String(idCol[x][0])] = true;
    }
  }
  var sampleWashes = [
    { wash_id: 'TEST_WASH_1', vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'W1', washed_at: '2026-10-01T08:00:00+05:30', photo_file_id: 'TEST_PHOTO_CW001', photo_deleted: 'N', source: 'app' },
    { wash_id: 'TEST_WASH_2', vehicle_id: 'V002', customer_id: 'CW002', worker_id: 'W1', washed_at: '2026-10-01T08:05:00+05:30', photo_file_id: 'TEST_PHOTO_CW002', photo_deleted: 'N', source: 'manual' }
  ];
  var toInsertWashes = sampleWashes.filter(function (ws) {
    return !existingWashIds[ws.wash_id];
  });
  if (toInsertWashes.length > 0) {
    appendRows('Washes', toInsertWashes);
  }

  if (plainTokens.length > 0) {
    Logger.log('=== COPY PLAIN CUSTOMER TOKENS TO private/ NOW (SHOWN ONCE) ===\n' + plainTokens.join('\n'));
  } else {
    Logger.log('seedTestData(): all sample rows already existed.');
  }
}

/**
 * WARNING: Editor-only test helper. NEVER run against a real owner's Sheet!
 * Clears all data rows (preserving headers) in Invoices and Payments so the
 * golden-set end-to-end test can be re-run cleanly.
 */
function resetBillingTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('resetBillingTestData() aborted: Script Property ENV must equal "test".');
  }
  withScriptLock_(function () {
    var ss = getSS();
    var tabs = ['Invoices', 'Payments'];
    for (var i = 0; i < tabs.length; i++) {
      var sheet = ss.getSheetByName(tabs[i]);
      if (sheet && sheet.getLastRow() > 1) {
        sheet.deleteRows(2, sheet.getLastRow() - 1);
      }
    }
  });
  logAudit('system', 'EDITOR', 'resetBillingTestData', 'Invoices,Payments', 'Cleared test billing rows', '');
  Logger.log('resetBillingTestData(): cleared Invoices and Payments data rows.');
}

/**
 * WARNING: Editor-only test helper. NEVER run against a real owner's Sheet!
 * Clears all Washes data rows and re-inserts the 2 Phase 1 TEST_WASH rows
 * (dated 2026-10-01 so they are never today or yesterday).
 */
function resetWashTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('resetWashTestData() aborted: Script Property ENV must equal "test".');
  }
  withScriptLock_(function () {
    var ss = getSS();
    var sheet = ss.getSheetByName('Washes');
    if (sheet && sheet.getLastRow() > 1) {
      sheet.deleteRows(2, sheet.getLastRow() - 1);
    }
  });
  appendRows('Washes', [
    { wash_id: 'TEST_WASH_1', vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'W1', washed_at: '2026-10-01T08:00:00+05:30', photo_file_id: 'TEST_PHOTO_CW001', photo_deleted: 'N', source: 'app' },
    { wash_id: 'TEST_WASH_2', vehicle_id: 'V002', customer_id: 'CW002', worker_id: 'W1', washed_at: '2026-10-01T08:05:00+05:30', photo_file_id: 'TEST_PHOTO_CW002', photo_deleted: 'N', source: 'manual' }
  ]);
  logAudit('system', 'EDITOR', 'resetWashTestData', 'Washes', 'Reset test wash rows', '');
  Logger.log('resetWashTestData(): reset Washes to 2 older TEST_WASH rows.');
}

var SEED_TINY_JPEG_B64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

/**
 * WARNING: Editor-only test helper. NEVER run against a real owner's Sheet!
 * Appends 150,000 VOLTEST- rows spread across the last 330 days in 10,000-row chunks (resumable).
 */
function seedWashVolumeTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('seedWashVolumeTestData() aborted: Script Property ENV must equal "test".');
  }
  var totalTarget = 150000;
  var chunkSize = 10000;
  var t0 = Date.now();
  var offset = parseInt(getScriptProp('VOLTEST_SEED_OFFSET') || '0', 10);
  if (!isFinite(offset) || offset < 0) offset = 0;

  var todayYmd = todayIstYmd_();
  var headers = SCHEMA.Washes;
  var vehIds = ['V001', 'V002', 'V003', 'V004', 'V005'];
  var custIds = ['CW001', 'CW002', 'CW002', 'CW003', 'CW004'];
  var workerIds = ['W1', 'W2', 'W3'];

  while (offset < totalTarget && (Date.now() - t0) < 240000) {
    var count = Math.min(chunkSize, totalTarget - offset);
    var matrix = new Array(count);
    for (var i = 0; i < count; i++) {
      var idx = offset + i;
      var daysAgo = 330 - Math.floor((idx * 330) / totalTarget);
      var dayYmd = addDaysYmd_(todayYmd, -daysAgo);
      var vIdx = idx % vehIds.length;
      var isOld = daysAgo > 90;
      matrix[i] = [
        'VOLTEST-' + idx,
        vehIds[vIdx],
        custIds[vIdx],
        workerIds[idx % workerIds.length],
        dayYmd + 'T07:30:00+05:30',
        isOld ? 'FAKE_VOL_OLD' : 'FAKE_VOL_NEW',
        isOld ? 'Y' : 'N',
        'app'
      ];
    }
    withScriptLock_(function () {
      var sheet = getSS().getSheetByName('Washes');
      var startRow = Math.max(sheet.getLastRow() + 1, 2);
      sheet.getRange(startRow, 1, matrix.length, headers.length).setValues(matrix);
      SpreadsheetApp.flush();
    });
    offset += count;
    setScriptProp('VOLTEST_SEED_OFFSET', String(offset));
  }

  if (offset >= totalTarget) {
    PropertiesService.getScriptProperties().deleteProperty('VOLTEST_SEED_OFFSET');
    Logger.log('seedWashVolumeTestData(): done (150,000 rows).');
    return { done: true, seeded: offset };
  }
  Logger.log('seedWashVolumeTestData(): progress ' + offset + '/' + totalTarget + '. Re-run to continue.');
  return { done: false, seeded: offset };
}

/**
 * WARNING: Editor-only test helper. NEVER run against a real owner's Sheet!
 * Removes VOLTEST- rows in chunks (resumable).
 */
function removeWashVolumeTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('removeWashVolumeTestData() aborted: Script Property ENV must equal "test".');
  }
  var res = removeTestWashRows('VOLTEST-');
  Logger.log('removeWashVolumeTestData(): deleted=' + res.deletedCount + ', status=' + (res.remaining ? 'run again to continue' : 'done'));
  return res;
}

/**
 * WARNING: Editor-only test helper. NEVER run against a real owner's Sheet!
 * Creates 10 tiny valid JPEGs in /CarWash/Photos/TEST and 10 PHOTOTEST- rows (5 old 91-100d, 5 new 1-5d).
 */
function seedBackdatedPhotoTestData() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('seedBackdatedPhotoTestData() aborted: Script Property ENV must equal "test".');
  }
  setup();
  var root = DriveApp.getRootFolder();
  var cwFolder = getOrCreateChildFolder_(root, 'CarWash');
  var photosFolder = getOrCreateChildFolder_(cwFolder, 'Photos');
  var testFolder = getOrCreateChildFolder_(photosFolder, 'TEST');
  var bytes = Utilities.base64Decode(SEED_TINY_JPEG_B64);

  var todayYmd = todayIstYmd_();
  var oldIds = [];
  var newIds = [];
  var rows = [];

  for (var i = 1; i <= 5; i++) {
    var oldFile = testFolder.createFile(Utilities.newBlob(bytes, 'image/jpeg', 'PHOTOTEST-OLD-' + i + '.jpg'));
    oldFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    oldIds.push(oldFile.getId());
    rows.push({
      wash_id: 'PHOTOTEST-OLD-' + i,
      vehicle_id: 'V001',
      customer_id: 'CW001',
      worker_id: 'W1',
      washed_at: addDaysYmd_(todayYmd, -(90 + i * 2)) + 'T08:00:00+05:30',
      photo_file_id: oldFile.getId(),
      photo_deleted: 'N',
      source: 'manual'
    });
  }

  for (var j = 1; j <= 5; j++) {
    var newFile = testFolder.createFile(Utilities.newBlob(bytes, 'image/jpeg', 'PHOTOTEST-NEW-' + j + '.jpg'));
    newFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    newIds.push(newFile.getId());
    rows.push({
      wash_id: 'PHOTOTEST-NEW-' + j,
      vehicle_id: 'V001',
      customer_id: 'CW001',
      worker_id: 'W1',
      washed_at: addDaysYmd_(todayYmd, -j) + 'T08:00:00+05:30',
      photo_file_id: newFile.getId(),
      photo_deleted: 'N',
      source: 'manual'
    });
  }

  appendRows('Washes', rows);
  Logger.log('PHOTOTEST_OLD_IDS=' + oldIds.join(','));
  Logger.log('PHOTOTEST_NEW_IDS=' + newIds.join(','));
  return { oldIds: oldIds, newIds: newIds };
}

/**
 * WARNING: Editor-only test helper. NEVER run against a real owner's Sheet!
 */
function removePhotoTestRows() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('removePhotoTestRows() aborted: Script Property ENV must equal "test".');
  }
  return removeTestWashRows('PHOTOTEST-');
}

