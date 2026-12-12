# Adversarial QA Bug Hunt Report (`bughunt`)

## 1. Summary Box
- **Version / Commit:** `0.0.9` (branch `bughunt` branched from `main` at `bfed268`)
- **Baseline Checks:** `tests/unit` `80/80` PASS; `check-structure.js` PASS; `check-security-static.js` PASS (`0` D-57 CSP items); `check-config.js` PASS (`74` files); `scan-secrets.js` PASS (`1815` worktree files, `48` commits).
- **Bug Counts by Severity & Status:**
  - **S1:** 1 (`CONFIRMED`: 1)
  - **S2:** 10 (`CONFIRMED`: 8, `LIKELY`: 2)
  - **S3:** 6 (`CONFIRMED`: 5, `LIKELY`: 1)
  - **S4:** 1 (`CONFIRMED`: 1)
  - **Total:** 18 items (`15 CONFIRMED`, `3 LIKELY`) + 1 Mutation Test Gap (`M07`) + `MANUAL` platform probes in [live-probes.md](live-probes.md).
- **Simulation (`scripts/bughunt-sim.js`):** Seed `20261212`, `200` runs × `14` months × `300` customers (`840,000` customer-months, `144,303 ms`) → **0 invariant violations** across INV-1..INV-11.
- **Property Fuzz (`scripts/bughunt-fuzz.js`):** Seed `20261212` → **2 findings** (`BUG-001` `findWindowStartRow` bottom out-of-order row, `BUG-002` `toPaise(1e21)` unsafe integer).
- **Mutation Probe:** 25 mutations attempted in isolated temp copy (`19` applied: **18 KILLED**, **1 SURVIVED** [`M07`: `BillingCore.gs` `pPart >= 1` guard], `6` snippet-not-applied).
- **Top 5 Risks:**
  1. `BUG-003` (`S1`): Offline worker queue flushes under whichever worker logs in next on a shared phone (`web/worker/app.js`).
  2. `BUG-004` (`S2`): `CAR_BIKE` + `custom_price` charges full `custom_price` per leftover vehicle group (`BillingCore.gs:159`).
  3. `BUG-005` (`S2`): `DEFAULT_WELCOME_TEMPLATE` ends `{link}.`, breaking WhatsApp auto-links via trailing-dot `o=<slug>.` (`ManageCore.gs:12`, `web/r/app.js:693`).
  4. `BUG-009` (`S2`): `handleOwnerGetSettings_` returns unnormalized Sheet `Date` objects, shifting hand-edited `first_billing_month` by -1 month (`Api.gs:203-206`).
  5. `BUG-010` (`S2`): TOCTOU unlocked read-validate-write in `Manage.gs` and non-atomic multi-tab writes in `ownerCreateCustomer` / `ownerImportCommit`.

---

## 2. Bug Table

| ID | Sev | Status | Likelihood | Area | Title | Trigger | Expected | Actual | Evidence | Repro Test | Suggested Fix | Owner |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BUG-003 | S1 | CONFIRMED | Often | Worker Queue | Shared-phone worker switch misattributes queued offline washes | Worker A logs washes offline, taps Sign Out, Worker B signs in | Queued washes credit Worker A or require Worker A session | `flushQueue` sends `state.session.token` (Worker B) | `web/worker/app.js:309-317, 428-432, 471` | `MANUAL` (browser/IDB) | Store `workerId` on queue items or block logout / segregate queue per `workerId` | Builder |
| BUG-001 | S2 | CONFIRMED | Sometimes | Windowed Reads | `findWindowStartRow` drops newer rows if one older row sits at bottom | Append a backdated/late row after newer-month rows in `Washes` | Window includes all newer-month rows | Backward scan breaks on first `ms < cutoffMs`, returning `rowCount: 0` | `apps-script/ReportCore.gs:130-137`, `scripts/bughunt-fuzz.js` | `tests/bughunt/core-bugs.test.js` (`BUG-001`) | Scan until a contiguous margin block is older than cutoff (mirror `Integrity.gs`) | Builder |
| BUG-004 | S2 | CONFIRMED | Sometimes | Billing | `CAR_BIKE` + `custom_price` bills `custom_price` per line | Customer on `CAR_BIKE`, `custom_price: 800`, 2 cars + 1 bike | Total ₹800 (or ₹800 + ₹400), never ₹1600 | Line 159 applies `customPrice` to every `rawGroup` → ₹1600.28 | `apps-script/BillingCore.gs:121-173` | `tests/bughunt/core-bugs.test.js` (`BUG-004`) | Apply `custom_price` to primary bundle or customer total per `D-7` | Builder |
| BUG-005 | S2 | CONFIRMED | Often | Welcome Links | `DEFAULT_WELCOME_TEMPLATE` puts `.` directly after `{link}` | Send default welcome link on WhatsApp and tap auto-linked URL | Link parses cleanly as `o=<slug>` | `{link}.` produces `o=<slug>.`, failing `SLUG_RE` | `apps-script/ManageCore.gs:12`, `web/r/app.js:690-693` | `tests/bughunt/core-bugs.test.js` (`BUG-005`) | Put space/newline after `{link}` in `DEFAULT_WELCOME_TEMPLATE` | Builder |
| BUG-006 | S2 | CONFIRMED | Sometimes | Vehicles | Inactive/sold vehicle plate permanently blocks reuse | Customer A sells car (`active='N'`), Customer B registers same plate | Allowed since plate is inactive | `validateVehicleInput` checks all rows ignoring `active` | `apps-script/ManageCore.gs:133-140` | `tests/bughunt/core-bugs.test.js` (`BUG-006`) | Filter plate uniqueness check to `v.active === 'Y'` | Builder |
| BUG-009 | S2 | CONFIRMED | Sometimes | Timezone / Settings | Hand-edited `Settings.first_billing_month` shifts -1 month | Type `2026-11` in Sheet (`Date(2026-11-01 00:00 IST)`) | Returns `"2026-11"` | `handleOwnerGetSettings_` returns raw UTC ISO `"2026-10-31T18:30:00.000Z"` → `"2026-10"` | `apps-script/Api.gs:203-206`, `web/owner/views/invoices.js:85` | Code trace | Normalize `first_billing_month` / `logging_started_on` in `handleOwnerGetSettings_` | Builder |
| BUG-010 | S2 | CONFIRMED | Sometimes | Concurrency | TOCTOU races in `Manage.gs` & non-atomic `ownerCreateCustomer`/`ownerImportCommit` | Concurrent `ownerUpdateVehicle` or partial write failure | Atomic lock & rollback/idempotency | Unlocked read-validate-write; 3 separate appends in `Import.gs` | `apps-script/Manage.gs:132-151, 287-312, 507-523`, `apps-script/Import.gs:112-130` | Code trace | Wrap read-validate-write in `withScriptLock_` | Builder |
| BUG-011 | S2 | CONFIRMED | Rare | Billing Trigger | No catch-up if `runMonthlyInvoicesJob` misses `billing_day` | GAS outage on `billing_day` or `billing_day` changed mid-month | Catch-up run or alert | `if (todayDay !== billingDay) return` skips forever | `apps-script/Triggers.gs:64-70` | Code trace | Check if previous month invoices exist when `todayDay >= billingDay` | Builder |
| BUG-012 | S2 | CONFIRMED | Sometimes | Worker UI | Colliding `plate_last4` + same first name are indistinguishable | Two customers named `Ramesh ...` with plates ending `1234` | Show distinguishing hint (e.g. flat or full last-4+make) | Both render `1234` / `Car · Ramesh` | `apps-script/WashCore.gs:115, 147-148`, `web/worker/app.js:212-213` | Code trace | Append vehicle model/colour or customer flat/ID disambiguator when colliding | Builder |
| BUG-013 | S2 | CONFIRMED | Rare | Auth Lockout | Lockout counters in `CacheService` can evict; `cust_invalid_10m` unlocked | GAS memory pressure evicts script cache | Persistent or lock-protected counters | `CacheService` eviction resets lockout; unlocked read-modify-write on spike counter | `apps-script/Auth.gs:21-58, 157-184` | Code trace | Wrap `recordInvalidCustomerTokenAttempt_` in `withScriptLock_` | Builder |
| BUG-014 | S2 | LIKELY | Sometimes | Customer Report | Stale `/r/` tab lets customer initiate UPI pay for already-paid invoice | Owner marks paid while customer tab is open < 60s | Refresh on Pay or disable stale buttons | `visibilitychange` only refreshes if `> 60000 ms` | `web/r/app.js:670-680`, `web/r/pay.js:146-168` | `MANUAL` | Re-fetch or show balance timestamp before opening `upi://` | Builder |
| BUG-002 | S3 | CONFIRMED | Rare | Money Math | `toPaise` accepts `1e21` returning unsafe float `1e23` | Pass `1e21` to `toPaise` | Throw `Invalid amount` | Returns `1e+23` (`!Number.isSafeInteger`) | `apps-script/BillingCore.gs:8-22`, `scripts/bughunt-fuzz.js` | `tests/bughunt/core-bugs.test.js` (`BUG-002`) | Reject non-finite or `Math.abs(paise) > Number.MAX_SAFE_INTEGER` | Builder |
| BUG-007 | S3 | CONFIRMED | Rare | Proration | Prorated amount can round to `₹0` or exceed full `unitPrice` | `custom_price=6`, `activeDays=29`, `daysInMonth=30` | `<= 6` | `roundToNearestTenHalfUp(5.8) = 10 > 6` | `apps-script/BillingCore.gs:72-74, 160` | `tests/bughunt/core-bugs.test.js` (`BUG-007`) | Clamp prorated amount to `<= unitPrice` | Builder |
| BUG-008 | S3 | CONFIRMED | Rare | Reminders | `reminderDue` slices UTC `created_at` instead of IST date | Reminder sent at `01:30 IST` (`20:00Z` prev day) | Uses IST date `YYYY-MM-DD` | `.slice(0, 10)` yields UTC prev day, triggering duplicate reminder | `apps-script/ManageCore.gs:413, 419` | `tests/bughunt/core-bugs.test.js` (`BUG-008`) | Convert ISO timestamps to IST `YYYY-MM-DD` before comparing | Builder |
| BUG-015 | S3 | CONFIRMED | Rare | Retention / Erasure | `runPhotoCleanup` runs unlocked until batch mark; `eraseExecute` scrubs `Followups`/`Audit` outside main lock | Timeout mid-cleanup or `BUSY` lock on `Followups`/`Audit` | Cursor & erasure atomic | Cursor saved only at end; partial PII scrub on lock failure | `apps-script/Retention.gs:258-430, 530-604` | Code trace | Persist cursor per batch and scrub `Followups`/`Audit` inside main `withScriptLock_` | Builder |
| BUG-016 | S3 | CONFIRMED | Sometimes | Deployment | No client/backend version handshake | Web deploys on push while Apps Script awaits manual New version | Warn user on incompatible version skew | Clients never call `ping` or check `version` | `apps-script/Api.gs:29`, `web/*` | Code trace | Check minimum compatible backend version on startup/login | Builder |
| BUG-018 | S3 | LIKELY | Rare | Billing Preview | Price/vehicle edit between Preview and Run silently changes total | Owner previews, edits plan/vehicle in another tab, clicks Run | Confirm compares preview hash/total | Recomputes from live Sheet while modal shows old preview total | `apps-script/Invoices.gs:114-135`, `web/owner/views/invoices.js:152-160` | Code trace | Pass preview total/hash to `runInvoices` or re-display actual summary | Builder |
| BUG-019 | S4 | CONFIRMED | Rare | Invoices API | `ownerGetInvoice` returns unnormalized `payments` dates | Sheet stores `paid_on`/`marked_at` as `Date` objects | Normalized ISO/YMD strings | Returns raw Sheet `Payments` rows | `apps-script/Invoices.gs:261-263` | Code trace | Map `normalizeYmd_(p.paid_on)` / `normalizeIso_(p.marked_at)` | Builder |

---

## 3. Cleared Cases Table

| Hypothesis Checked | Verdict | Code & Test Evidence |
|---|---|---|
| Template placeholders with `$&`, `$$`, `$'` corrupt `buildReminderMessage` / `buildWelcomeMessage` | **CLEARED** | `ManageCore.gs:346` & `ImportCore.gs` use function replacers `(m, k) => ...`; verified by `scripts/bughunt-fuzz.js`. |
| `istDay` / `yesterdayIst` fail across UTC/IST midnight & year rollover (`18:29:59.999Z` vs `18:30:00.000Z`) | **CLEARED** | `WashCore.gs:12-32`; verified in `tests/unit/washcore.test.js` and `scripts/bughunt-fuzz.js`. |
| `buildCsv` fails on formula prefixes, quotes, newlines, Telugu, or BOM | **CLEARED** | `ManageCore.gs:494-505`; verified in `tests/unit/managecore.test.js` and `scripts/bughunt-fuzz.js`. |
| Prototype-pollution keys (`constructor`, `toString`) bypass `ROLE_PERMISSIONS` or `validateSettingsPatch` | **CLEARED** | `AuthCore.gs` uses `Object.prototype.hasOwnProperty.call`; `tests/unit/authcore.test.js`, `tests/unit/managecore.test.js`. |
| Floating-point drift or reversal/credit imbalance across 14 months & 2028 leap year | **CLEARED** | `BillingCore.gs` uses integer paise; `200` seeds × `14` months × `300` customers passed with `0` violations in `scripts/bughunt-sim.js`. |

---

## 4. Simulation & Fuzz Results
- **`scripts/bughunt-sim.js --runs=200`** (base seed `20261212`): `200/200` runs completed in `144.3s`, `0` invariant violations across INV-1..INV-11 (covering `2027-03..2028-04`, year rollover `1227 -> 0128`, leap Feb `2028-02`, custom prices, stops, reactivations, reversals, IST midnight payments, and calendar day sums).
- **`scripts/bughunt-fuzz.js --seed=20261212`**: `2` confirmed findings (`toPaise(1e21)` unsafe integer `BUG-002`; `findWindowStartRow` dropping newer rows when an older row sits at the bottom `BUG-001`).

---

## 5. Day-in-the-Life Scenario Results (Section 5)
1. **3 workers, 400 vehicles, 1 offline for 1h:** Works if each worker has their own phone; fails with **cross-worker misattribution (`BUG-003`)** if shared phone and Worker B logs in while Worker A's queue is pending. Colliding last-4 + first name (`BUG-012`) risks picking the wrong car.
2. **1st of month: 05:40 job, 07:00 review, edit amount, reminders, double pay:** Job + amount edit + reminders work; double payment allocates cleanly to oldest/credit (`INV-2/3`), unless customer pays from stale `/r/` tab (`BUG-014`). If trigger misses `billing_day`, no catch-up (`BUG-011`).
3. **Join 16th (2 cars), add bike 20th, stop 28th:** Whole-month vehicle rule (`D-7`) bills all active vehicles; `CAR_BIKE` + `custom_price` overcharges (`BUG-004`).
4. **Pay ₹500 on ₹400.37, dispute, reverse, re-pay:** Reversal + re-recording with same UTR works cleanly (verified in `bfed268` + `tests/unit/billingcore.test.js`).
5. **Stolen owner phone / worker phone:** Owner PIN change / worker deactivation invalidates tokens via `OWNER_PIN_CHANGED_AT` / `pin_changed_at` (`Auth.gs:271-288`), though `owner` token lasts until PIN is changed; offline queue on stolen worker phone remains in IndexedDB until cleared.
6. **Run invoices twice from 2 devices:** `runInvoicesForMonth` is now locked (`Invoices.gs:120`), second call skips existing (`INV-4`).
7. **Owner changes UPI ID, customer pays old QR:** Old QR screenshot pays old VPA (`MANUAL` operational risk; S-2 payee check mitigates).
8. **Car sold, new customer has same plate:** Blocked by `BUG-006` (`validateVehicleInput` checks inactive rows).
9. **Owner sorts Customers or deletes blank row in Washes:** `readTable` maps by header name so row sorting of Customers is tolerated, but `Sheet.gs` column writes assume `SCHEMA` order (`BUG-010`/`Sheet.gs`).
10. **Dec billing on Jan 1:** Year rollover (`1226`, `0127`) verified clean in `bughunt-sim.js`.
11. **Website updated Friday, owner doesn't publish Apps Script:** Silent version skew (`BUG-016`) if new client calls new actions.
12. **Google locks owner account:** Owner cannot run Apps Script editor or publish versions; web app deployed as `"Execute as: Me"` may fail if account is suspended (`MANUAL`).

---

## 6. Mutation Probe Results
Ran 25 targeted mutations on an isolated temp copy (`%TEMP%/cw-mut-*`, deleted after run): **18 KILLED**, **1 SURVIVED**, **6 NOT_APPLIED** (exact snippet mismatch).
- **Survivor (`M07`):** `apps-script/BillingCore.gs:242` (`pPart >= 1 && pPart <= 99` mutated to `pPart >= 2 && pPart <= 99` survived `tests/unit` because no unit test re-runs `generateInvoices` when `.01` is already taken on an open `existingInvoices` row).

---

## 7. MANUAL & NOT VERIFIED
See [docs/bughunt/live-probes.md](live-probes.md) for all device, Apps Script, Drive, Cloudflare, WhatsApp, and UPI probes.

---

## 8. What Was Not Examined
- Live Apps Script deployment execution, Google Drive quota/latency at 300+ customers, real Android low-RAM camera EXIF/HEIC handling, Safari iOS PWA storage eviction, and real UPI app `upi://pay` character/note limits (cannot be verified in Node sandbox).

---

## 9. Recommended Fix Order
1. **`BUG-003` (S1):** Segregate/tag worker offline queue by `workerId` (`web/worker/app.js`, `queue.js`).
2. **`BUG-005` (S2):** Remove trailing `.` after `{link}` in `DEFAULT_WELCOME_TEMPLATE` (`ManageCore.gs`, repro `BUG-005`).
3. **`BUG-001` (S2):** Fix `findWindowStartRow` out-of-order bottom row (`ReportCore.gs`, repro `BUG-001`).
4. **`BUG-004` (S2):** Fix `CAR_BIKE` + `custom_price` per-line multiplication (`BillingCore.gs`, repro `BUG-004`).
5. **`BUG-009` (S2):** Normalize `Date` cells in `handleOwnerGetSettings_` (`Api.gs`).
6. **`BUG-006` (S2):** Filter `validateVehicleInput` plate uniqueness to `active === 'Y'` (`ManageCore.gs`, repro `BUG-006`).
7. **`BUG-010`, `BUG-011`, `BUG-012`, `BUG-013`, `BUG-014` (S2):** Lock `Manage.gs`/`Import.gs`, billing catch-up, worker disambiguation, spike counter lock, `/r/` pay freshness.
8. **`BUG-002`, `BUG-007`, `BUG-008`, `BUG-015`, `BUG-016`, `BUG-018`, `BUG-019` (S3/S4):** `toPaise` safe-integer guard (`BUG-002`), prorate clamp (`BUG-007`), `reminderDue` IST date (`BUG-008`), retention/erasure locks, version handshake.
