# Changelog

## v0.0.9 — Performance engineering pass
- **Chunked Versioned Server Cache (`D-PERF-1`):** Added pure `CacheCore.gs` + `cachecore.test.js` (`<=60s` TTL, 90k-char chunks, all-or-nothing reads) and wired `CACHE_VER_<tab>` invalidation across `Sheet.gs`, `Invoices.gs`, `Payments.gs`, `Seed.gs`, `Dashboard.gs`, `Report.gs`, and `Auth.gs`.
- **Single-Call Startup & Bundles:** Added additive `owner.bootstrap` and `owner.getCustomerBundle` endpoints (`AuthCore.gs`, `Api.gs`, `Dashboard.gs`) and wired `web/owner/` views.
- **Client & Camera Responsiveness:** Deferred all `<script>` tags, debounced search inputs (`120 ms`), added `content-visibility: auto` on long lists, downscaled `createImageBitmap` decode in `web/worker/camera.js`, and bumped `sw.js` cache to `cw-worker-v0.0.9`.

## v0.0.8 — Phase 7: Pilot build
- **Enforced CSP & Public Site Hygiene (`D-57`, `D-63`):** Removed all inline styles across `/owner` and `/worker` into CSS classes, enforced `Content-Security-Policy` on `/owner/*` and `/worker/*` in `web/_headers` (with rollback comment), deleted `web/spikes/`, made `web/index.html` a neutral `noindex,nofollow` static page, and added `web/robots.txt`. Updated `check-security-static.js` and `check-headers.js` to fail on CSP regressions or spike references.
- **Customer Calendar `logging_started_on` (`D-58`):** Added `Settings.logging_started_on` (`YYYY-MM-DD`, blank = no restriction) with `owner.updateSettings` validation, settings UI field, `not_recorded` day state & legend/note on `/r/`, `GoLive.gs` blank warning, and `ReportCore`/`Tests.gs` coverage.
- **Read-Only Invoice Preview (`D-59`):** Added `owner.previewInvoices` (`Invoices.gs`, `ReportCore.buildInvoicePreviewFromRun`) and `Preview` button + confirmation summary on `/owner/#invoices` with zero Sheet/Audit writes.
- **Pilot Summary & Local Import Prep (`D-60`, `D-61`):** Added `PilotCore.gs` + editor-only `pilotSummary()` in `Pilot.gs`, local-only `scripts/prepare-import.js` (`private/` path-locked), `scripts/export-i18n-review.js` (`docs/handover/telugu-review.md`), and `scripts/api-tests-pilot.js`.
- **Pilot Docs & Requirements `v1.1` (`D-62`):** Updated `docs/requirements.md` to `v1.1` from `docs/requirements-fixes.md`, completed `docs/handover/owner-handover.md`, and added `pilot-plan.md`, `worker-guide.md`, `reconciliation-log-template.md`, `docs/go-live-signoff.md`, and `docs/phase7-report.md`.

## v0.0.7 — Phase 6b: Security verification, restore rehearsal & multi-owner readiness
- **Multi-owner storage namespacing (`D-47`, `D-54`):** Added [`web/shared/storage.js`](web/shared/storage.js) (`cw:<slug>:<name>`, `cw_worker_db_<slug>`, single-shot legacy migration, `cw:last-slug` only un-namespaced key), wired across `config.js`, `i18n.js`, `worker/`, `owner/`, and `r/` plus `sw.js` `?o=` offline matching and `test2` placeholder handling in `owners.json`.
- **Owner setup, weak-PIN & formula safety (`D-48`, `D-49`):** Standalone Sheet creation in `Setup.gs` (`INITIAL_BUSINESS_NAME`, `INITIAL_SLUG`, `ENV=prod` default, elapsed timing), editor-only `setupOwnerPin()`, `isWeakPin` + `pickStrongWorkerPin` in `AuthCore.gs`/`Auth.gs`/`Manage.gs`, `ownerChangeVpa` from empty VPA (`'(not set)'`), and `FREE_TEXT_COLUMNS` `'@'` plain-text formatting across `Schema.gs`/`Sheet.gs`/`Setup.gs`/`Manage.gs`.
- **API & Scope Hardening (`D-50`, `D-52`, `D-53`):** `validateApiAction`, `sanitizePayloadObject`, 700,000-char body cap, minimal `doGet`, stack-scrubbed errors in `Code.gs`/`Api.gs`; explicit minimal `oauthScopes` in `appsscript.json`; `D-53` security headers + report-only CSP on `/owner/*` and `/worker/*` in `web/_headers`.
- **Integrity, Restore & Go-Live Gate (`D-51`, `D-55`):** Added `IntegrityCore.gs`, `Integrity.gs` (`runIntegrityCheck`), `Restore.gs` (`verifyBackup`, `applyRestore`, `undoRestore` with `SHEET_ID`-hashed cache keys), `GoLive.gs` (`auditSharing`, `goLiveCheck`), and `Seed.gs` (`seedSecondOwnerTestData`).
- **Static & Live Verification Tooling:** Added `scripts/security-baseline.json`, `scripts/check-security-static.js`, `scripts/check-config.js`, `scripts/scan-secrets.js`, `scripts/check-headers.js`, `scripts/api-tests-security.js`, `scripts/api-tests-isolation.js`, unit tests (`storage.test.js`, `safewrite.test.js`, `integritycore.test.js`, `authcore.test.js`), `Tests.gs` Tests 30–35 (`ENV=test` guarded), and handover/audit documentation.

## v0.0.7-a — Phase 6a: Data retention, backups, bulk import & go-live ops
- **Windowed `Washes` reads (`D-41`):** Added `readWashesSince(sinceIso, marginMs)` in `Sheet.gs` reusing `ReportCore.findWindowStartRow` binary/backward scan; switched `Washes.gs`, `Dashboard.gs`, `Manage.gs`, `Report.gs`, and `Photos.gs` (`handleGetPhoto` column-only scan) away from full-tab `Washes` reads. Deferred yearly archiving (`Archive.gs`) to `v1.1`.
- **90-day photo cleanup (`D-39`, `D-40`, `N-2`):** Implemented `RetentionCore.gs` (pure) and `Retention.gs` (`runPhotoCleanup`, 500-file batches inside 4.5-min budget, cursor in `ScriptProperties`, Drive trash outside lock) plus `D-40` strict system-only writers (`markPhotosDeleted`, `scrubFollowups`, `scrubAuditDetail`, `removeTestWashRows`). Updated `getPhoto` and `customer.washPhoto` to refuse removed/trashed/>90-day photos, and updated `/r/` privacy notice + `docs/legal/dpdp-notice-draft.md` to reflect 90-day removal + 30-day Drive trash window.
- **Weekly verified backups & triggers (`D-42`, `N-6`):** Implemented `Backup.gs` (`runWeeklyBackup` creating `CarWash-backup-yyyy-MM-dd-HHmmss` in `/CarWash/Backups`, verifying sheet/row counts against live Sheet before recording `Settings.last_backup_at` and pruning backups beyond 8) and consolidated idempotent `installAllTriggers()` in `Triggers.gs` (daily 02:00 cleanup, Sunday 03:00 backup, daily 05:00 billing).
- **CSV customer+vehicle import & WhatsApp welcome links (`D-43`, `D-44`):** Implemented `ImportCore.gs` + `Import.gs` (`owner.importDryRun`, `owner.importCommit`), `Followups.gs` welcome queue/builder/logger (`owner.getWelcomeQueue`, `owner.buildWelcome`, `owner.logWelcome`), `Schema.gs`/`ManageCore.gs` (`welcome_template`, `first_billing_month`), `web/owner/views/import.js`, and Settings/Invoices/Home `ops` banners (`D-45`, `D-46`).
- **DPDP erasure & ops tests (`D-32`):** Implemented editor-only `eraseDryRun` and `eraseExecute` in `Retention.gs`, `Seed.gs` volume (150k rows) and backdated-photo helpers, `Tests.gs` Tests 25–29 (plus guarded 21/23), `tests/unit/retentioncore.test.js`, `tests/unit/importcore.test.js`, `scripts/api-tests-ops.js`, and `docs/handover/admin-runbook.md`.

## v0.0.6 — Phase 5: Customer report page
- Implemented `ReportCore.gs` (pure calendar, dues/history with D-35 `paid_on`, `findWindowStartRow` windowed `Washes` scan, `canViewReport` D-34 stopped-customer access, `D-37` response shaping) + additive `recomputeCustomerWithTrace` in `BillingCore.gs` + `tests/unit/reportcore.test.js`.
- Implemented `Report.gs` (`customer.report`, `customer.washPhoto`), `resolveCustomerForReport` + 10-minute aggregated invalid-token spike audit in `Auth.gs`, `AuthCore.gs`, `Api.gs`, and `Followups.gs` (`D-30` reminder link format), plus `Tests.gs` (tests 20–24) and `Code.gs` (`0.0.6`).
- Implemented read-only customer report page under `web/r/` (`index.html`, `app.js`, `app.css`, `calendar.js`, `pay.js`) with query link `/r/?t=<token>&o=<slug>` (`D-30`), English `r.*` keys in `web/shared/lang/en.json`, `buildReportUrl` + date formatters in `web/shared/format.js`, strict CSP/no-cache/no-index headers in `web/_headers` (`D-36`), DPDP notice draft in `docs/legal/dpdp-notice-draft.md`, and `scripts/api-tests-report.js`.

## v0.0.5 — Phase 4b: Owner management screens
- Implemented `ManageCore.gs` (pure validation, phone/plate normalisation, `D-22` derived report tokens, VPA validation/masking, `D-27`/`D-28` reminder template & due queue, `D-4` follow-up derivation, `D-25` worker wash counts, `D-29` BOM+CRLF CSV builder with formula-injection guard) + `tests/unit/managecore.test.js`.
- Implemented `Manage.gs`, `Followups.gs`, and `Export.gs` (27 `owner.*` endpoints with `LockService`, `requestId` idempotency, `updateRow` whitelist, and `Audit` logging).
- Updated `Schema.gs` (10th tab `Followups`, `Customers.token_version`, `Workers.pin_changed_at`, `Settings.default_country_code`), `Setup.gs` (idempotent migration & defaults), `Sheet.gs` (`updateRow`), `AuthCore.gs`, `Auth.gs` (`D-22`, `D-24`), `Api.gs`, `Code.gs` (`0.0.5`), and `Tests.gs` (tests 17–19).
- Implemented `/owner` management views (`customers.js`, `plans.js`, `reminders.js`, `followups.js`, `workers.js`, `settings.js`, `export.js`), Home follow-ups widget, Customer edit/vehicles/notes/report-link controls, WhatsApp/report URL helpers in `web/shared/format.js`, and `scripts/api-tests-manage.js`.

## v0.0.5-a — Phase 4a: Owner money screens
- Implemented `DashboardCore.gs` (`computeHome`, `buildDuesRows`, `filterAndSortDues`, `customerStatus`, `photoState`, `summariseCustomer`) + `tests/unit/dashboardcore.test.js`.
- Implemented `Dashboard.gs` (`owner.getHome`, `owner.listDues`, `owner.getCustomer`, Drive usage 10-min cache, editor-only `seedLoadTestData`/`cleanupLoadTestData`).
- Implemented `web/shared/upi.js`, `en-IN` paise-safe formatting in `web/shared/format.js`, and Owner dashboard money screens (`web/owner/index.html`, `app.js`, `app.css`, `manifest.webmanifest`, `views/home.js`, `dues.js`, `customer.js`, `invoices.js`, `payments.js`) with no service worker or caching.
- Added `scripts/api-tests-owner.js` and updated `Tests.gs`.

## v0.0.4 — Phase 3: Worker app
- Implemented `WashCore.gs` (pure IST day/yesterday, `washId` validation, D-15 `washed_at` rules, D-16 duplicate/confirmAgain rules, `buildTodayList`) + `tests/unit/washcore.test.js`.
- Implemented `Washes.gs` (`worker.listToday`, `worker.logWash` with Drive upload outside `LockService`, `worker.myCount`), `Seed.gs` (`resetWashTestData`), `Tests.gs` wash checks, and `scripts/api-tests-worker.js`.
- Implemented `web/shared/` (`i18n.js`, `format.js`, `base.css`, `lang/en.json`, `lang/te.json`, slug persistence in `config.js`, 30 s `AbortController` timeout in `api.js`).
- Implemented Worker PWA under `web/worker/` (`index.html`, `app.js`, `app.css`, `camera.js`, `queue.js` IndexedDB offline queue, `sw.js`, `manifest.webmanifest`) and updated `web/_headers`.

## v0.0.3 — Phase 2: Billing engine
- Implemented `BillingCore.gs` (pure integer-paise money math, pro-rating, D-7 line model, D-8 unique paise, D-12 derived allocation & credit carry-over) + `tests/unit/billingcore.test.js`, `tests/unit/proration.test.js`, and `tests/fixtures/golden-set.json`.
- Added `reverses_payment_id` column to `Payments` in `Schema.gs` and idempotent missing-column migration in `Setup.gs`.
- Implemented `Invoices.gs`, `Payments.gs`, `Triggers.gs` (`installBillingTrigger`, `runMonthlyInvoicesJob`), `Api.gs` owner-only billing routes, `Seed.gs` (`resetBillingTestData`), `Tests.gs` billing checks, and `scripts/api-tests-billing.js`.

## v0.0.2 — Phase 1: Backend core
- Implemented `Schema.gs` (9 tabs including `Audit`, and `Washes.source` values `app`, `manual`, `late` per D-1/D-5).
- Implemented `Sheet.gs` (batched `getValues`/`setValues`, 5-minute `CacheService` for lookup tabs, `LockService` 10 s wait with retryable `BUSY`, append-only guard on `Washes`/`Payments`/`Audit`).
- Implemented `Audit.gs` and `Util.gs` (standard `{ ok, data }` / `{ ok, error }` envelope).
- Implemented `AuthCore.gs` (pure SHA-256, HMAC-SHA256 stateless tokens, 12-char customer tokens, device & account lockouts, single role-permission matrix) + `tests/unit/authcore.test.js`.
- Implemented `Auth.gs`, `Api.gs`, `Setup.gs`, `Seed.gs`, `Tests.gs`, `Photos.gs` (role/ownership auth), and minimal updates to `Code.gs`.
- Implemented `web/shared/config.js`, `web/shared/api.js`, and `scripts/api-tests.js`.

## v0.0.1 — Phase 0: Foundations and spikes
- Completed Phase 0 repo foundations and Apps Script, Drive photo, and UPI QR spikes.

## v0.0.0 — Scaffold
- Initialized project folder structure, stub files, fixtures, and structure checker.

