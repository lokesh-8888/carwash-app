# Phase 4a Report — Owner money screens (`v0.0.5-a`)

## Requirement Coverage

| ID | Requirement | Status | What I verified | What you must verify on devices |
| --- | --- | --- | --- | --- |
| `O-1` | Home (total due, collected, unpaid, partial, washes today) | Implemented | `dashboardcore.test.js` & `Tests.gs` verify exact paise sums & per-customer counts (`D-17`). | Compare each Home number against the TEST Sheet by hand; tap cards to jump to Dues. |
| `O-2` | Dues list (filters, search, days_overdue sort, 300 rows <=3 s) | Implemented | `dashboardcore.test.js` verifies filters, sort order, and inactive-with-balance (`D-18`); `dues.js` builds DOM in one pass. | Benchmark 300 customers (`seedLoadTestData()`) on phone (`<= 3 s`). |
| `O-3` | Customer page (vehicles, 30 washes + on-demand photo, invoices, payments) | Implemented | `dashboardcore.test.js` verifies `photoState` at 89/90/91 days & `photo_deleted = Y`; `customer.js` loads 1 photo at a time. | Tap "View photo" and confirm back-dated wash (>90d) shows "Photo removed". |
| `O-6` | Invoices review, run now, edit unsent/unpaid, mark sent | Implemented | `invoices.js` confirms before run, shows flags, disables edit after send/payment. | Run invoices twice (2nd changes nothing), edit 1 unsent amount, mark sent. |
| `O-7`, `S-2` | Full-screen UPI QR with balance & payee name check | Implemented | `upi.js` builds `upi://pay?...` with 2-decimal balance; `payments.js` shows `"Check the name shown is <owner name> before paying"`. | Scan QR on GPay, PhonePe, Paytm; confirm amount/note prefilled and ₹1 arrives. |
| `O-8`, `S-3` | Mark Paid (default balance, UPI/cash, UTR, optional screenshot) | Implemented | `payments.js` disables submit during request, sends `requestId`, reuses `camera.js` (`D-21`). | Record ₹200 on ₹400.14 -> Partial, balance ₹200.14; test duplicate UTR & double-tap. |
| `O-9`, `S-5` | Correct payment (reversing row, original untouched) | Implemented | `payments.js` has no edit/delete buttons; `openReverseModal` calls `owner.reversePayment`. | Reverse a payment and confirm original row is untouched and balance restores. |
| `N-3`, `D-20` | Drive used % + 80% warning | Implemented | `Tests.gs` verifies 0-limit safety; `Dashboard.gs` caches 10 min. | Verify Drive card renders on Home. |
| `N-4`, `N-9` | Plain-English errors + Retry button; no caching on `/owner` | Implemented | `app.js` escapes all API text (`esc()`), stores only `{ token, deviceId }` in `localStorage`, no SW. | Close & reopen browser: PIN remembered, no cached money data; DevTools shows no SW/cache for `/owner`. |

## Device Verification Checklist (Manual)
- [ ] Home numbers match TEST Sheet by hand; tapping each card jumps to filtered Dues.
- [ ] Dues with 300 customers (`seedLoadTestData()`) loads in `<= 3 s`.
- [ ] Customer page: "View photo" loads one photo; back-dated wash (>90 days) shows `"Photo removed"`.
- [ ] Invoices: month picker, "Run invoices now" twice (2nd changes nothing), edit 1 unsent amount, mark sent.
- [ ] QR: scan with GPay, PhonePe, Paytm (amount, note, payee name match; ₹1 real payment arrives).
- [ ] Mark Paid: ₹200 on ₹400.14 -> Partial, balance ₹200.14; duplicate UTR blocked; double-tap creates 1 payment.
- [ ] Correct payment -> 2 rows, original unchanged, balance restored.
- [ ] Close & reopen phone browser: PIN remembered, no stale money data; DevTools confirms no SW and `no-store` for `/owner`.

## Edits to Earlier Phase Files
- `apps-script/AuthCore.gs`: Added `owner.getHome`, `owner.listDues`, `owner.getCustomer` to `ROLE_PERMISSIONS`.
- `apps-script/Api.gs`: Routed the 3 new owner read actions in `dispatchAction()`.
- `apps-script/Tests.gs`: Added `getHome_matches_sheet`, `listDues_no_hash`, `getCustomer_isolated_no_hash`, `drive_zero_limit_safe`.
- `apps-script/Code.gs`: Updated `VERSION` to `'0.0.5-a'`.
- `web/shared/format.js`: Added `formatInr`, `formatPaiseInr`, `formatIstDate`, `formatIstDateTime` (`en-IN` grouping).

## Permission-Table Exclusions
- `seedLoadTestData()` and `cleanupLoadTestData()` in `apps-script/Dashboard.gs` are editor-only helpers guarded by `ENV === "test"` and are **not** in `ROLE_PERMISSIONS`.

## Code Review Findings & Fixes
- **Money display & float safety:** Confirmed `Home` and `Dues` aggregate in integer paise (`total_due_paise`, `collected_this_month_paise`, `credit_amount_paise`) and `formatPaiseInr` formats from integer paise without browser-side balance recomputation.
- **Accidental double-submit:** Confirmed `payments.js` disables `#btn-mp-submit` during submission, generates a persistent `requestId` per modal session, and preserves `draftPayment` in memory across `401` re-login.
- **No caching / XSS protection:** Confirmed `/owner/` registers no service worker, stores only `{ token, deviceId }` in `localStorage`, sets `<meta name="referrer" content="no-referrer">`, and escapes all API values via `OwnerApp.esc()`.
