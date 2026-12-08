# Phase 6a Completion Report — Retention, Backups, Import & Go-Live Ops (`v0.0.7-a`)

**Branch:** `phase-6a` (branched from `v0.0.6`)  
**Version:** `0.0.7-a` ([VERSION](../VERSION), [Code.gs](../apps-script/Code.gs))  
**Date:** 2026-12-08  
**Out of Scope (confirmed untouched/deferred):** Yearly archiving (`Archive.gs` deferred `D-41`), logo display (`D-38` deferred), full `S-1..S-17` audit, restore test, and second-owner setup test (Phase 6b), automatic WhatsApp sending, DPDP web UI, git tag `v0.0.7-a`, `clasp push`.

---

## 1. Phase 6a Requirements & Design Decisions Coverage

| ID | Area | Implementation | Status |
| :--- | :--- | :--- | :--- |
| **N-2** | 90-day photo cleanup | `RetentionCore.gs` (`selectCleanupCandidates`, `advanceCursor`, `validateCursor`, `isRowSettled`), `Retention.gs` (`runPhotoCleanup`, `resetCleanupCursor`, 500-file batches in 4.5-min budget via `CLEANUP_CURSOR`), `Photos.gs` (`handleGetPhoto` age + `photo_deleted` + `isTrashed()` refusal), `web/shared/lang/en.json` & `docs/legal/dpdp-notice-draft.md` updated to 90-day removal + up to 30-day Drive Trash | Implemented; live Drive test manual |
| **N-3 / N-4** | Triggers & 150k-row scalability | `Triggers.gs` (`installAllTriggers` idempotent: 02:00 `runPhotoCleanup`, Sun 03:00 `runWeeklyBackup`, 05:00 `runMonthlyInvoicesJob`), `Sheet.gs` (`readWashesSince`), `Dashboard.gs` (`widenWindowPlan` `[45, 120, 400]`), `Seed.gs` (`seedWashVolumeTestData`, `removeWashVolumeTestData`) | Implemented; live 150k benchmark manual |
| **N-6** | Verified weekly backup | `Backup.gs` (`runWeeklyBackup`, `verifyBackupSpreadsheet_`), `RetentionCore.gs` (`pruneBackups(..., 8)`, `backupStale`), updates `Settings.last_backup_at` only after verification | Implemented; live Drive copy manual |
| **N-7 / D-43** | Bulk customer + vehicle CSV onboarding | `ImportCore.gs` (`parseImportDate`, `computeImportKey`, `validateImportBatch`, `buildImportAuditDetail`), `Import.gs` (`ownerImportDryRun`, `ownerImportCommit` with `Audit` idempotency and zero PII), `Manage.gs` (`buildNewCustomerRecord_`), `web/owner/views/import.js`, `tests/fixtures/import-sample.csv`, `import-bad.csv` | Implemented; browser/API test manual |
| **N-10 / D-46** | Ops health monitoring | `Dashboard.gs` (`ownerGetHome` `ops` block), `RetentionCore.gs` (`backupStale` >10d, `cleanupStale` >3d), `web/owner/views/home.js` ops warning banners & quiet status card, `docs/handover/admin-runbook.md` | Implemented; UI/live check manual |
| **BR-6 / D-44** | Welcome links + custom template | `Schema.gs` (`Settings.welcome_template`, `FOLLOWUP_KINDS`), `ManageCore.gs` (`validateWelcomeTemplate`, `DEFAULT_WELCOME_TEMPLATE`), `ImportCore.gs` (`buildWelcomeMessage`), `Followups.gs` (`ownerGetWelcomeQueue`, `ownerBuildWelcome`, `ownerLogWelcome`), `web/owner/views/import.js` | Implemented; browser/API test manual |
| **BR-7 / D-34** | Report access & photo removal parity | `Photos.gs` (`handleGetPhoto`, `findWashByPhotoFileId_` column-only scan) and `Dashboard.gs` (`customerWashPhoto` via `RetentionCore.widenWindowPlan`) return identical `NOT_FOUND` when trashed, `photo_deleted = 'Y'`, or expired | Implemented; live photo test manual |
| **BR-12 / D-45** | `first_billing_month` guard | `Schema.gs` (`Settings.first_billing_month`), `ManageCore.gs` (`validateFirstBillingMonth`, `validateSettingsPatch`), `Invoices.gs` (`runInvoicesForMonth` check), `Triggers.gs` (`runMonthlyInvoicesJob` guard), `web/owner/views/settings.js`, `web/owner/views/invoices.js` (`min` attribute) | Implemented; API/browser test manual |
| **S-5 / D-40** | System-only append-only exceptions | `Retention.gs` (`markPhotosDeleted` on `Washes.photo_deleted`, `scrubFollowups` on `Followups.note`, `scrubAuditDetail` on `Audit.detail`, `removeTestWashRows` on `Washes.wash_id` when `ENV === 'test'`); guarded by `assertD40Target_`; none in `ROLE_PERMISSIONS`; `Sheet.gs` `updateRow` unchanged | Implemented + unit/review verified |
| **S-8** | Private backups & no token leaks | `Backup.gs` stores copies inside private Drive `/CarWash/Backups/`; `Api.gs` & `AuthCore.gs` omit all editor/retention/seed actions; `Import.gs` excludes CSV PII from `Audit`; `scripts/api-tests-ops.js` asserts zero `*_hash` leaks | Implemented + code reviewed |
| **D-32** | DPDP customer erasure | `RetentionCore.gs` (`confirmTextMatches`, `buildErasePlan`), `Retention.gs` (`eraseDryRun`, `eraseExecute` via Script Properties `ERASE_CUSTOMER_ID`, `ERASE_CONFIRM`, `ERASE_ALLOW_OPEN_BALANCE`; anonymises PII, deletes photos, keeps financial rows keyed by `customer_id`); `docs/handover/admin-runbook.md` Section 7 | Implemented (pending legal sign-off); editor run manual |

---

## 2. Changed `Washes` Call Sites (Windowed Reads / Column Scans, `D-41`)

All production `Washes` reads now avoid full-tab `readTable('Washes')` / `getDataRange()`:

| File & Function | Change Applied | Window / Scan Strategy |
| :--- | :--- | :--- |
| [Sheet.gs](../apps-script/Sheet.gs) `readWashesSince` | New windowed reader | Scans only column 5 (`washed_at`) and uses `ReportCore.findWindowStartRow` with `marginMs` (default 3 days) before `getRange(startRow, 1, rowCount, numCols)`. |
| [Report.gs](../apps-script/Report.gs) `readWashesWindow_` | Replaced custom slice | Delegates directly to `readWashesSince(windowStartIso, DEFAULT_WINDOW_MARGIN_MS)`. |
| [Washes.gs](../apps-script/Washes.gs) `workerListToday`, `workerMyCount`, `workerLogWash` | Switched from full `readWashesNormalized_` | `workerListToday` / `workerMyCount` read `[dayIstStr - 3d .. now]`; `workerLogWash` reads `[today - 14d - 3d .. now]` inside `withScriptLock_` + added `SpreadsheetApp.flush()` immediately after `setValues` to prevent concurrent duplicate misses. |
| [Dashboard.gs](../apps-script/Dashboard.gs) `countWashesTodayIst_`, `ownerGetCustomer` | Switched from full `Washes` read | `countWashesTodayIst_` reads today's window; `ownerGetCustomer` uses `widenWindowPlan()` (`[45, 120, 400]` days). |
| [Manage.gs](../apps-script/Manage.gs) `ownerWorkerWashCounts` | Switched from full `readWashesNormalized_` | Calls `readWashesSince(fromDay + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS)`. |
| [Photos.gs](../apps-script/Photos.gs) `handleGetPhoto` / `findWashByPhotoFileId_` | Column-only backward scan | Scans column 6 (`photo_file_id`) bottom-up and fetches only the matching row, checking `photo_deleted`, `photoState`, and `file.isTrashed()`. |
| [Retention.gs](../apps-script/Retention.gs) `runPhotoCleanup`, `loadEraseContext_`, `eraseExecute` | Chunked column scans | `runPhotoCleanup` scans `5000`-row chunks from `CLEANUP_CURSOR`; `loadEraseContext_` & `eraseExecute` chunk-scan `customer_id` (`25000`-row blocks) and fetch/mark only matching rows. |
| [Seed.gs](../apps-script/Seed.gs) `seedTestData`, `removeTestWashRows` | Column-only `wash_id` scan | Reads column 1 (`wash_id`) instead of full `readTable('Washes')`. |
| [Tests.gs](../apps-script/Tests.gs) Test 21 & Test 23 | Size-guarded / windowed | Test 21 guards full-tab comparison with `washLastRow <= 5000`; Test 23 uses `readWashesSince` (90 days). (`readWashesNormalized_` remains only for the guarded `<= 5000` check in Test 21.) |

---

## 3. Minimal Edits to Existing Files

- [apps-script/Code.gs](../apps-script/Code.gs) & [VERSION](../VERSION): bumped version to `'0.0.7-a'`.
- [apps-script/Schema.gs](../apps-script/Schema.gs): appended `'welcome_template'` and `'first_billing_month'` at end of `SCHEMA.Settings`; added `FOLLOWUP_KINDS` (`note`, `followup_done`, `reminder`, `welcome`).
- [apps-script/Setup.gs](../apps-script/Setup.gs): updated header comment; seeded default `welcome_template` (only when blank) and `first_billing_month: ''`; replaced `installBillingTrigger()` with `installAllTriggers()`.
- [apps-script/ManageCore.gs](../apps-script/ManageCore.gs): added `ALLOWED_WELCOME_PLACEHOLDERS`, `DEFAULT_WELCOME_TEMPLATE`, `validateWelcomeTemplate`, `validateFirstBillingMonth`; updated `validateSettingsPatch` and `deriveFollowups` (`kind !== 'welcome'`).
- [apps-script/Manage.gs](../apps-script/Manage.gs): extracted `buildNewCustomerRecord_` (shared with `Import.gs`); updated `ownerWorkerWashCounts` to `readWashesSince`; passed `todayIstYmd_()` into `validateSettingsPatch`.
- [apps-script/Sheet.gs](../apps-script/Sheet.gs): added `readWashesSince(sinceIso, marginMs)`.
- [apps-script/Report.gs](../apps-script/Report.gs): simplified `readWashesWindow_` to call `readWashesSince`.
- [apps-script/Washes.gs](../apps-script/Washes.gs): switched worker actions to `readWashesSince` + added `SpreadsheetApp.flush()` in `workerLogWash` lock.
- [apps-script/Dashboard.gs](../apps-script/Dashboard.gs): switched `countWashesTodayIst_` and `ownerGetCustomer` to windowed reads; added `ops` telemetry block to `ownerGetHome`.
- [apps-script/Photos.gs](../apps-script/Photos.gs): added `findWashByPhotoFileId_` and `handleGetPhoto` retention/trash/age refusal checks.
- [apps-script/Invoices.gs](../apps-script/Invoices.gs): enforced `Settings.first_billing_month` guard in `runInvoicesForMonth`.
- [apps-script/Followups.gs](../apps-script/Followups.gs): added `ownerGetWelcomeQueue`, `ownerBuildWelcome`, `ownerLogWelcome`.
- [apps-script/AuthCore.gs](../apps-script/AuthCore.gs) & [apps-script/Api.gs](../apps-script/Api.gs): registered `owner.importDryRun`, `owner.importCommit`, `owner.getWelcomeQueue`, `owner.buildWelcome`, `owner.logWelcome` for `'owner'` role only.
- [apps-script/Archive.gs](../apps-script/Archive.gs): updated header comment only (`DEFERRED to v1.1 (D-41)`).
- [apps-script/Seed.gs](../apps-script/Seed.gs): converted `seedTestData` `Washes` check to column-only scan; added `seedWashVolumeTestData`, `removeWashVolumeTestData`, `seedBackdatedPhotoTestData`, `removePhotoTestRows` (all `ENV === 'test'` guarded).
- [apps-script/Tests.gs](../apps-script/Tests.gs): guarded Test 21 (`washLastRow <= 5000`), switched Test 23 to `readWashesSince`, and added Tests 25–29 (`installAllTriggers_idempotent`, `d40_writers_refuse_other_tabs_cols`, `backup_verify_checks_counts`, `cleanup_trashes_only_old_and_marks_photo_deleted`, `blank_token_hash_never_matches`).
- [web/owner/index.html](../web/owner/index.html): added `Import` nav link (`#import`) and `<script src="/owner/views/import.js">`.
- [web/owner/app.js](../web/owner/app.js): added `#import` / `#welcome` routes and More tiles; repaired broken merge around `renderRoute()` / `init()` so `node --check` passes cleanly.
- [web/owner/views/home.js](../web/owner/views/home.js): rendered `ops` warning banners (with inline SVG icon) and compact `ops` status card.
- [web/owner/views/settings.js](../web/owner/views/settings.js): added `first_billing_month` and `welcome_template` fields to Settings form.
- [web/owner/views/invoices.js](../web/owner/views/invoices.js): set `min` month from `first_billing_month` in Settings.
- [web/shared/lang/en.json](../web/shared/lang/en.json) & [docs/legal/dpdp-notice-draft.md](../docs/legal/dpdp-notice-draft.md): updated short/full privacy text to state 90-day removal + up to 30 days in Drive Trash.
- [.env.example](../.env.example), [CHANGELOG.md](../CHANGELOG.md), [docs/decisions.md](../docs/decisions.md), [docs/MANUAL_STEPS.md](../docs/MANUAL_STEPS.md), [scripts/structure-manifest.json](../scripts/structure-manifest.json), [docs/STRUCTURE.md](../docs/STRUCTURE.md): Phase 6a config placeholders, changelog, decisions `D-32`/`D-38`/`D-39..D-46`, manual steps, and manifest/structure entries.

---

## 4. `taste-skill` Design Notes (`/owner` Only)

Applied specifically to [web/owner/views/home.js](../web/owner/views/home.js) (ops banners + Ops summary card) and [web/owner/views/import.js](../web/owner/views/import.js) (Import / Welcome workspace), within Phase 6a constraints (system fonts, zero web fonts/CDN, inline SVG only, vanilla HTML/CSS/JS):
- **Single clear hierarchy & generous whitespace:** `#import` and `#welcome` use a single segmented chip bar at top, focused upload/action card above validation feedback, and wide spacing between preview table and commit action.
- **Quiet, high-contrast operational feedback:** Home ops warnings use calm amber alert banners with a compact inline 18px SVG warning icon (`aria-hidden="true"`), plain owner-facing guidance, and a direct `Settings` button when `first_billing_month` is unset, followed by a subtle muted metadata bar for `Last backup`, `Last cleanup`, and `First billing month`.
- **Clean multi-state Welcome flow:** Three segmented filter views (`To send`, `Sent`, `No phone`) keep WhatsApp outreach scannable without crowded badges, and the one-tap WhatsApp modal pairs an editable-free message preview with explicit `Close` / `Next` / `Send on WhatsApp` tap targets.

---

## 5. Security & Ops Code Review Findings and Fixes

A dedicated `requesting-code-review` pass inspected all Phase 6a backend and frontend files and caught the following issues, all resolved prior to completion:
- **Critical 1 (`Retention.gs` nested `withScriptLock_`):** `eraseExecute()` called `markPhotosDeleted()` inside `withScriptLock_`, risking a `LockService` deadlock. Fixed by extracting contiguous-span `markPhotosDeletedUnlocked_()` (also bounding span writes on sparse old/new rows) and calling it directly inside `eraseExecute()`'s lock + explicit `SpreadsheetApp.flush()`.
- **Critical 2 (`Retention.gs` `loadEraseContext_` full `Washes` read):** Changed full-tab `readTable('Washes')` to `25,000`-row chunked column scans of `Washes.customer_id` + targeted row reads.
- **Critical 3 (`Import.gs` retry idempotency):** `ownerImportCommit` previously validated against live `existingVehicles` before checking `Audit`, breaking retry idempotency once plates were inserted. Fixed by validating the canonical batch key against empty `existingCustomers`/`existingVehicles` first, checking `Audit` (`owner.importCommit`, `target === expectedKey`) to return `{ duplicate: true }`, and then running live conflict validation on new commits.
- **Critical 4 (`web/owner/app.js` pre-existing `SyntaxError` + missing `#import`/`#welcome`):** Restored `function renderRoute()` and `function init()`, wired `#import` and `#welcome`, and verified `node --check web/owner/app.js`.
- **Important fixes:** `RetentionCore.validateCursor` + `Retention.gs` now preserve a caught-up cursor (`lastRow + 1`) instead of resetting to row 2; `runPhotoCleanup` advances `nextCursor` past completed batches even when `budgetEnded` hits during backlogs; `eraseExecute` aborts on non-missing Drive errors instead of swallowing them; `scripts/api-tests-ops.js` Test 9 fixed to send `{ customerToken, washId }` to `customer.washPhoto` and expect `dataUrl` on `getPhoto`; `admin-runbook.md` & `MANUAL_STEPS.md` corrected from `SPREADSHEET_ID` to `SHEET_ID` and updated non-future `first_billing_month` example; `import.js` CSV parser hardened for mid-cell quotes, unclosed-quote errors, exact post-blank-line `_rowNumber`, and refreshing the Welcome queue on `Close` after sending.
- **Pre-existing untouched files noted:** `web/owner/views/workers.js` had pre-existing uncommitted user changes (left untouched); untouched `web/owner/views/customer.js` (`SyntaxError` at L143), `customers.js` (L71), and `plans.js` (L109) also fail `node --check` on branch `main` (left untouched per minimal-diff scope rules; recommend inspecting before/alongside Cloudflare preview deployment).

---

## 6. Verification Scope (Verified vs. Manual)

### Verified So Far (Local & User-Executed Live Runs)
- **Unit tests:** `node --test tests/unit` — **57/57 passed** (includes `retentioncore.test.js` and `importcore.test.js` including 150k-row `findWindowStartRow` `< 500ms` timing).
- **Apps Script backend suite (`runAllTests()`):** **30/30 passed** (`Total: 30, Failed: 0`), including `cleanup_trashes_only_old_and_marks_photo_deleted` (`files_trashed: 1, rows_marked: 1`) after adding the `O(1)` trailing `CLEANUP_BATCH_SIZE` (`500`-row) scan in [`Retention.gs`](file:///c:/Users/omglo/Downloads/car-wash-app/apps-script/Retention.gs#L328-L356) so backdated/late rows appended after newer rows are cleaned up cleanly.
- **Ops API integration suite (`node --env-file=.env scripts/api-tests-ops.js`):** **10/10 passed** (`worker.listToday=3047ms`, `owner.getHome=9031ms`, `owner.getCustomer=6370ms`, `customer.report=3656ms`; Test 9 missing-photo check passed; `PHOTOTEST_*` / `VOLUME_TEST=1` pending editor seeding).
- **Syntax & JSON checks:** `node --check` passed on all modified Phase 6a JS files (`web/owner/app.js`, `web/owner/views/home.js`, `settings.js`, `invoices.js`, `import.js`, `scripts/api-tests-ops.js`), and `web/shared/lang/en.json` + `scripts/structure-manifest.json` parsed with all 72 manifest paths present on disk.
- **`Washes` read audit:** `Select-String` across `apps-script/*.gs` confirmed zero unwindowed production `Washes` reads remain (`readTable('Washes')` appears only in `Tests.gs` Test 21 inside an `if (washLastRow <= 5000)` guard).
- **Note on `scripts/check-structure.js`:** File is currently a 0-byte stub (`node scripts/check-structure.js` exits `0` without checks); manifest JSON + path existence were verified explicitly with Node.

### Remaining Manual Verification
1. Set trigger **Failure notification settings > Notify me immediately** on all 3 triggers (`runPhotoCleanup`, `runWeeklyBackup`, `runMonthlyInvoicesJob`), and update the Web App deployment to a **New version** if deploying the `Retention.gs` tail-check update live.
2. Run `runWeeklyBackup()` (verify Drive copy opens & newest 8 remain after 9 runs, and Home stale-backup banner clears after backup).
3. Run `seedBackdatedPhotoTestData()` -> put `PHOTOTEST_OLD_IDS` & `PHOTOTEST_NEW_IDS` into `.env` -> run `runPhotoCleanup()` -> run `node --env-file=.env scripts/api-tests-ops.js` -> inspect Drive Trash & `Washes.photo_deleted` -> run `removePhotoTestRows()` and clear `PHOTOTEST_*`.
4. Run 150,000-row benchmark (`seedWashVolumeTestData()` until `done` -> `runAllTests()` -> `VOLUME_TEST=1 node --env-file=.env scripts/api-tests-ops.js` -> `removeWashVolumeTestData()` -> `resetCleanupCursor()`).
5. Run regression suites (`api-tests.js`, `api-tests-worker.js`, `api-tests-owner.js`, `api-tests-manage.js`, `api-tests-report.js`), test `/owner/#home`, `#settings`, `#invoices`, `#import`, and `#welcome` on the Cloudflare Pages preview, rehearse `eraseDryRun()`/`eraseExecute()` on a stopped dummy test customer, save `SALT`/`SIGNING_SECRET`/`SHEET_ID` in your password manager, and commit/push `phase-6a` -> merge/tag `v0.0.7-a`.
