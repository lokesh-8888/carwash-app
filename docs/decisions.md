# Decision Log

| ID | Date | Decision | Reason | Status |
| --- | --- | --- | --- | --- |
| D-1 | 2026-12-04 | Add a 9th `Audit` tab in the Google Sheet. | Required to satisfy `N-7` (every write records who/when) and `S-1` (log every VPA change). | DECIDED |
| D-2 | 2026-12-04 | Apps Script Web App `/exec` URL lives in `web/owners.json`; secrets stay in Script Properties. | Static frontend needs the `/exec` URL before making any call (`CFG-3`); endpoint is harmless because every call enforces token/PIN checks (`S-10`). | DECIDED |
| D-3 | 2026-12-04 | `/owner/` has no service worker (`sw.js`) and uses `Cache-Control: no-store`. | Owner pages may be opened on shared phones; cached owner data would leak across sessions (Section 3). | DECIDED |
| D-4 | 2026-12-04 | Where follow-ups (`O-11`: note + next follow-up date) and `"Reminded <date>"` (`O-10`) are stored. Section 4 has no tab or columns for them. Options: add columns to `Customers`, or add a `Followups` tab. Decide before Phase 4. | Needed for `O-10` and `O-11` without breaking `Schema.gs` in Phase 4. | OPEN |
| D-5 | 2026-12-04 | Add `"late"` to `Washes.source` values (`app`, `manual`, `late`). | Aligns `Schema.gs` with `W-6` ("Forgot to log" yesterday). | DECIDED |
| D-6 | 2026-12-04 | `N-11` tap targets mean at least `48 px` (`min-height: 48px`). | Standard mobile accessibility minimum tap target size for 720p Android phones. | DECIDED |
| D-7 | 2026-12-04 | Invoice line model: `CAR_BIKE` bundles 1 car + 1 bike (`CAR`/`BIKE` for leftovers), custom plans apply per vehicle, `custom_price` overrides per line, missing/inactive price skips with `NO_PRICE`. | Deterministic multi-vehicle billing (`BR-2`, `BR-3`). | DECIDED (assumption, confirm with owner) |
| D-8 | 2026-12-04 | Unique paise (`1..99`) is best-effort per whole-rupee amount among open invoices; if all 99 are taken, reuse `p0` and flag `PAISE_REUSED`. | Supports >99 customers at the same price without failing (`BR-8`). | DECIDED (assumption, confirm with owner) |
| D-9 | 2026-12-04 | Eligibility & pro-rating by inclusive `start_date`/`end_date`; round each line half-up to nearest ₹10; skip zero totals (`skipped_zero`); `active=N` with blank `end_date` -> `INACTIVE_NO_END_DATE`; past months only. | Consistent monthly billing (`BR-6`, `BR-7`). | DECIDED (assumption, confirm with owner) |
| D-10 | 2026-12-04 | Daily trigger at `05:00–06:00` IST runs `runMonthlyInvoicesJob()` when day-of-month equals `Settings.billing_day`; `owner.runInvoices` is manual fallback. | Apps Script time triggers fire anywhere inside the 1-hour window. | DECIDED |
| D-11 | 2026-12-04 | Add `reverses_payment_id` at the end of `Payments` in `Schema.gs`; `setup()` appends missing columns to existing tabs idempotently. | Cleanly links reversing rows to original payments (`BR-11`, `S-5`). | DECIDED |
| D-12 | 2026-12-04 | Credit and allocation are derived from scratch via `recomputeCustomer()` and written to the 4 contiguous `Invoices` columns (`status`, `amount_received`, `balance`, `days_overdue`) in one `setValues` call. | Prevents drift across payments, reversals, and new invoices (`BR-9`, `BR-10`). | DECIDED |
| D-13 | 2026-12-04 | `wash_id` is generated on the phone (`crypto.randomUUID` / 24+ char random) and used as idempotency key; duplicate `wash_id` returns `{ duplicate: true }` and writes nothing. | Prevents duplicate washes on offline queue retries (`W-5`). | DECIDED |
| D-14 | 2026-12-04 | `worker.logWash` uploads photo to Drive **outside** `LockService`, then acquires lock to re-check duplicates and append `Washes`; trashes uploaded file if duplicate or append fails. | Keeps slow Drive I/O out of the 10 s script lock (`N-10`). | DECIDED |
| D-15 | 2026-12-04 | `washed_at` is IST (`+05:30`); `today` accepts `capturedAt` within `[now - 36h, now + 5m]` else `now` (`clock_adjusted` in Audit); `yesterday` sets yesterday `23:59:00 IST` and `source = "late"`. | Handles phone clock skew and `W-6` late logging cleanly. | DECIDED |
| D-16 | 2026-12-04 | Same vehicle on same IST day returns `ALREADY_WASHED` unless `confirmAgain: true`; inactive vehicle/customer returns `NOT_FOUND`. | Prevents accidental double-logging (`W-4`). | DECIDED |
| D-17 | 2026-12-05 | Home counts (`unpaid`, `partial`) are per customer; `total_due` sums positive invoice balances in paise; `collected_this_month` sums payments/reversals with `paid_on` in current IST month. | Keeps Home cards consistent with `Dues` and `Payments` (`O-1`). | DECIDED |
| D-18 | 2026-12-05 | Dues list is per customer (`unpaid`, `partial`, `paid`, `credit`, `no_invoice`), sorted by `days_overdue` desc, `total_due` desc, `name` asc; inactive customers appear only if open balance > 0 (`BR-7`). | Supports fast scanning of 300+ customers (`O-2`). | DECIDED |
| D-19 | 2026-12-05 | Customer page shows full plates for owner, last 30 washes with on-demand `getPhoto` modal (never 30 at once), and "Photo removed" when `photo_deleted = Y` or age > `photo_retention_days`. | Respects `phase0-report.md` photo performance limit (`O-3`). | DECIDED |
| D-20 | 2026-12-05 | Drive usage (`DriveApp.getStorageUsed() / getStorageLimit()`) cached 10 min in `CacheService`; warns at `>=80%`; shows "not available" if limit unavailable/0. | Avoids repeated Drive quota calls (`N-3`). | DECIDED |
| D-21 | 2026-12-05 | Mark Paid screenshot upload reuses `web/worker/camera.js` as-is + `uploadPhoto`, storing `fileId` in `Payments.screenshot_file_id`. | Reuses tested compression without duplicating code (`O-8`). | DECIDED |

## Requirements Updates Needed (from Phase 2 Decisions)
- **Section 4 (`Payments` columns):** Add `reverses_payment_id` at the end of the `Payments` column list (`D-11`).
- **BR-8 (Unique amount):** Note that paise uniqueness (`1..99`) is best-effort per whole-rupee amount (`PAISE_REUSED` flag when >99 open invoices share a rupee amount, `D-8`).
- **O-6 (Invoice trigger window):** Note that the daily trigger runs in the `05:00–06:00` IST window (`D-10`).
- **Section 6 (`N-11`):** Fix typo `<=48 px` to `>=48 px` (`D-6`).
- **Section 4 (`Washes.source`):** Add `late` alongside `app`/`manual` (`D-5`, `D-15`).
- **Error codes:** Document `ALREADY_WASHED` in the API error code list.

