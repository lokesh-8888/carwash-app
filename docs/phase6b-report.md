# Phase 6b Report — Security Verification, Restore Rehearsal & Multi-Owner Readiness (`v0.0.7`)

**Version:** `0.0.7`  
**Branch:** `phase-6b` (branched from tag `v0.0.7-a` at commit `7cbfc6f`)  
**Scope:** Hardening fixes (`D-47`–`D-56`), static & secret checks, HTTP security/header/isolation test suites, integrity & restore rehearsal tooling, second-owner scaffolding & isolation guards, go-live readiness gate, and handover/security docs. Zero new product UI screens; `/owner` and `/worker` CSP enforcement remains deferred to Phase 7 (`D-53`).

---

## 1. Verification Results Summary

| Check / Suite | Command / Trigger | Scope & Method | Status | Notes |
|---|---|---|---|---|
| **Pure Unit Tests** | `node --test tests/unit` | `authcore`, `billingcore`, `dashboardcore`, `importcore`, `integritycore`, `managecore`, `reportcore`, `retentioncore`, `safewrite`, `storage`, `washcore` | **PASS** (verified locally; re-run below) | Includes new Phase 6b tests (`storage.test.js`, `safewrite.test.js`, `integritycore.test.js`, `authcore.test.js`, `managecore.test.js`) |
| **Static Security Check** | `node scripts/check-security-static.js` | 10 baseline rules + `qrcode.js` SHA-256 + CSP inline inventory (`scripts/security-baseline.json`) | **PASS** (`223` inline `style-attr` items inventoried for Phase 7) | Rules: `ROLE_PERMISSIONS`/`Api.gs` parity, `statusWriters`, `eval`/`http://`, `caches`/`SW`, `localStorage`/`sessionStorage`/`indexedDB.open` isolation, `innerHTML` allowlist, minimal `oauthScopes`, test PINs |
| **Config & Hardcoding Check (`CFG-1`)** | `node scripts/check-config.js` | Scanned 74 source files for hardcoded slugs/VPAs/prices/URLs/phones | **PASS** (`74 files scanned, 0 violations`) | Preserves baseline exclusions + justified fixture lines |
| **Secrets & Git History Scan (`S-16`)** | `node scripts/scan-secrets.js` | Worktree (`1,794` files) + full `git rev-list --all` (`18` commits) | **PASS** | Checks keys, `AKfycb` URLs, UPI VPAs, Sheet URLs/IDs, secret assignments, `.env` tracking |
| **Manifest & Structure Check** | `node scripts/check-structure.js` + Node existence check against `scripts/structure-manifest.json` | 94 manifest paths | **PASS** (existence verified for all `94/94` files) | Note: [`scripts/check-structure.js`](../scripts/check-structure.js) in repo is a `0`-byte stub returning exit `0`, so all 94 manifest paths were also checked explicitly |
| **Frontend JS Syntax & JSON Check** | `node --check ...` & `JSON.parse` | All Phase 6b frontend/script JS + JSON files | **PASS** | Pre-existing baseline syntax errors remain untouched in `web/owner/views/{customer.js:143, customers.js:71, plans.js:109}` (`GEMINI.md` surgical-change rule) |
| **Apps Script Editor Tests** | `runAllTests()` in [`apps-script/Tests.gs`](../apps-script/Tests.gs) | Tests 1–35 (`D-48`–`D-55`) | **NOT VERIFIED** (manual after `clasp push`) | Requires deploying `phase-6b` with `ENV='test'` and running in Apps Script editor |
| **Live API Security Suite** | `node --env-file=.env scripts/api-tests-security.js` | Exhaustive `S-10` matrix, `D-50` fuzzing, `D-49` formula round-trip, `S-1`, `S-5`, `S-12`/`14`/`15`, `S-13`/`17` (`getPhoto` IDOR), editor-only blocks | **NOT VERIFIED** (manual after `clasp push`) | No live `.env` / GAS deployment credentials in build sandbox |
| **Live 2-Owner Isolation Suite** | `node --env-file=.env scripts/api-tests-isolation.js` | `test1` vs `test2` Sheet/Drive/cache/token isolation (`S-17`, `D-54`) | **NOT VERIFIED** (manual after 2nd owner setup) | Requires second deployed Web App (`TEST2_API_URL`, etc.) |
| **Live Cloudflare Security Headers** | `node --env-file=.env scripts/check-headers.js` | `/`, `/worker/`, `/owner/`, `/r/` live HTTP headers + optional HTTP->HTTPS redirect | **NOT VERIFIED** (manual after Cloudflare Pages deploy) | Checks `HSTS`, `nosniff`, `no-referrer`, `DENY`, area `Permissions-Policy`, `/r/` enforcing CSP, `/owner` & `/worker` Report-Only CSP |

---

## 2. Decisions & Key Files Touched

| Decision | Summary & Files |
|---|---|
| **`D-47`** | Created [`web/shared/storage.js`](../web/shared/storage.js) (`cw:<slug>:<name>`, `cw_worker_db_<slug>`, `cw:last-slug` only un-namespaced key, scoped legacy migration). Wired into [`web/shared/config.js`](../web/shared/config.js), [`web/shared/i18n.js`](../web/shared/i18n.js), [`web/worker/queue.js`](../web/worker/queue.js), [`web/worker/sw.js`](../web/worker/sw.js) (`{ ignoreSearch: true }` + `/owners.json` shell/ok-only caching), [`web/worker/app.js`](../web/worker/app.js), [`web/owner/app.js`](../web/owner/app.js), [`web/r/app.js`](../web/r/app.js), and added script tags in `web/{worker,owner,r}/index.html`. Added `test2` placeholder entry to [`web/owners.json`](../web/owners.json). |
| **`D-48`** | Updated [`apps-script/Setup.gs`](../apps-script/Setup.gs) for standalone Spreadsheet creation when unbound (`INITIAL_SLUG`, `INITIAL_BUSINESS_NAME`), `ENV='prod'` default, `elapsedSeconds` log, and editor-only `setupOwnerPin()` with `isWeakPin()` refusal + `OWNER_PIN_CHANGED_AT` recording. Added `isWeakPin`/`pickStrongWorkerPin` in [`AuthCore.gs`](../apps-script/AuthCore.gs), enforced on `ownerChangePin` ([`Auth.gs`](../apps-script/Auth.gs)), `ownerCreateWorker` & `ownerResetWorkerPin` ([`Manage.gs`](../apps-script/Manage.gs)), and added `ENV === 'test'` guard on `runAllTests()` ([`Tests.gs`](../apps-script/Tests.gs)). `ownerChangeVpa` handles blank initial VPA (`oldMasked: '(not set)'`). |
| **`D-49`** | Added `FREE_TEXT_COLUMNS` & pure `isSheetFormulaLike()` in [`Schema.gs`](../apps-script/Schema.gs); added `applyTextFormatToRange_` / `applyTextFormatToSheetColumns_` in [`Sheet.gs`](../apps-script/Sheet.gs) and applied `@` plain-text formatting across `Setup.gs`, `Manage.gs`, [`Payments.gs`](../apps-script/Payments.gs), [`Invoices.gs`](../apps-script/Invoices.gs), and [`Washes.gs`](../apps-script/Washes.gs) (which also carries pre-Phase-6b concurrency fix: `getIdempCached_('logWash', ...)`, `trashDriveFile_` outside lock). |
| **`D-50`** | Hardened [`AuthCore.gs`](../apps-script/AuthCore.gs) (`validateApiAction`, `sanitizePayloadObject`), [`Api.gs`](../apps-script/Api.gs) (`Object.prototype.hasOwnProperty.call`), and [`Code.gs`](../apps-script/Code.gs) (700k-char body cap, minimal `doGet`, `scrubSafeErrorMessage_`). |
| **`D-51`** | Created [`IntegrityCore.gs`](../apps-script/IntegrityCore.gs), [`Integrity.gs`](../apps-script/Integrity.gs) (chunked 10k-row `Washes` scan), [`Restore.gs`](../apps-script/Restore.gs) (`verifyBackup`, locked & guarded `applyRestore`/`undoRestore`), and `SHEET_ID`-hashed Table caches (`table_v2_<8-hex>_<name>`) + `clearAllTableCaches()` in [`Sheet.gs`](../apps-script/Sheet.gs). |
| **`D-52`** | Reduced [`apps-script/appsscript.json`](../apps-script/appsscript.json) OAuth scopes to 3 (`spreadsheets`, `drive`, `script.scriptapp`) and added `scripts/security-baseline.json`, `scripts/check-security-static.js`, `scripts/check-config.js`, `scripts/scan-secrets.js`. |
| **`D-53`** | Hardened [`web/_headers`](../web/_headers) (HSTS, `nosniff`, `no-referrer`, `DENY`, `Permissions-Policy`, enforcing `/r/*` CSP, Report-Only CSP on `/owner/*` & `/worker/*`) and created [`scripts/check-headers.js`](../scripts/check-headers.js). |
| **`D-54`** | Added `seedSecondOwnerTestData()` (`ENV='test'`, `SW` prefix, `Test Wash Two`) in [`Seed.gs`](../apps-script/Seed.gs) and [`scripts/api-tests-isolation.js`](../scripts/api-tests-isolation.js). |
| **`D-55`** | Created [`GoLive.gs`](../apps-script/GoLive.gs) (`auditSharing`, `goLiveCheck`), [`scripts/api-tests-security.js`](../scripts/api-tests-security.js), [`docs/security-matrix.md`](security-matrix.md), [`docs/traceability.md`](traceability.md), [`docs/requirements-fixes.md`](requirements-fixes.md), and [`docs/handover/*`](handover/day0-checklist.md). |
| **`D-56`** | Documented both update-distribution outcomes (`OPEN`) in [`docs/decisions.md`](decisions.md), [`docs/handover/admin-runbook.md`](handover/admin-runbook.md), and [`docs/handover/new-owner-setup.md`](handover/new-owner-setup.md) pending live second-owner rehearsal. |

### Untouched Baseline & Pre-Existing Files
- [`web/owner/views/workers.js`](../web/owner/views/workers.js): carries user's pre-existing local edits — kept completely untouched.
- `web/owner/views/customer.js:143`, `web/owner/views/customers.js:71`, `web/owner/views/plans.js:109`: pre-existing baseline syntax issues on `main`/`phase-6a` — kept untouched per `GEMINI.md` minimal-change rule.

---

## 3. Adversarial Security Review & Fixes Applied

An adversarial security review evaluated all changes under 4 threat actors (**malicious customer**, **malicious worker**, **stolen phone**, **curious second owner**) and caught **3 Critical**, **6 Important**, and several Minor issues — **all Critical and Important items were fixed with regression tests**:

1. **Critical — `toString`/`valueOf`/`hasOwnProperty` `TypeError` DoS & Audit spam (`AuthCore.gs`, `ManageCore.gs`):** Stripped `'toString'`, `'valueOf'`, and `'hasOwnProperty'` in `sanitizePayloadObject()` and switched `validateSettingsPatch` to `Object.prototype.hasOwnProperty.call(allowed, k)` (unit tests added in `authcore.test.js` and `managecore.test.js`).
2. **Critical — Worker DOM XSS (`web/worker/app.js`, `scripts/security-baseline.json`):** Added `esc()` and escaped all dynamic `v.*`, `statusText`, and failed-queue error/ID fields in `renderVehicles` & `renderProblems`.
3. **Critical — Broken cache assertion in `Tests.gs` Test 7:** Updated `CacheService.getScriptCache().get('table_v1_Plans')` to `tableCacheKey_('Plans')`.
4. **Important — Owner PIN change session revocation (`Auth.gs`, `Setup.gs`):** Recorded `OWNER_PIN_CHANGED_AT` on `ownerChangePin` and `setupOwnerPin`, and rejected older 30-day `owner` tokens in `authenticateRequest`.
5. **Important — Plain-text `'@'` bypasses (`Payments.gs`, `Washes.gs`, `Invoices.gs`):** Added `applyTextFormatToRange_` before all direct row writes (`recordPayment`, `reversePayment`, `workerLogWash`, `updateInvoiceAmount`).
6. **Important — Tenant routing & multi-tab drift (`web/shared/config.js`, `web/owner/app.js`, `web/worker/app.js`):** Made `resolveOwnerSlug()` strictly read-only, rejected invalid `?o=` params without falling back to `owners[0]`, persisted `cw:last-slug` only on validated active entries, and pinned `state.apiUrl` per tab so multi-tab `cw:last-slug` changes cannot cross-route tokens (unit tests added in `storage.test.js`).
7. **Important — Restore locking & cross-tenant `owner_slug` check (`Restore.gs`):** Wrapped `applyRestore`/`undoRestore` in `withScriptLock_`, checked `backupSettings.owner_slug === liveSettings.owner_slug`, and handled missing live Sheet safely under `RESTORE_FORCE=yes`.
8. **Important — Weak custom worker PIN enforcement (`Manage.gs`):** Refused weak custom worker PINs with `BAD_REQUEST` in `ownerCreateWorker` & `ownerResetWorkerPin` (aligned with `D-48` & `new-owner-setup.md`).
9. **Important & Minor Hardening:** Extended `api-tests-security.js` (`!allowed.includes('owner')` check + cross-customer `getPhoto` IDOR check), `scan-secrets.js` (Sheet URL/ID & secret patterns in git history), `check-security-static.js` (`indexedDB.open` + bracketed storage detection), `Integrity.gs` (chunk boundary tightening), `GoLive.gs` (weak PINs & test customer prefix scan), `web/worker/sw.js` (`/owners.json` in `SHELL_ASSETS` + `res.ok` guard), `web/r/app.js` (migrate `cw_notice_v1` only), and [`new-owner-setup.md`](handover/new-owner-setup.md) schema/property/link corrections.

---

## 4. `D-53` Phase 7 Inline CSP Inventory (`223` Items)

Generated by `node scripts/check-security-static.js --list-csp` (`style-attr` occurrences preventing enforcing `style-src 'self'` on `/owner/*` and `/worker/*` in Phase 6b; zero `<script>` / `on*=` / `<style>` violations found):

- **`web/owner/app.js` (10 items):** lines `139, 140, 141, 145, 194, 195, 202, 280, 281, 282`
- **`web/owner/views/customer.js` (40 items):** lines `17, 24, 25, 40, 48, 49, 95, 96, 102, 103, 206, 209, 217, 227, 241, 255, 257, 263, 264, 268, 270, 272, 273, 276, 278, 279, 280, 281, 282, 292, 293, 294, 296, 297, 298, 299, 302, 304, 305, 306`
- **`web/owner/views/customers.js` (13 items):** lines `23, 31, 32, 37, 38, 94, 104, 110, 123, 124, 127, 128, 129`
- **`web/owner/views/dues.js` (3 items):** lines `50, 59, 60`
- **`web/owner/views/export.js` (5 items):** lines `32, 33, 34, 35, 38`
- **`web/owner/views/followups.js` (6 items):** lines `34, 36, 37, 40, 48, 49`
- **`web/owner/views/home.js` (17 items):** lines `36, 38, 44, 45, 47, 54, 56, 64, 67, 73, 80, 86, 96, 100, 102, 103, 106`
- **`web/owner/views/import.js` (35 items):** lines `96, 97, 98, 111, 112, 115, 116, 117, 118, 121, 197, 205, 206, 213, 214, 221, 225, 227, 235, 236, 237, 264, 269, 296, 309, 310, 311, 312, 313, 377, 378, 379, 385, 386, 392`
- **`web/owner/views/invoices.js` (12 items):** lines `32, 35, 44, 45, 51, 52, 91, 92, 143, 144, 148, 157`
- **`web/owner/views/payments.js` (20 items):** lines `21, 22, 23, 39, 40, 41, 42, 43, 44, 45, 46, 85, 86, 97, 98, 99, 185, 186, 190, 191`
- **`web/owner/views/plans.js` (8 items):** lines `16, 18, 22, 23, 80, 90, 91, 94`
- **`web/owner/views/reminders.js` (12 items):** lines `26, 37, 38, 39, 40, 41, 94, 95, 104, 105, 106, 110`
- **`web/owner/views/settings.js` (12 items):** lines `14, 15, 17, 20, 21, 52, 54, 55, 85, 98, 103, 104`
- **`web/owner/views/workers.js` (22 items):** lines `13, 18, 19, 52, 54, 56, 69, 70, 73, 74, 100, 102, 104, 154, 156, 157, 164, 165, 168, 169, 170, 173`
- **`web/worker/app.js` (2 items):** lines `217, 219`
- **`web/worker/index.html` (6 items):** lines `22, 34, 42, 52, 72, 76`

Re-run `node scripts/check-security-static.js --list-csp` in Phase 7 to inspect exact snippet text line by line before moving inline styles into CSS classes and switching `web/_headers` to enforcing `Content-Security-Policy`.

---

## 5. `NOT VERIFIED` Items (Require Human / Live Environment)

1. **Blank-Sheet `setup()` elapsed time & quota headroom:** Implementation logs `elapsedSeconds`, but actual Google Workspace execution time has **NOT VERIFIED** live yet.
2. **Viewer "Make a copy" & Drive script-file access:** Whether a Google viewer can "Make a copy" of the Apps Script project and whether `DriveApp.getFileById(ScriptApp.getScriptId())` succeeds inside `auditSharing()` are **NOT VERIFIED** until live execution.
3. **`@google/clasp` multi-account flags (`--user` / `.clasprc.json`):** `@google/clasp` could not be inspected offline in the sandbox (`npm 403`), so `clasp` profile flags in `new-owner-setup.md` are **NOT VERIFIED** (`run npx @google/clasp --help` locally).
4. **Multi-owner code update mechanics (`D-56`):** Marked `OPEN`; live second-owner rehearsal must confirm whether Admin Editor pushing a new Apps Script deployment version updates an owner's `Execute as: Me` Web App URL cleanly or requires the owner's account.
5. **Live end-to-end checks:** `runAllTests()`, `api-tests-security.js`, `api-tests-isolation.js`, `check-headers.js`, restore rehearsal (`verifyBackup` -> `applyRestore` -> `undoRestore`), `seedSecondOwnerTestData()`, and `goLiveCheck()` (`ENV='prod'`) require manual deployment and execution.

---

## 6. Verified Locally vs Manual Handover Next Steps

### Verified Locally in Sandbox
- All pure unit tests (`node --test tests/unit`)
- Static security baseline (`node scripts/check-security-static.js`)
- Config hardcoding scan (`node scripts/check-config.js`)
- Repository & git-history secret scan (`node scripts/scan-secrets.js`)
- Manifest file existence (`94/94` entries in `scripts/structure-manifest.json`) & Phase 6b JS syntax checks

### Manual Next Steps (Before Tagging `v0.0.7`)
1. Deploy updated `apps-script/` to your `test1` Apps Script project (`clasp push` + new Web App version) and publish `web/` to Cloudflare Pages preview/production.
2. Run `runAllTests()` in the `test1` Apps Script editor (`ENV='test'`).
3. Run live HTTP verification:
   - `node --env-file=.env scripts/api-tests-security.js`
   - `node --env-file=.env scripts/check-headers.js`
   - Earlier suites (`api-tests.js`, `api-tests-worker.js`, `api-tests-owner.js`, `api-tests-manage.js`, `api-tests-report.js`, `api-tests-ops.js`)
4. Rehearse restore (`verifyBackup()`, `applyRestore()`, smoke test, `undoRestore()`) on a test backup copy, then rehearse second test owner (`test2`) setup (`<= 30` min timed walkthrough in [`docs/handover/new-owner-setup.md`](handover/new-owner-setup.md)) + `seedSecondOwnerTestData()` + `node --env-file=.env scripts/api-tests-isolation.js` + `D-56` outcome recording.
5. Run Day-0 steps ([`docs/handover/day0-checklist.md`](handover/day0-checklist.md)) and verify `auditSharing()`, `runIntegrityCheck()`, and `goLiveCheck()` return ready before tagging `v0.0.7`.
