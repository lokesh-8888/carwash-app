# Performance Audit Findings — Stage 1 (`v0.0.8` on branch `perf`)

## 1. Local CPU Baseline (`LOCAL` — Node `v26.14.0`, `scripts/perf-local.js`)

| Case | Runs | Median (ms) | p95 (ms) |
|---|---:|---:|---:|
| `BillingCore.generateInvoices (300 cust)` | 20 | 19.77 | 23.18 |
| `BillingCore.recomputeCustomer (300 cust)` | 20 | 1.64 | 2.91 |
| `DashboardCore.computeHome (300 cust)` | 20 | 0.31 | 0.40 |
| `DashboardCore.buildDuesRows+filterAndSort (300 cust)` | 20 | 0.73 | 0.88 |
| `ReportCore.findWindowStartRow (150k rows)` | 20 | 9.05 | 12.29 |
| `ReportCore.buildCalendar (windowed 12k rows)` | 20 | 0.92 | 1.23 |
| `WashCore.buildTodayList (400 veh)` | 20 | 0.41 | 0.53 |
| `ImportCore.validateImportBatch (700 rows)` | 20 | 169.75 | 218.06 |
| `ManageCore.buildCsv (300 cust)` | 20 | 1.19 | 1.87 |

**Takeaway:** Pure `*Core.gs` CPU math is already `<20 ms` for all hot paths (and `<10 ms` for `150k` wash-window scanning). Live 2–5 s delays are dominated by **Apps Script HTTP round trips**, **uncached Sheet/Drive RPCs**, and **client boot/rendering overhead**.

---

## 2. Ranked Hot-Spot Findings

Ranked by `(expected gain × frequency) / risk`.

### `P-001` — Multiple Apps Script round trips on `/owner/` startup and detail screens
- **Affected:** Owner Home (`#home`), Customer detail (`#customer-*`), Customers (`#customers`), Workers (`#workers`)
- **Evidence:** `web/owner/app.js:227` (`ensureSettings()` calls `owner.getSettings`) + `web/owner/views/home.js:18-20` (`owner.getHome` + `owner.listFollowups`); `web/owner/views/customer.js:156-160` makes 3 calls (`owner.getCustomer`, `owner.customerNotes`, `owner.getReportLink`); `web/owner/views/customers.js:87-90` makes 2 calls (`owner.listCustomerDirectory`, `owner.listPlans`); `web/owner/views/workers.js:119-121` makes 2 calls (`owner.listWorkers`, `owner.workerWashCounts`).
- **Why slow:** Each Apps Script Web App `POST /exec` call pays Google's `302` redirect + V8 dispatch overhead (~800–2,000 ms floor per call).
- **Proposed fix:** Add additive `owner.bootstrap` (returns `settings` + `home` + `due_followups` in 1 call) keeping existing endpoints intact.
- **Expected gain:** `ESTIMATE`: saves 1–2 full Apps Script round trips on `/owner/` boot (~1.5–3.0 s).
- **Risk:** Low (additive endpoint, same `owner` role check). Needs Stage 2 verification via `perf-bench.js`.
- **Behaviour change?** None (purely additive; old endpoints stay unchanged).

### `P-002` — Uncached `Invoices` & `Payments` reads + `{ useCache: false }` on all 6 tabs in `owner.getCustomer` and double `Invoices` read in `customer.report`
- **Affected:** `owner.getHome`, `owner.listDues`, `owner.getCustomer`, `customer.report`, `owner.listInvoices`, `owner.listPayments`
- **Evidence:** `apps-script/Dashboard.gs:60,63` (`Invoices`, `Payments` uncached); `Dashboard.gs:120,132-137,150` (`ownerGetCustomer` passes `{ useCache: false }` on all 6 tabs + `readWashesSince`); `apps-script/Auth.gs:207` + `apps-script/Report.gs:58` (reads `Invoices` twice in one `customer.report` call); `apps-script/Sheet.gs:150` (`CacheService` skips values `>= 95,000` chars without chunking — Google limit ~100 KB, `NOT VERIFIED`).
- **Why slow:** Every uncached `readTable` executes a separate Google Sheets API `getDataRange().getValues()` RPC; double reads double the RPC cost.
- **Proposed fix:** (a) Reuse `Invoices` / `Customers` / `Vehicles` / `Plans` / `Settings` within a single request (no double reads); (b) implement `apps-script/CacheCore.gs` chunked `CacheService` with a lock-bumped data-version counter (`<=60s` TTL, `SHEET_ID`-hashed keys) for `Invoices` & `Payments` (requires `D-PERF-1` decision).
- **Expected gain:** `ESTIMATE`: cuts 2–5 Sheet RPCs per request (~500–1,500 ms server time).
- **Risk:** Medium (cache invalidation correctness on money tabs — requires strict read-after-write tests and `D-PERF-1`).
- **Behaviour change?** Relaxes Phase 5 no-money-cache rule (`D-PERF-1`, requires owner sign-off in Stage 2).

### `P-003` — Redundant per-write `applyTextFormatToRange_` RPCs on `Washes`, `Payments`, `Sheet`
- **Affected:** `worker.logWash`, `owner.recordPayment`, `owner.reversePayment`, `owner.createCustomer`, `Audit` logging
- **Evidence:** `apps-script/Sheet.gs:212`, `apps-script/Manage.gs:42`, `apps-script/Washes.gs:197`, `apps-script/Payments.gs:56,123` call `applyTextFormatToRange_` on every row write, issuing `setNumberFormat('@')` range RPCs even though `Setup.gs` formats whole columns as `'@'`.
- **Why slow:** Adds extra Sheets API `setNumberFormat` round trips inside `LockService` on every single wash/payment write.
- **Proposed fix:** Skip per-append `applyTextFormatToRange_` when `Setup.gs` column formatting + `sanitizeCellForSheet_` already protect new rows (only apply if `Tests.gs` `formula_safe_sheet_writes_d49` passes).
- **Expected gain:** `ESTIMATE`: saves 2–5 Sheets RPCs per write (~200–500 ms inside lock).
- **Risk:** Medium (must verify `D-49` formula safety in `Tests.gs`).
- **Behaviour change?** None.

### `P-004` — Render-blocking `<script>` tags in all 3 HTML shells
- **Affected:** `/owner/`, `/worker/`, `/r/` first paint
- **Evidence:** `web/owner/index.html:78-98` (21 scripts), `web/worker/index.html:89-96` (8 scripts), `web/r/index.html:95-103` (9 scripts) — none use `defer`.
- **Why slow:** Browser pauses HTML parsing to sequentially fetch/parse scripts before first paint (especially noticeable on low-RAM phones).
- **Proposed fix:** Add `defer` to `<script src="...">` tags while preserving execution order.
- **Expected gain:** `ESTIMATE`: faster first paint on low-end phones (~100–300 ms).
- **Risk:** Low (classic `defer` scripts execute in document order before `DOMContentLoaded`).
- **Behaviour change?** None.

### `P-005` — Worker app waits for network before showing usable list & missing PWA icons / stale SW cache
- **Affected:** `/worker/` reopen & offline shell (`N-5`, `W-2`)
- **Evidence:** `web/worker/sw.js:10,28-29` (`CACHE_NAME = 'cw-worker-v0.0.7'`, `icon-192.png` / `icon-512.png` absent in `web/icons/`); `web/worker/app.js` search input `oninput` (`466`) renders synchronously without debounce.
- **Why slow:** Missing icons trigger failed precache/console errors; un-debounced `renderVehicles` re-builds DOM on every keystroke on 400+ vehicles.
- **Proposed fix:** Ensure `sw.js` precaches valid shell/i18n assets with bumped cache version; debounce search input (`120 ms`); add `content-visibility: auto` on long lists; feature-detect `createImageBitmap` resize options in `camera.js`.
- **Expected gain:** `ESTIMATE`: `<200 ms` cached worker list open, smoother typing on ₹6,000 Android phones.
- **Risk:** Low.
- **Behaviour change?** None.

### `P-006` — Unthrottled search & full DOM re-renders on 300-customer lists in `/owner/`
- **Affected:** `/owner/#dues`, `/owner/#customers`
- **Evidence:** `web/owner/views/dues.js:97` and `web/owner/views/customers.js:165` rebuild the entire 300-row table + mobile-list `innerHTML` on every keystroke.
- **Why slow:** Causes layout/DOM churn on low-end Android browsers while typing.
- **Proposed fix:** Debounce search inputs (`120 ms`) and add `content-visibility: auto; contain-intrinsic-size: 64px;` on `.mobile-row` / `.vehicle-item`.
- **Expected gain:** `ESTIMATE`: smoother scrolling and search on low-end phones.
- **Risk:** Low.
- **Behaviour change?** None.

### `P-007` — Unverified `preconnect` links already present in HTML shells
- **Affected:** `web/owner/index.html:14-15`, `web/worker/index.html:14-15`, `web/r/index.html:9-10`
- **Evidence:** Added in `9e286ee` on `main` (`<link rel="preconnect" href="https://script.google.com" crossorigin>`).
- **Note:** Real-browser CSP/latency impact is `NOT VERIFIED`; verify during live device check.

### `P-008` — Cold start triggers & Google Apps Script floor (proposal only)
- **Affected:** First call after >5 min idle (`ping`, `login.*`, `worker.listToday`, `owner.getHome`)
- **Evidence:** `apps-script/Triggers.gs:8-43` only runs daily/weekly triggers (no keep-warm trigger).
- **Proposed fix:** Stage 2 Rule F: **propose only** (do not implement without owner decision) an optional 5-min `ping` trigger; quota impact `NOT VERIFIED`.

---

## 3. Baseline Already Present on `main`
Note that `main` already includes from `9e286ee` / `06c3b6c`:
- `Promise.all` for `owner.getHome` + `owner.listFollowups` in `web/owner/views/home.js:18-21`
- `getSS()` per-execution memoization in `apps-script/Sheet.gs:11-26`
- 60-second in-memory `readCache` in `web/owner/app.js:65-155`
- Cached `Customers` / `Settings` / `Plans` in `ownerGetHome` and `ownerListDues` (`apps-script/Dashboard.gs:59-101`)
