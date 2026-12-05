# Changelog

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

