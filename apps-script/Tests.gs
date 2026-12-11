/**
 * File: apps-script/Tests.gs
 * Purpose: runAllTests() test runner executed inside the Apps Script editor
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Test-only assertions; never ship test data into production workflows.
 */

function runAllTests() {
  if (getScriptProp('ENV') !== 'test') {
    throw new Error('runAllTests() aborted: Script Property ENV must equal "test".');
  }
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
  var planCacheKey = buildVersionedTableKey(getSheetIdHash_(), 'Plans', getTableCacheVersion_('Plans'));
  var cachedMeta = CacheService.getScriptCache().get(planCacheKey + '_meta');
  var cachedRows = getChunkedFromCache(CacheService.getScriptCache(), planCacheKey);
  assert('readTable_caches_plans', Array.isArray(p1) && Boolean(cachedMeta) && Array.isArray(cachedRows) && cachedRows.length === p1.length);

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

  // 30. Phase 6b (D-49): Formula-safe Sheet writes on free-text columns
  var formulaOk = false;
  var tmpFormulaSs = SpreadsheetApp.create('CW-T30-Formula-' + Date.now());
  try {
    var fSheet = tmpFormulaSs.getSheets()[0];
    fSheet.setName('Customers');
    var cHdr = SCHEMA.Customers;
    fSheet.getRange(1, 1, 1, cHdr.length).setValues([cHdr]);
    applyTextFormatToSheetColumns_(fSheet, 'Customers');
    var dangerous = [
      '=IMPORTXML("http://x","//a")',
      '+1',
      '-1',
      '@SUM(1)',
      '=1+1'
    ];
    for (var fi = 0; fi < dangerous.length; fi++) {
      var rIdx = fi + 2;
      var rawRow = [
        'T' + fi, dangerous[fi], '9000000000', dangerous[fi], 'CAR', 350, '2026-12-01', '', 'Y', '', dangerous[fi], 1
      ];
      var safeRow = rawRow.map(function (val, colIdx) {
        return sanitizeCellForSheet_('Customers', cHdr[colIdx], val);
      });
      applyTextFormatToRange_(fSheet, 'Customers', rIdx, 1);
      fSheet.getRange(rIdx, 1, 1, cHdr.length).setValues([safeRow]);
    }
    SpreadsheetApp.flush();
    formulaOk = true;
    var nameCol = cHdr.indexOf('name') + 1;
    var noteCol = cHdr.indexOf('notes') + 1;
    var priceCol = cHdr.indexOf('custom_price') + 1;
    for (var fc = 0; fc < dangerous.length; fc++) {
      var rn = fc + 2;
      var nameCell = fSheet.getRange(rn, nameCol);
      var noteCell = fSheet.getRange(rn, noteCol);
      var priceCell = fSheet.getRange(rn, priceCol);
      if (nameCell.getFormula() !== '' || String(nameCell.getValue()) !== dangerous[fc]) formulaOk = false;
      if (noteCell.getFormula() !== '' || String(noteCell.getValue()) !== dangerous[fc]) formulaOk = false;
      if (typeof priceCell.getValue() !== 'number' || priceCell.getValue() !== 350) formulaOk = false;
    }
  } finally {
    try { DriveApp.getFileById(tmpFormulaSs.getId()).setTrashed(true); } catch (eTmp) {}
  }
  assert('formula_safe_sheet_writes_d49', formulaOk);

  // 31. Phase 6b (D-50): Router hardening, prototype names, oversize body, minimal doGet
  var gResp = JSON.parse(doGet().getContent());
  var pBadJson = JSON.parse(doPost({ postData: { contents: '{invalid' } }).getContent());
  var pBig = JSON.parse(doPost({ postData: { contents: 'a'.repeat(700005) } }).getContent());
  var pCtor = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'constructor' }) } }).getContent());
  var pProto = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: '__proto__' }) } }).getContent());
  var pToStr = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'toString' }) } }).getContent());
  var pOdd = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: '123bad' }) } }).getContent());
  var pPayloadText = JSON.stringify([pBadJson, pBig, pCtor, pProto, pToStr, pOdd]);
  assert('router_hardening_d50',
    gResp.ok === true && gResp.data && gResp.data.service === 'carwash' && !gResp.data.version &&
    pBadJson.error && pBadJson.error.code === 'BAD_REQUEST' &&
    pBig.error && pBig.error.code === 'BAD_REQUEST' &&
    pCtor.error && pCtor.error.code === 'NOT_ALLOWED' &&
    pProto.error && pProto.error.code === 'NOT_ALLOWED' &&
    pToStr.error && pToStr.error.code === 'NOT_ALLOWED' &&
    pOdd.error && pOdd.error.code === 'BAD_REQUEST' &&
    !/\.gs\b|TypeError|ReferenceError/.test(pPayloadText));

  // 32. Phase 6b (D-48): ownerChangeVpa works from empty VPA (oldMasked === '(not set)')
  var emptyVpaOk = false;
  var origSet = readTable('Settings', { useCache: false })[0];
  if (origSet) {
    var origVpa = String(origSet.owner_vpa || '');
    var origWa = String(origSet.whatsapp_number || '');
    var testActor = { role: 'owner', id: 'OWNER', deviceId: 't32-vpa' };
    try {
      updateRowByKey('Settings', 'owner_slug', origSet.owner_slug, {
        owner_vpa: '',
        whatsapp_number: origWa || '9999999999'
      });
      var vpaRes = ownerChangeVpa(testActor, { pin: '123456', deviceId: 't32-vpa', newVpa: 'test2@example' });
      emptyVpaOk = Boolean(vpaRes && vpaRes.oldMasked === '(not set)' && vpaRes.newMasked);
    } finally {
      updateRowByKey('Settings', 'owner_slug', origSet.owner_slug, {
        owner_vpa: origVpa,
        whatsapp_number: origWa
      });
    }
  }
  assert('change_vpa_from_empty_d48', emptyVpaOk);

  // 33. Phase 6b (D-51): runIntegrityCheck passes cleanly on seeded test Sheet
  var integRes = runIntegrityCheck();
  assert('integrity_check_clean', Boolean(integRes && integRes.errors && integRes.errors.length === 0),
    integRes && integRes.errors ? JSON.stringify(integRes.errors.slice(0, 3)) : '');

  // 34. Phase 6b (D-51): verifyBackup, applyRestore, undoRestore on temporary throwaway copies
  var restoreOk = false;
  var origSheetId = getScriptProp('SHEET_ID');
  var tmpLiveSs = SpreadsheetApp.create('CW-T34-Live-' + Date.now());
  var tmpBakFile = DriveApp.getFileById(tmpLiveSs.getId()).makeCopy('CW-T34-Bak-' + Date.now());
  var tmpBadFile = DriveApp.getFileById(tmpLiveSs.getId()).makeCopy('CW-T34-Bad-' + Date.now());
  try {
    // Minimal 10-tab setup on tmpLiveSs
    var tabsList = Object.keys(SCHEMA);
    tmpLiveSs.getSheets()[0].setName(tabsList[0]);
    for (var ti = 0; ti < tabsList.length; ti++) {
      var sh = tmpLiveSs.getSheetByName(tabsList[ti]) || tmpLiveSs.insertSheet(tabsList[ti]);
      var hdr = SCHEMA[tabsList[ti]];
      sh.getRange(1, 1, 1, hdr.length).setValues([hdr]);
      if (tabsList[ti] === 'Settings') {
        sh.getRange(2, 1, 1, hdr.length).setValues([hdr.map(function (c) { return c === 'owner_slug' ? 't34' : ''; })]);
      }
    }
    SpreadsheetApp.flush();

    var bakSs = SpreadsheetApp.openById(tmpBakFile.getId());
    bakSs.getSheets()[0].setName(tabsList[0]);
    for (var bi = 0; bi < tabsList.length; bi++) {
      var bSh = bakSs.getSheetByName(tabsList[bi]) || bakSs.insertSheet(tabsList[bi]);
      var bHdr = SCHEMA[tabsList[bi]];
      bSh.getRange(1, 1, 1, bHdr.length).setValues([bHdr]);
      if (tabsList[bi] === 'Settings') {
        bSh.getRange(2, 1, 1, bHdr.length).setValues([bHdr.map(function (c) { return c === 'owner_slug' ? 't34' : ''; })]);
      }
    }
    var badSs = SpreadsheetApp.openById(tmpBadFile.getId());
    badSs.getSheets()[0].setName('BrokenOnly');
    SpreadsheetApp.flush();

    setScriptProp('SHEET_ID', tmpLiveSs.getId());
    setScriptProp('RESTORE_SHEET_ID', tmpBakFile.getId());
    var vbOk = verifyBackup();
    setScriptProp('RESTORE_SHEET_ID', tmpBadFile.getId());
    var vbBad = verifyBackup();

    var wrongConfirmBlocked = false;
    setScriptProp('RESTORE_SHEET_ID', tmpBakFile.getId());
    setScriptProp('RESTORE_CONFIRM', 'WRONG');
    try { applyRestore(); } catch (eConf) { wrongConfirmBlocked = true; }

    var badBlocked = false;
    setScriptProp('RESTORE_SHEET_ID', tmpBadFile.getId());
    setScriptProp('RESTORE_CONFIRM', 'RESTORE ' + tmpBadFile.getId().slice(-6));
    try { applyRestore(); } catch (eBad) { badBlocked = true; }

    setScriptProp('RESTORE_SHEET_ID', tmpBakFile.getId());
    setScriptProp('RESTORE_CONFIRM', 'RESTORE ' + tmpBakFile.getId().slice(-6));
    var applied = applyRestore();
    var switchedOk = getScriptProp('SHEET_ID') === tmpBakFile.getId();

    setScriptProp('RESTORE_CONFIRM', 'RESTORE ' + tmpLiveSs.getId().slice(-6));
    var undone = undoRestore();
    var backOk = getScriptProp('SHEET_ID') === tmpLiveSs.getId();

    restoreOk = Boolean(vbOk.ok && !vbBad.ok && wrongConfirmBlocked && badBlocked && applied.ok && switchedOk && undone.ok && backOk);
  } finally {
    if (origSheetId) setScriptProp('SHEET_ID', origSheetId);
    var sp = PropertiesService.getScriptProperties();
    sp.deleteProperty('RESTORE_SHEET_ID');
    sp.deleteProperty('RESTORE_CONFIRM');
    sp.deleteProperty('RESTORE_FORCE');
    sp.deleteProperty('PREVIOUS_SHEET_ID');
    clearAllTableCaches(tmpBakFile.getId());
    try { DriveApp.getFileById(tmpLiveSs.getId()).setTrashed(true); } catch (e1) {}
    try { tmpBakFile.setTrashed(true); } catch (e2) {}
    try { tmpBadFile.setTrashed(true); } catch (e3) {}
  }
  assert('restore_verify_apply_undo_d51', restoreOk);

  // 35. Phase 6b (D-55): goLiveCheck on TEST Sheet never throws & returns NOT READY
  var glRes = goLiveCheck();
  assert('goLiveCheck_not_ready_on_test',
    Boolean(glRes && glRes.ready === false && /^NOT READY: \d+ failures$/.test(glRes.verdict) &&
      glRes.failures.indexOf('env_is_test') !== -1 &&
      glRes.failures.indexOf('sample_customers_present') !== -1));

  // 36. Phase 7 (D-58): logging_started_on settings validation & clear
  var logSetOk = false;
  var curLogSet = readTable('Settings', { useCache: false })[0];
  var origLogStart = curLogSet && curLogSet.logging_started_on ? normalizeYmd_(curLogSet.logging_started_on) : '';
  var testActor36 = { role: 'owner', id: 'OWNER', deviceId: 't36-log' };
  try {
    var badLogRejected = false;
    try { ownerUpdateSettings(testActor36, { patch: { logging_started_on: '2026-13-40' } }); } catch (eLogBad) { badLogRejected = true; }
    var okSetLog = ownerUpdateSettings(testActor36, { patch: { logging_started_on: '2026-12-01' } });
    var okClrLog = ownerUpdateSettings(testActor36, { patch: { logging_started_on: '' } });
    logSetOk = Boolean(badLogRejected && okSetLog && okSetLog.settings && okClrLog && okClrLog.settings && okClrLog.settings.logging_started_on === '');
  } finally {
    if (curLogSet) {
      updateRow('Settings', 'owner_slug', curLogSet.owner_slug, { logging_started_on: origLogStart });
    }
  }
  assert('logging_started_on_settings_d58', logSetOk);

  // 37. Phase 7 (D-59): previewInvoices writes nothing (Invoices and Audit counts unchanged)
  var invBefore37 = ss.getSheetByName('Invoices').getLastRow();
  var audBefore37 = ss.getSheetByName('Audit').getLastRow();
  var pv37 = previewInvoicesForMonth({ role: 'owner', id: 'OWNER', deviceId: 't37-pv' }, '2026-11');
  var invAfter37 = ss.getSheetByName('Invoices').getLastRow();
  var audAfter37 = ss.getSheetByName('Audit').getLastRow();
  assert('previewInvoices_readonly_d59',
    Boolean(pv37 && pv37.totals && typeof pv37.totals.expected_total === 'number' &&
      Array.isArray(pv37.rows) && invBefore37 === invAfter37 && audBefore37 === audAfter37));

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

