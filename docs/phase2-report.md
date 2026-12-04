# Phase 2 Report — Billing engine (`v0.0.3`)

## Requirement Coverage

| ID | Requirement | Status | What I verified | What you must verify by hand |
| --- | --- | --- | --- | --- |
| `BR-1` | Plan price changes don't alter past invoices | Implemented | `billingcore.test.js` verifies `line_items_json` snapshot is unchanged after `Plans` change and re-run is idempotent. | `api-tests-billing.js` Test 2. |
| `BR-2` | Per-customer `custom_price` override | Implemented | `billingcore.test.js` verifies `custom_price` overrides per line (`price_source: 'custom'`). | Golden set `CW003-1126` (`350.xx`). |
| `BR-3` | Multi-vehicle lines & total | Implemented | `billingcore.test.js` & `golden-set.json` verify `CW005` (2 cars) and `CAR_BIKE` bundles/leftovers. | `api-tests-billing.js` Test 1 (`CW005-1126` = `800.xx`). |
| `BR-4`, `BR-5` | Fixed monthly fee, `CW###-MMYY` ref | Implemented | `billingcore.test.js` verifies `makeInvoiceRef` for 3- and 4-digit customer IDs. | `api-tests-billing.js` Test 1. |
| `BR-6`, `BR-7` | Pro-rating (round-to-10 half-up), stopping | Implemented | `proration.test.js` verifies 28/29/30/31-day months, half-up at `x5`, zero-total skip, stopped `CW006`. | `api-tests-billing.js` Tests 1 & 6. |
| `BR-8` | Unique paise (`1..99`, best-effort) | Implemented | `billingcore.test.js` tested 150 identical-price customers: **99 unique paise**, **51 `PAISE_REUSED`**, 0 errors, deterministic. | `api-tests-billing.js` Test 1. |
| `BR-9`, `BR-10` | Derived status & oldest-unpaid allocation | Implemented | `billingcore.test.js` verifies `Unpaid`, `Partial`, `Paid`, `Overpaid`, credit absorption, targeted `invoice_ref`. | `api-tests-billing.js` Tests 3 & 6. |
| `BR-11`, `S-5` | Append-only `Payments`, reversing rows | Implemented | `Payments.gs` appends negative reversal with `reverses_payment_id`; `Tests.gs` verifies original unchanged. | `api-tests-billing.js` Tests 5 & 9 + Sheet check. |
| `BR-12` | 90-day photo proof | N/A | Deferred to Phase 6 (`Photos.gs` cleanup). | — |
| `S-3` | No auto-mark paid; only `owner.recordPayment` | Implemented | Only `owner.recordPayment` creates positive payments; status is always derived by `recomputeCustomer()`. | `api-tests-billing.js` Test 9 (`markPaid`, `setStatus` -> `NOT_ALLOWED`). |
| `S-4` | Unique UTR across `Payments` | Implemented | `billingcore.test.js` verifies case-insensitive trimmed UTR uniqueness (ignoring reversal rows). | `api-tests-billing.js` Test 4. |
| `N-7`, `N-10` | Audit trail, batched reads/writes, `LockService` | Implemented | All invoice/payment/reversal actions write `Audit` rows and run under `withScriptLock_` with single `setValues`. | Inspect `Audit` tab after `api-tests-billing.js`. |
| `O-6`, `O-8`, `O-9` (backend) | Monthly trigger + edit/send + payment + reversal | Implemented | `Triggers.gs` (`installBillingTrigger`, `runMonthlyInvoicesJob`), `Invoices.gs`, `Payments.gs`. | `setup()` trigger check + `api-tests-billing.js` Tests 3–8. |

## Edits to Phase 1 Files
- `apps-script/Schema.gs`: Added `reverses_payment_id` at the end of `SCHEMA.Payments` (`D-11`).
- `apps-script/Setup.gs`: Added idempotent missing-column migration for existing tabs (`D-11`) and replaced the invoicing TODO with `installBillingTrigger()`.
- `apps-script/Api.gs`: Added the 8 owner-only Phase 2 actions to `ROLE_PERMISSIONS` and `dispatchAction()`, and updated `ping` to return `VERSION`.
- `apps-script/Seed.gs`: Added editor-only `resetBillingTestData()` guarded by `ENV === "test"`.
- `apps-script/Tests.gs`: Added 4 Phase 2 tests (`payments_has_reverses_payment_id`, `single_billing_trigger`, `invoice_gen_idempotent`, `reversal_preserves_original`).
- `apps-script/Code.gs`: Updated `VERSION` to `'0.0.3'`.

## Code Review Findings & Fixes (Money, Rounding, Concurrency, Append-Only)
- **Finding 1 (Current-month guard vs `2026-12` live test):** Because the current calendar month is `2026-12`, calling `owner.runInvoices { month: "2026-12" }` live triggers the `D-9` current-month guard (`BAD_REQUEST`). **Resolution:** Kept the strict `D-9` guard in `BillingCore.gs` and updated `scripts/api-tests-billing.js` Test 6 to assert `BAD_REQUEST` when `curMonth <= "2026-12"` (while `tests/unit/billingcore.test.js` tests `2026-12` credit absorption with `now = "2027-01-01"`).
- **Finding 2 (Double-lock avoidance):** `ownerRecordPayment` and `ownerReversePayment` write to `Payments` inside `withScriptLock_` directly rather than calling `appendRows()` (which also acquires `withScriptLock_`), preventing re-entrant lock issues, and then call `recomputeAndPersistCustomers_()` to update the 4 contiguous derived columns in `Invoices` in one `setValues` call.
- **Finding 3 (Integer paise precision):** All money comparisons, allocations, and balances in `BillingCore.gs` use integer paise (`toPaise` / `fromPaise`) to avoid IEEE-754 floating-point drift.

