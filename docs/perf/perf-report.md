# Performance Engineering Report — Stage 2 (`v0.0.9` on branch `perf`)

## 1. Optimisations Applied

| Commit | Change | Files | `LOCAL` Before -> After | `ESTIMATE` (Live Server / Network) | Risk | Tests Added |
|---|---|---|---|---|---|---|
| `7a0c564` | Pure chunked versioned cache helper (`D-PERF-1`, `<=60s` TTL for money tabs, `90k` char chunks, all-or-nothing reads) | `apps-script/CacheCore.gs`, `tests/unit/cachecore.test.js` | N/A (new module) | Enables caching >95 KB tables & money tabs safely | Low | `tests/unit/cachecore.test.js` (3 cases) |
| `c63279e` | Wired `CacheCore` into `Sheet.gs` (`CACHE_VER_<tab>` bumped inside write paths/locks), trimmed trailing empty rows via `getRange(1,1,lastRow,lastCol)`, enabled cached `Invoices`/`Payments`/`Customers`/`Vehicles`/`Plans`/`Settings` on read endpoints | `apps-script/Sheet.gs`, `Invoices.gs`, `Payments.gs`, `Seed.gs`, `Dashboard.gs`, `Report.gs`, `Auth.gs` | Pure Core unchanged (`<20 ms` median) | Cuts 2–6 Sheets RPCs on `owner.getHome`, `owner.getCustomer`, `owner.listDues`, `owner.listInvoices`, `customer.report` (`ESTIMATE` ~0.5–1.5 s server time saved) | Medium (`D-PERF-1` safeguards) | Existing 79 unit tests + `Tests.gs` / `api-tests-*` required live |
| `fefecb8` | Added additive `owner.bootstrap` (settings + home + followups in 1 call) and `owner.getCustomerBundle` (customer + notes + link in 1 call); wired `web/owner/` | `apps-script/AuthCore.gs`, `Api.gs`, `Dashboard.gs`, `web/owner/app.js`, `web/owner/views/home.js`, `web/owner/views/customer.js` | Pure Core unchanged | Cuts 3 round trips -> **1** on `/owner/` boot and `#customer-*` (`ESTIMATE` ~1.5–3.5 s saved) | Low | `authcore.test.js` matrix |
| `bec3c56` | Added `defer` to all `<script>` tags, `content-visibility: auto` on `.mobile-row` / `.vehicle-item`, and `120 ms` search debounce | `web/owner/index.html`, `web/worker/index.html`, `web/r/index.html`, `web/owner/app.css`, `web/worker/app.css`, `web/owner/views/dues.js`, `web/owner/views/customers.js`, `web/worker/app.js` | N/A (DOM/paint) | Faster first paint & smooth typing on 300–400 row lists on low-RAM Android | Low | `node --check` + `check-security-static.js` |
| `a01b076` | Feature-detected `createImageBitmap` `resizeWidth: 1024` for camera photos `>150 KB` and bumped `sw.js` `CACHE_NAME` to `cw-worker-v0.0.9` | `web/worker/camera.js`, `web/worker/sw.js` | N/A (browser Canvas/ImageBitmap) | ~10× lower peak decode memory on 12 MP phone cameras | Low | `node --check` + `check-security-static.js` |

*(Plus inherited on `main` from `9e286ee`/`06c3b6c`: `getSS()` per-execution memoization, 60-second in-memory `readCache` in `web/owner/app.js`, and `<link rel="preconnect">` hints.)*

---

## 2. `LOCAL` CPU Benchmark Comparison (`scripts/perf-local.js`)

| Case | Baseline Median (ms) | Stage 2 Median (ms) | Stage 2 p95 (ms) |
|---|---:|---:|---:|
| `BillingCore.generateInvoices (300 cust)` | 19.77 | 15.89 | 16.50 |
| `BillingCore.recomputeCustomer (300 cust)` | 1.64 | 1.28 | 1.80 |
| `DashboardCore.computeHome (300 cust)` | 0.31 | 0.27 | 0.32 |
| `DashboardCore.buildDuesRows+filterAndSort (300 cust)` | 0.73 | 0.59 | 0.81 |
| `ReportCore.findWindowStartRow (150k rows)` | 9.05 | 7.61 | 7.91 |
| `ReportCore.buildCalendar (windowed 12k rows)` | 0.92 | 0.81 | 1.06 |
| `WashCore.buildTodayList (400 veh)` | 0.41 | 0.37 | 0.47 |
| `ImportCore.validateImportBatch (700 rows)` | 169.75 | 143.65 | 250.15 |
| `ManageCore.buildCsv (300 cust)` | 1.19 | 1.50 | 2.20 |

---

## 3. Reverted / Deliberately Not Implemented Items
- **Reverted attempts:** None.
- **`P-003` (removing per-write `applyTextFormatToRange_`):** Deliberately **kept** because `Tests.gs` (`formula_safe_sheet_writes_d49`) cannot be executed locally without Google login; removing column formatting without live verification risked `D-49` regression.
- **`P-008` (Cold-start keep-warm trigger, Rule F):** Deliberately **not implemented**. *Proposal for owner:* an optional 5-minute time trigger calling `ping()` could reduce Apps Script cold starts, but consumes ~288 trigger executions/day (quota impact `NOT VERIFIED` against Google's current limits) and may not eliminate all cold starts.

---

## 4. Decisions Recorded
- **`D-PERF-1` (in `docs/decisions.md`):** Relaxes the Phase 5 rule against server-side caching of `Invoices` and `Payments`, allowing up to **60 seconds** in `CacheService` with: (1) chunked `90,000`-char all-or-nothing reads/writes (`CacheCore.gs`), (2) `SHEET_ID`-hashed keys, and (3) a `CACHE_VER_<tab>` counter bumped on every write/restore/seed reset (`Invoices.gs`, `Payments.gs`, `Sheet.gs`, `Seed.gs`).

---

## 5. Live Checks Required from Owner (`NOT VERIFIED` until run)
1. Push `apps-script/` (`clasp push` + New Web App version).
2. Run `runAllTests()` in Apps Script editor (`ENV = "test"`).
3. Run all `scripts/api-tests-*.js` suites (`api-tests-worker.js`, `api-tests-owner.js`, `api-tests-manage.js`, `api-tests-report.js`, `api-tests-ops.js`, `api-tests-security.js`, `api-tests-pilot.js`, `api-tests-billing.js`, `api-tests.js`).
4. Run `node --env-file=.env scripts/perf-bench.js` (with fresh `CUSTOMER_TOKEN_1`) and compare against `BASELINE_JSON` (`ping`: `1825 ms`, `owner.getHome`: `3797 ms`, `owner.getCustomer`: `4947 ms`).
5. Verify on real low-RAM Android phone: worker list from cache (`<=200 ms`), 4G wash save (`<=8 s`), zero CSP errors (including `preconnect`), and owner screens (`Home`, `Dues`, `Customer`).
