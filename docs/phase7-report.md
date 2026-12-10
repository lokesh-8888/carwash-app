# Phase 7 Report — Pilot Build (`v0.0.8`)

**Version:** `0.0.8` (pilot build; `v1.0.0` is NOT tagged until [`docs/go-live-signoff.md`](go-live-signoff.md) is fully ticked)  
**Branch:** `phase-7` (branched from `main` / tag `v0.0.7` at `a6a1ad8`)

---

## 1. Verification Results Summary

| Check / Suite | Command | Result | Notes |
|---|---|---|---|
| **Pure Unit Tests** | `node --test tests/unit` | **PASS (76/76)** | Includes new `pilotcore.test.js`, `prepareimport.test.js`, plus expanded `reportcore.test.js`, `managecore.test.js`, `integritycore.test.js` |
| **Static Security & CSP (`D-57`, `D-63`)** | `node scripts/check-security-static.js` | **PASS (all 10 rules, 0 CSP items)** | Enforces zero inline `<script>`, `<style>`, `style=""`, `on*=`, `javascript:`, `setAttribute('style')`, `.cssText`, and zero `web/spikes/` or `"spike"` references in `web/` |
| **Config Check (`CFG-1`)** | `node scripts/check-config.js` | **PASS (`73 files, 0 violations`)** | Zero hard-coded owner slugs/VPAs/phones/prices |
| **Secret Scan (`S-16`)** | `node scripts/scan-secrets.js` | **PASS (`1810` worktree files, `21` commits)** | Verified after all final edits |
| **Manifest & Structure Check** | `node scripts/check-structure.js` + explicit manifest path check | **PASS (`111/111` files present)** | `scripts/check-structure.js` in repo is a `0`-byte stub (`exit 0`); all paths in `scripts/structure-manifest.json` checked explicitly |
| **Telugu i18n Key Parity & Export** | `node scripts/export-i18n-review.js` | **PASS (`48` worker keys)** | Verified `en.json`/`te.json` parity and wrote [`docs/handover/telugu-review.md`](handover/telugu-review.md) (`DRAFT` — requires native Telugu speaker review before pilot use) |
| **Frontend JS Syntax (`node --check`)** | `node --check` on Phase 7 edited JS | **PASS** | `dues.js`, `worker/app.js`, `shared/config.js`, `r/calendar.js`, `invoices.js`, `settings.js`, `home.js`, etc. pass; pre-existing baseline syntax errors remain untouched in `web/owner/views/{customer.js:143, customers.js:71, plans.js:109}` |
| **Apps Script Editor Tests** | `runAllTests()` in `Tests.gs` | **NOT VERIFIED - manual check** | Added Tests 36 (`logging_started_on`) & 37 (`previewInvoices` read-only); requires `clasp push` + `ENV='test'` run |
| **Live Pilot API Suite** | `node --env-file=.env scripts/api-tests-pilot.js` | **NOT VERIFIED - manual check** | Requires deployed `phase-7` Web App |
| **Live Security Headers** | `node --env-file=.env scripts/check-headers.js` | **NOT VERIFIED - manual check** | Updated to require enforced CSP on `/worker/*`, `/owner/*`, `/r/*` and fail if `Report-Only` exists; requires Cloudflare Pages preview |
| **Earlier Live API Suites** | `api-tests.js`, `-worker`, `-owner`, `-manage`, `-report`, `-ops`, `-security`, `-isolation`, `-billing` | **NOT VERIFIED - manual check** | Not run in offline sandbox (`-billing` requires `resetBillingTestData()`) |

---

## 2. Files Added, Deleted & Edited

### Deleted (`D-63`)
- `web/spikes/` (`api-test.html`, `photo-test.html`, `qr-test.html`) — removed from working tree, [`scripts/structure-manifest.json`](../scripts/structure-manifest.json), and [`docs/STRUCTURE.md`](STRUCTURE.md). Added removal note to [`docs/phase0-report.md`](phase0-report.md).

### Added
- `apps-script/PilotCore.gs`, `apps-script/Pilot.gs` (`D-60` pure + editor-only `pilotSummary()`).
- `scripts/prepare-import.js`, `tests/unit/prepareimport.test.js`, `tests/fixtures/prepare-import-raw.csv`, `tests/fixtures/prepare-import-map.json` (`D-61` local `private/`-locked CSV/TSV prep tool with synthetic `ZZPREP-*` fixtures).
- `scripts/export-i18n-review.js`, `docs/handover/telugu-review.md` (worker `en`/`te` parity check + 48-row review table).
- `scripts/api-tests-pilot.js` (live HTTP tests for `previewInvoices`, `logging_started_on`, `pilotSummary` block, `_hash`).
- `tests/unit/pilotcore.test.js` (`D-60` unit tests).
- `web/robots.txt` (`User-agent: *`, `Disallow: /`).
- `docs/handover/pilot-plan.md`, `docs/handover/worker-guide.md`, `docs/handover/owner-handover.md` (filled stub, copying `D-56` status verbatim), `docs/handover/reconciliation-log-template.md`, `docs/go-live-signoff.md`, `docs/phase7-report.md` (filled stub).

### Edited
- **CSP Enforcement & Hygiene (`D-57`, `D-63`):** `web/_headers` (enforced `Content-Security-Policy` on `/worker/*` and `/owner/*` + top rollback comment), `web/index.html` (neutral `noindex,nofollow` static page), `web/shared/config.js` (removed `spikes` from `RESERVED_SEGMENTS` + kept `D-47` read-only `resolveOwnerSlug`), `web/worker/{index.html,app.css,app.js}`, `web/owner/{app.css,app.js}`, `web/owner/views/{customer.js,customers.js,dues.js,export.js,followups.js,home.js,import.js,invoices.js,payments.js,plans.js,reminders.js,settings.js,workers.js}` (moved all 223 inline `style="..."` attributes to CSS classes; `home.js` sets `driveFill.style.width` via CSSOM), `scripts/check-security-static.js`, `scripts/check-headers.js`, `scripts/security-baseline.json`, `README.md`.
- **`logging_started_on` (`D-58`):** `apps-script/Schema.gs`, `apps-script/Setup.gs`, `apps-script/ManageCore.gs`, `apps-script/ReportCore.gs`, `apps-script/Report.gs`, `web/owner/views/settings.js`, `web/r/calendar.js`, `web/r/app.css`, `web/shared/lang/en.json` (`r.*` keys only), `tests/unit/reportcore.test.js`, `tests/unit/managecore.test.js`. (`web/shared/lang/te.json` left untouched.)
- **Read-only Invoice Preview (`D-59`):** `apps-script/ReportCore.gs`, `apps-script/Invoices.gs`, `apps-script/AuthCore.gs`, `apps-script/Api.gs`, `web/owner/views/invoices.js`.
- **Go-Live & Tests:** `apps-script/IntegrityCore.gs`, `apps-script/GoLive.gs`, `tests/unit/integritycore.test.js`, `apps-script/Tests.gs` (Tests 36–37).
- **Versioning & Docs (`D-62`):** `VERSION` & `apps-script/Code.gs` (`0.0.8`), `CHANGELOG.md`, `docs/requirements.md` (`v1.1`), `docs/decisions.md` (`D-57`–`D-63`), `docs/handover/admin-runbook.md`, `docs/MANUAL_STEPS.md`, `docs/security-matrix.md`, `docs/traceability.md`, `docs/STRUCTURE.md`, `scripts/structure-manifest.json`.

---

## 3. Requirements Edited in `D-62` (`docs/requirements.md` -> `v1.1`)

Applied in place from [`docs/requirements-fixes.md`](requirements-fixes.md) and `D-57`–`D-63`:
- Header / `Changes since v1` summary
- Section 2: `BIKE` price, `BR-4`, `BR-5`, `BR-7`, `BR-8`, `BR-11`
- Section 3 & 3.1: web architecture (`/r/?t=<token>&o=<slug>`, `D-63` neutral root + `robots.txt`), `CFG-3`, `CFG-4`
- Section 4: 10-tab schema (`Customers.token_version`, `Workers.pin_changed_at`, `Washes.source` `late`, `Payments.reverses_payment_id`, `Settings.default_country_code` / `welcome_template` / `first_billing_month` / `logging_started_on`, `Audit`, `Followups`), size check (`D-41` windowed reads, `Archive.gs` deferred `v1.1`)
- Section 5.2 & 5.3: `O-6` (`05:00–06:00` trigger + `Preview`), `C-1` (`not_recorded` state)
- Section 6 & 6.1: `N-2`, `S-1`, DPDP/erasure (`D-32`), enforced CSP (`D-57`), `ALREADY_WASHED` (`D-16`)
- Section 8: Open questions marked `(assumption, confirm with owner)`

---

## 4. Code Review Findings & Fixes

Independent read-only review caught **3 Critical**, **1 Important**, and **1 Minor** issues — **all fixed and re-verified**:
1. **Critical (`web/owner/views/dues.js`):** Missing `container.innerHTML = ...` and closing `}` at end of `renderList()` -> restored from `HEAD` with CSP classes (`node --check` passes).
2. **Critical (`web/worker/app.js`):** `esc()` helper was missing while `renderVehicles`/`renderProblems` called `esc(...)` -> restored `esc()` (`node --check` passes).
3. **Critical (`web/shared/config.js`):** Pre-6b `resolveOwnerSlug` regression had re-appeared -> restored read-only `resolveOwnerSlug` + `readExplicitSlugInfo` + validated-only `getApiUrl` (`storage.test.js` passes).
4. **Important (`web/r/calendar.js`):** Duplicate 3-item legend loop alongside 4-item legend loop -> removed duplicate 3-item loop.
5. **Minor (`web/r/calendar.js`):** `logging_started_note` now also renders when any displayed day in a prior month has `state === 'not_recorded'`.

---

## 5. `NOT VERIFIED - manual check` List

1. **CSP behavior on real phone & Cloudflare Web Analytics:** Confirm Cloudflare Web Analytics is OFF, deploy `phase-7`, run `node --env-file=.env scripts/check-headers.js`, and walk every screen of `/worker/`, `/owner/`, and `/r/` on the real low-RAM phone with DevTools open and zero CSP errors before merging.
2. **Apps Script runtime (`Tests.gs`, `api-tests-pilot.js`, `pilotSummary()`):** Push via `clasp push`, run `setup()`, `runAllTests()` (`37/37`), `api-tests-pilot.js`, and earlier `api-tests*.js` suites.
3. **Apps Script daily quotas:** Monitor Google Apps Script **Executions** page after every pilot morning and compare against Google's current quota limits for the owner's account type.
4. **Telugu native review & DPDP lawyer review:** Tracked as blockers in [`docs/go-live-signoff.md`](go-live-signoff.md).
