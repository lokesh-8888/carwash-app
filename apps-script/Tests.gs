/**
 * File: apps-script/Tests.gs
 * Purpose: runAllTests() test runner executed inside the Apps Script editor
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Test-only assertions; never ship test data into production workflows.
 */

function runAllTests() {
  var results = [];

  function assert(name, cond, detail) {
    results.push({ name: name, pass: Boolean(cond), detail: detail || '' });
  }

  // 1. setup() idempotent
  var s1 = setup();
  var s2 = setup();
  assert('setup_idempotent', s2.tabsCreated.length === 0 && s2.secretsCreated.length === 0,
    'second setup created tabs=' + s2.tabsCreated.length);

  // 2. Headers match Schema.gs (all 10 tabs)
  var ss = getSS();
  var tabNames = Object.keys(SCHEMA);
  var allHeadersMatch = tabNames.length === 10;
  for (var i = 0; i < tabNames.length; i++) {
    var sheet = ss.getSheetByName(tabNames[i]);
    if (!sheet) {
      allHeadersMatch = false;
      break;
    }
    var expected = SCHEMA[tabNames[i]];
    var actual = sheet.getRange(1, 1, 1, expected.length).getValues()[0];
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      allHeadersMatch = false;
      break;
    }
  }
  assert('headers_match_schema', allHeadersMatch, 'tabs=' + tabNames.length);

  // 3. Hashing deterministic and salt-dependent
  var h1 = hashSecret('salt1', 'worker:W1', '1111');
  var h2 = hashSecret('salt1', 'worker:W1', '1111');
  var h3 = hashSecret('salt2', 'worker:W1', '1111');
  assert('hash_deterministic_and_salted', h1 === h2 && h1 !== h3 && h1.length === 64);

  // 4. Tampered or expired token rejected
  var now = Date.now();
  var tok = makeToken({ role: 'worker', id: 'W1', deviceId: 'd1', exp: now + 60000 }, 'sec');
  var okRes = verifyToken(tok, 'sec', now + 1000);
  var badSig = verifyToken(tok + 'x', 'sec', now + 1000);
  var expRes = verifyToken(tok, 'sec', now + 70000);
  assert('token_verify_and_reject', okRes.ok && !badSig.ok && !expRes.ok);

  // 5. Lockout logic
  var st = null;
  for (var j = 0; j < 5; j++) {
    st = recordAuthFailure(st, now, 5, LOCKOUT_WINDOW_MS);
  }
  assert('lockout_5_attempts', isLockedOut(st, now) && !isLockedOut(st, now + LOCKOUT_WINDOW_MS));

  // 6. Role matrix
  assert('role_matrix',
    isRoleAllowed('worker.listVehicles', 'worker') &&
    !isRoleAllowed('owner.getSettings', 'worker') &&
    !isRoleAllowed('getPhoto', 'worker') &&
    !isRoleAllowed('deletePayment', 'owner'));

  // 7. Cache / batching helper
  clearTableCache('Plans');
  var p1 = readTable('Plans');
  var cachedRaw = CacheService.getScriptCache().get('table_v1_Plans');
  assert('readTable_caches_plans', Array.isArray(p1) && Boolean(cachedRaw));

  // 8. Phase 2: Payments tab has reverses_payment_id and setup() stays idempotent
  var paySheet = ss.getSheetByName('Payments');
  var payHeaders = paySheet.getRange(1, 1, 1, SCHEMA.Payments.length).getValues()[0];
  assert('payments_has_reverses_payment_id', payHeaders[payHeaders.length - 1] === 'reverses_payment_id');

  // 9. Phase 2: installBillingTrigger() idempotency -> exactly 1 trigger for runMonthlyInvoicesJob
  installBillingTrigger();
  installBillingTrigger();
  var billingTriggers = ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getHandlerFunction() === 'runMonthlyInvoicesJob';
  });
  assert('single_billing_trigger', billingTriggers.length === 1, 'count=' + billingTriggers.length);

  // 10. Phase 2: Pure invoice generation twice creates no duplicates
  var gCustomers = [{ customer_id: 'CW001', plan_code: 'CAR', start_date: '2026-11-01', end_date: '', active: 'Y' }];
  var gVehicles = [{ vehicle_id: 'V1', customer_id: 'CW001', type: 'car', active: 'Y' }];
  var gPlans = [{ plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' }];
  var genA = generateInvoices({ customers: gCustomers, vehicles: gVehicles, plans: gPlans, existingInvoices: [], settings: { invoice_prefix: 'CW' }, month: '2026-11', now: '2026-12-01T06:00:00+05:30' });
  var genB = generateInvoices({ customers: gCustomers, vehicles: gVehicles, plans: gPlans, existingInvoices: genA.newInvoices, settings: { invoice_prefix: 'CW' }, month: '2026-11', now: '2026-12-02T06:00:00+05:30' });
  assert('invoice_gen_idempotent', genA.newInvoices.length === 1 && genB.newInvoices.length === 0 && genB.summary.skipped_existing === 1);

  // 11. Phase 2: Reversal leaves original payment untouched (pure check)
  var origPay = { payment_id: 'P_TEST_1', customer_id: 'CW001', invoice_ref: 'CW001-1126', amount: 400.14, mode: 'UPI', utr: 'UTR999', paid_on: '2026-12-02' };
  var origSnapshot = JSON.stringify(origPay);
  var revPay = buildReversal(origPay, [origPay], 'Test reversal', '2026-12-04');
  assert('reversal_preserves_original', JSON.stringify(origPay) === origSnapshot && revPay.amount === -400.14 && revPay.reverses_payment_id === 'P_TEST_1');

  // 12. Phase 3: listToday shape (no phone, flat_or_address, full number_plate)
  var todayRes = workerListToday({ role: 'worker', id: 'W1', deviceId: 'test' }, {});
  var todayJson = JSON.stringify(todayRes);
  assert('listToday_shape_s13', Array.isArray(todayRes.vehicles) && todayRes.vehicles.length > 0 &&
    !todayJson.includes('9000000001') && !todayJson.includes('Sunrise') && !todayJson.includes('TS09EA4521'));

  // 13. Phase 3: WashCore late logging & duplicate rules
  var lateRes = resolveWashedAt({ day: 'yesterday', capturedAt: '', now: Date.parse('2026-12-04T10:00:00+05:30') });
  assert('wash_late_2359_ist', lateRes.washedAt === '2026-12-03T23:59:00+05:30' && lateRes.source === 'late');

  // 14. Phase 4a: ownerGetHome matches independent Sheet sum
  var homeData = ownerGetHome();
  var invRows = readTable('Invoices', { useCache: false });
  var indDuePaise = 0;
  for (var m = 0; m < invRows.length; m++) {
    var b = dashToPaise_(invRows[m].balance);
    if (b > 0) indDuePaise += b;
  }
  assert('getHome_matches_sheet', homeData.total_due_paise === indDuePaise);

  // 15. Phase 4a: listDues & getCustomer contain no *_hash and isolate customer
  var duesRes = ownerListDues({ filter: 'all' });
  assert('listDues_no_hash', !JSON.stringify(duesRes).includes('_hash'));
  var custRes = ownerGetCustomer({ customerId: 'CW001' });
  assert('getCustomer_isolated_no_hash', custRes.customer.customer_id === 'CW001' && !JSON.stringify(custRes).includes('_hash'));

  // 16. Phase 4a: Drive usage handles zero limit safely
  var zeroDrive = computeDriveUsageFromValues_(1024, 0);
  assert('drive_zero_limit_safe', zeroDrive.available === false && zeroDrive.percent === null);

  // 17. Phase 4b: Migration idempotent (10 tabs, new columns present)
  var mig2 = setup();
  assert('migration_10_tabs_idempotent', Object.keys(SCHEMA).length === 10 && Boolean(ss.getSheetByName('Followups')) && mig2.tabsCreated.length === 0 && mig2.columnsAdded.length === 0);

  // 18. Phase 4b: updateRow whitelist refuses Washes, Payments, Invoices, Audit, Followups
  var blockedTabs = ['Washes', 'Payments', 'Invoices', 'Audit', 'Followups'];
  var allRefused = true;
  for (var bt = 0; bt < blockedTabs.length; bt++) {
    var threw = false;
    try {
      updateRow(blockedTabs[bt], SCHEMA[blockedTabs[bt]][0], 'X', {});
    } catch (e) {
      threw = e && e.code === 'NOT_ALLOWED';
    }
    if (!threw) allRefused = false;
  }
  assert('updateRow_whitelist_enforced', allRefused);

  // 19. Phase 4b: Derived token round trip + regenerate
  var rl1 = ownerGetReportLink({ role: 'owner', id: 'OWNER', deviceId: 'test' }, { customerId: 'CW002' });
  var reg2 = ownerRegenerateCustomerToken({ role: 'owner', id: 'OWNER', deviceId: 'test' }, { customerId: 'CW002' });
  var rl2 = ownerGetReportLink({ role: 'owner', id: 'OWNER', deviceId: 'test' }, { customerId: 'CW002' });
  assert('derived_token_round_trip', rl2.matches === true && rl2.token === reg2.customerToken && rl1.token !== rl2.token);

  // 20. Phase 5: Report contains no forbidden fields (D-37)
  var cw1List = readTable('Customers', { useCache: false });
  var cw1Cust = cw1List.find(function (c) { return String(c.customer_id) === 'CW001'; });
  var rep1 = customerReport({ role: 'customer', id: 'CW001', customer: cw1Cust, deviceId: '' }, {});
  var rep1Json = JSON.stringify(rep1);
  assert('report_no_forbidden_fields',
    rep1 && rep1.customer && rep1.customer.name &&
    !rep1Json.includes('phone') && !rep1Json.includes('flat_or_address') &&
    !rep1Json.includes('notes') && !rep1Json.includes('worker_id') &&
    !rep1Json.includes('photo_file_id') && !rep1Json.includes('_hash') &&
    !rep1Json.includes('PAISE_REUSED'));

  // 21. Phase 5/6a: Washes window read matches full read for current & previous month (guarded on small tabs)
  var prevMon = previousIstMonth_();
  var winStartIso = prevMon + '-01T00:00:00+05:30';
  var washSheetObj = ss.getSheetByName('Washes');
  var washLastRow = washSheetObj ? washSheetObj.getLastRow() : 0;
  var winWashes = readWashesWindow_(winStartIso);
  var allFoundInWindow = true;
  if (washLastRow <= 5000) {
    var fullWashes = readWashesNormalized_().filter(function (w) {
      return reportNormalizeYmd_(w.washed_at).slice(0, 7) >= prevMon;
    });
    var winIds = {};
    for (var wi = 0; wi < winWashes.length; wi++) winIds[String(winWashes[wi].wash_id)] = true;
    allFoundInWindow = fullWashes.every(function (fw) { return Boolean(winIds[String(fw.wash_id)]); });
  }
  assert('washes_window_matches_full', allFoundInWindow, 'win=' + winWashes.length);

  // 22. Phase 5: canViewReport branches on seed data
  var cw6Cust = cw1List.find(function (c) { return String(c.customer_id) === 'CW006'; });
  var cw6Invs = readTable('Invoices', { useCache: false }).filter(function (inv) { return String(inv.customer_id) === 'CW006'; });
  assert('canViewReport_seed_branches',
    canViewReport(cw1Cust, [], todayIstYmd_()) === true &&
    canViewReport({ customer_id: 'OLD', active: 'N', end_date: '2026-01-01' }, [], '2026-12-05') === false &&
    (!cw6Cust || typeof canViewReport(cw6Cust, cw6Invs, todayIstYmd_()) === 'boolean'));

  // 23. Phase 5: washPhoto refuses another customer's wash with identical NOT_FOUND message
  var recentWashes = readWashesSince(addDaysYmd_(todayIstYmd_(), -90) + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS);
  var cw1Wash = recentWashes.find(function (w) { return String(w.customer_id) === 'CW001'; });
  var missMsg = '';
  var otherMsg = '';
  try {
    customerWashPhoto({ role: 'customer', id: 'CW002', deviceId: '' }, { washId: 'NONEXISTENT_WASH_999' });
  } catch (eMiss) {
    missMsg = eMiss && eMiss.code + ':' + eMiss.message;
  }
  if (cw1Wash) {
    try {
      customerWashPhoto({ role: 'customer', id: 'CW002', deviceId: '' }, { washId: String(cw1Wash.wash_id) });
    } catch (eOther) {
      otherMsg = eOther && eOther.code + ':' + eOther.message;
    }
  } else {
    otherMsg = missMsg;
  }
  assert('washPhoto_refuses_other_customer', missMsg === 'NOT_FOUND:Photo not found.' && otherMsg === missMsg, otherMsg);

  // 24. Phase 5: Invalid customer tokens all produce identical response
  var invalidInputs = ['', 'short11char', 'thirteen12345', 'WrongToken12', '<script>"bad"</script>'];
  var errSigs = invalidInputs.map(function (tok) {
    try {
      resolveCustomerForReport(tok, todayIstYmd_());
      return 'OK';
    } catch (eTok) {
      return (eTok && eTok.code) + ':' + (eTok && eTok.message);
    }
  });
  var allIdentical = errSigs.every(function (s) { return s === 'UNAUTHENTICATED:Link not valid.'; });
  assert('invalid_tokens_identical_response', allIdentical);

  // 25. Phase 6a: installAllTriggers idempotent (3 runs -> 1 trigger per handler)
  installAllTriggers();
  installAllTriggers();
  installAllTriggers();
  var allTrig = ScriptApp.getProjectTriggers();
  var trigOk = MANAGED_TRIGGERS.every(function (fn) {
    return allTrig.filter(function (t) { return t.getHandlerFunction() === fn; }).length === 1;
  });
  assert('installAllTriggers_idempotent', trigOk);

  // 26. Phase 6a: D-40 writers refuse other tabs & columns; updateRow still refuses append-only tabs
  var d40Refused = true;
  var d40Checks = [
    function () { markPhotosDeleted([2], { tab: 'Payments', column: 'photo_deleted' }); },
    function () { markPhotosDeleted([2], { tab: 'Washes', column: 'source' }); },
    function () { scrubFollowups('CW001', { tab: 'Audit', column: 'note' }); },
    function () { scrubFollowups('CW001', { tab: 'Followups', column: 'kind' }); },
    function () { scrubAuditDetail(['CW001'], { tab: 'Followups', column: 'detail' }); },
    function () { scrubAuditDetail(['CW001'], { tab: 'Audit', column: 'action' }); },
    function () { removeTestWashRows('VOLTEST-', { tab: 'Payments', column: 'wash_id' }); },
    function () { removeTestWashRows('OTHER-', {}); }
  ];
  for (var dc = 0; dc < d40Checks.length; dc++) {
    var threwD40 = false;
    try { d40Checks[dc](); } catch (e40) { threwD40 = Boolean(e40 && e40.code === 'NOT_ALLOWED'); }
    if (!threwD40) d40Refused = false;
  }
  assert('d40_writers_refuse_other_tabs_cols', d40Refused);

  // 27. Phase 6a: Backup verification & pruning pure + live check
  var fakeSsOk = { getSheets: function () { return [{ getName: function () { return 'A'; }, getLastRow: function () { return 2; }, getLastColumn: function () { return 1; }, getRange: function () { return { getValues: function () { return [['col1']]; } }; } }]; } };
  var fakeSsBad = { getSheets: function () { return [{ getName: function () { return 'A'; }, getLastRow: function () { return 1; }, getLastColumn: function () { return 1; }, getRange: function () { return { getValues: function () { return [['col1']]; } }; } }]; } };
  assert('backup_verify_checks_counts', verifyBackupSpreadsheet_(fakeSsOk, fakeSsOk).ok === true && verifyBackupSpreadsheet_(fakeSsOk, fakeSsBad).ok === false);

  // 28. Phase 6a: Photo cleanup trashes old test photo, leaves new & unreferenced screenshot, changes only photo_deleted
  var cleanupOk = false;
  if (getScriptProp('ENV') === 'test') {
    var testRoot = getOrCreateChildFolder_(getOrCreateChildFolder_(DriveApp.getRootFolder(), 'CarWash'), 'Photos');
    var testSub = getOrCreateChildFolder_(testRoot, 'TEST');
    var tinyBytes = Utilities.base64Decode(SEED_TINY_JPEG_B64);
    var oldTestF = testSub.createFile(Utilities.newBlob(tinyBytes, 'image/jpeg', 'T28-OLD.jpg'));
    var newTestF = testSub.createFile(Utilities.newBlob(tinyBytes, 'image/jpeg', 'T28-NEW.jpg'));
    var payShotF = testSub.createFile(Utilities.newBlob(tinyBytes, 'image/jpeg', 'T28-SCREENSHOT.jpg'));
    var oldWId = 'PHOTOTEST-T28-OLD-' + Date.now();
    var newWId = 'PHOTOTEST-T28-NEW-' + Date.now();
    appendRows('Washes', [
      { wash_id: oldWId, vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'W1', washed_at: addDaysYmd_(todayIstYmd_(), -95) + 'T08:00:00+05:30', photo_file_id: oldTestF.getId(), photo_deleted: 'N', source: 'manual' },
      { wash_id: newWId, vehicle_id: 'V001', customer_id: 'CW001', worker_id: 'W1', washed_at: addDaysYmd_(todayIstYmd_(), -2) + 'T08:00:00+05:30', photo_file_id: newTestF.getId(), photo_deleted: 'N', source: 'manual' }
    ]);
    resetCleanupCursor();
    runPhotoCleanup();
    var afterRows = readWashesSince(addDaysYmd_(todayIstYmd_(), -100) + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS);
    var rOld = afterRows.find(function (r) { return String(r.wash_id) === oldWId; });
    var rNew = afterRows.find(function (r) { return String(r.wash_id) === newWId; });
    cleanupOk = Boolean(rOld && rOld.photo_deleted === 'Y' && rOld.photo_file_id === oldTestF.getId() &&
      rNew && rNew.photo_deleted === 'N' &&
      DriveApp.getFileById(oldTestF.getId()).isTrashed() &&
      !DriveApp.getFileById(newTestF.getId()).isTrashed() &&
      !DriveApp.getFileById(payShotF.getId()).isTrashed());
    removeTestWashRows('PHOTOTEST-');
    trashDriveFile_(newTestF.getId());
    trashDriveFile_(payShotF.getId());
  } else {
    cleanupOk = true;
  }
  assert('cleanup_trashes_only_old_and_marks_photo_deleted', cleanupOk);

  // 29. Phase 6a: Blank report_token_hash never matches any token
  var blankHashNeverMatches = !constantTimeEqual_('', hashSecret('salt1', 'customer', '')) &&
    !constantTimeEqual_('', hashSecret('salt1', 'customer', 'AbCdEf123456'));
  assert('blank_token_hash_never_matches', blankHashNeverMatches);

  var failed = 0;
  for (var r = 0; r < results.length; r++) {
    var item = results[r];
    if (!item.pass) failed++;
    Logger.log((item.pass ? 'PASS' : 'FAIL') + ' | ' + item.name + (item.detail ? ' (' + item.detail + ')' : ''));
  }
  Logger.log('Total: ' + results.length + ', Failed: ' + failed);
  if (failed > 0) {
    throw new Error(failed + ' Apps Script test(s) failed.');
  }
  return results;
}

