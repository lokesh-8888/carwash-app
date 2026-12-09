# Requirements Traceability Matrix (v1)

Maps every requirement in [`docs/requirements.md`](requirements.md) to its owning phase, automated test coverage, manual/device check, and current status (`DONE`, `MANUAL PENDING`, or `GAP`).

## Business Rules (`BR-1` to `BR-12`)

| ID | Description | Phase | Automated Check | Manual Check | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `BR-1` | Plan changes affect next invoice only | P2, P4b | `billingcore.test.js`, `api-tests-manage.js` | Preview `#plans` -> next month invoice | `DONE` (live regression pending) |
| `BR-2` | Per-customer custom price override | P2, P4b | `billingcore.test.js`, `managecore.test.js` | Add/edit customer custom price | `DONE` |
| `BR-3` | Multi-vehicle single monthly invoice | P2 | `billingcore.test.js` (`CW005` golden set) | Check `CW005-1126` lines | `DONE` |
| `BR-4` | Fixed monthly subscription (off days don't reduce) | P2 | `billingcore.test.js` | Confirm with owner before go-live | `DONE` |
| `BR-5` | Monthly invoice generation on 1st (`CW<id>-<MMYY>`) | P2, P6a | `billingcore.test.js`, `Triggers.gs` | Trigger on 1st at 05:00 IST | `DONE` |
| `BR-6` | Mid-month joining pro-rated rounded nearest ₹10 | P2, P6a | `billingcore.test.js` (`Priya`), `importcore.test.js` | Check `CW004-1126` | `DONE` |
| `BR-7` | Stopping customer preserves old dues & report access (`D-34`) | P4b, P5 | `reportcore.test.js`, `api-tests-report.js` Test 6 | Check stopped `CW006` | `DONE` |
| `BR-8` | Unique paise on invoice amounts (`PAISE_REUSED` >99) | P2 | `billingcore.test.js` (150-cust test) | QR scan prefilled amount | `DONE` |
| `BR-9` | Derived statuses (`Unpaid`, `Partial`, `Paid`, `Overpaid`) | P2 | `billingcore.test.js`, `integritycore.test.js` | Golden set Nov/Dec check | `DONE` |
| `BR-10` | Oldest-first or targeted payment allocation | P2 | `billingcore.test.js` | Partial/credit payment test | `DONE` |
| `BR-11` | Append-only `Washes`/`Payments` with reversing rows | P2, P6a | `check-security-static.js`, `api-tests-billing.js` | Reverse test payment in `/owner` | `DONE` |
| `BR-12` | 90-day photo proof retention; log text remains | P5, P6a | `retentioncore.test.js`, `Tests.gs` Test 28 | Backdated 5-photo cleanup DoD | `MANUAL PENDING` |

## Configuration & Multi-Owner (`CFG-1` to `CFG-5`)

| ID | Description | Phase | Automated Check | Manual Check | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CFG-1` | Zero hardcoded VPA/phone/price/name/slug | P1–P6b | `scripts/check-config.js` | Review baseline allowlist | `DONE` |
| `CFG-2` | Blank-Sheet `setup()` in `<120 s` | P1, P6b | `Tests.gs` Test 1 | Timed blank-Sheet `setup()` | `MANUAL PENDING` |
| `CFG-3` | URL slug -> `owners.json` lookup (`?o=<slug>`) | P1, P6b | `storage.test.js`, `api-tests-isolation.js` | Open `?o=test1` & `?o=test2` on phone | `MANUAL PENDING` (`D-47` deviation documented) |
| `CFG-4` | Written <=30-min New Owner Setup checklist | P6b | — | Timed rehearsal with [`new-owner-setup.md`](handover/new-owner-setup.md) | `MANUAL PENDING` |
| `CFG-5` | Second test owner isolation & independent billing | P6b | `api-tests-isolation.js`, `storage.test.js` | Manual Step 6 rehearsal | `MANUAL PENDING` |

## Worker App (`W-1` to `W-7`)

| ID | Description | Phase | Automated Check | Manual Check | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `W-1` | Sign in once (name + 4-digit PIN, 30d session, slug-namespaced) | P3, P6b | `authcore.test.js`, `storage.test.js` | Phone login stays signed in | `DONE` (6b storage change re-test pending) |
| `W-2` | Today's list searchable by last 4 digits <=1 s | P3, P6a | `washcore.test.js`, `api-tests-ops.js` Test 10 | 720p Android phone search | `DONE` |
| `W-3` | Camera -> compress -> upload -> Done tick <=15 s | P3 | `api-tests-worker.js` Tests 2, 6, 11, 12 | Real phone 4G camera capture | `DONE` |
| `W-4` | Already-washed indicator & confirm-again prompt | P3 | `washcore.test.js`, `api-tests-worker.js` Test 4 | Re-tap washed vehicle | `DONE` |
| `W-5` | Offline IndexedDB queue & retry (`D-47` namespaced) | P3, P6b | `storage.test.js` | Airplane-mode wash queue + reload | `MANUAL PENDING` (6b queue DB rename) |
| `W-6` | Yesterday ("Forgot to log") late wash `23:59` (`source=late`) | P3 | `washcore.test.js`, `api-tests-worker.js` Test 5 | Phone Yesterday toggle check | `DONE` |
| `W-7` | "Today: N washes" counter | P3, P6a | `washcore.test.js`, `api-tests-worker.js` | Header count matches logs | `DONE` |

## Owner Dashboard (`O-1` to `O-13`)

| ID | Description | Phase | Automated Check | Manual Check | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `O-1` | Home totals, Drive %, Ops warnings | P4a, P6a | `dashboardcore.test.js`, `api-tests-ops.js` Test 6 | Home vs Sheet check | `DONE` |
| `O-2` | Dues list filter/sort (`<=3 s`) | P4a, P6a | `dashboardcore.test.js`, `api-tests-owner.js` | Preview Dues filters | `DONE` |
| `O-3` | Customer detail (vehicles, 30 washes, photos, invoices) | P4a, P6a | `api-tests-owner.js` Test 3, `api-tests-ops.js` Test 10 | Tap wash photo (`<=90d` vs `>90d`) | `MANUAL PENDING` (`customer.js` pre-existing syntax error noted) |
| `O-4` | Add/edit/stop/reactivate customer & vehicles + CSV import | P4b, P6a | `managecore.test.js`, `importcore.test.js`, `api-tests-ops.js` | Preview `#import` & `#welcome` | `MANUAL PENDING` (`customers.js` pre-existing syntax error noted) |
| `O-5` | Plans edit prices | P4b | `managecore.test.js`, `api-tests-manage.js` Test 2 | Edit plan price | `MANUAL PENDING` (`plans.js` pre-existing syntax error noted) |
| `O-6` | Invoices run (`first_billing_month` guarded), read-only Preview (`D-59`), edit, mark sent | P2, P4a, P6a, P7 | `billingcore.test.js`, `reportcore.test.js`, `api-tests-ops.js`, `api-tests-pilot.js` | Preview + Run/edit/send in `#invoices` | `DONE` (live `api-tests-pilot.js` pending) |
| `O-7` | Full-screen UPI QR per invoice | P4a | `web/shared/upi.js`, `reportcore.test.js` | Scan with GPay/PhonePe/Paytm | `DONE` |
| `O-8` | Mark Paid (UPI/cash, optional UTR/screenshot) | P2, P4a | `billingcore.test.js`, `api-tests-billing.js` | Record real partial/full payment | `DONE` |
| `O-9` | Reverse erroneous payment with reason | P2, P4a | `billingcore.test.js`, `Tests.gs` Test 11 | Reverse test payment in UI | `DONE` |
| `O-10` | WhatsApp Reminder + Welcome links queues | P4b, P6a | `managecore.test.js`, `api-tests-manage.js`, `api-tests-ops.js` | Tap Send on WhatsApp | `DONE` |
| `O-11` | Follow-ups notes & dates + Home list | P4b | `managecore.test.js`, `api-tests-manage.js` Test 6 | Add & complete follow-up | `DONE` |
| `O-12` | Workers add/deactivate/reset PIN + daily counts | P4b, P6a | `managecore.test.js`, `api-tests-manage.js` Tests 8–9 | `/owner/#workers` UI test | `DONE` |
| `O-13` | Monthly Excel CSV export (BOM + formula guard) | P4b | `managecore.test.js`, `api-tests-manage.js` Test 11 | Open exported CSV in Excel | `DONE` |

## Customer Report (`C-1` to `C-5`)

| ID | Description | Phase | Automated Check | Manual Check | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `C-1` | Wash calendar (This & Last month, joined/stopped boundaries) | P5 | `reportcore.test.js`, `api-tests-report.js` Tests 1, 4 | Compare mobile report vs `Washes` | `DONE` |
| `C-2` | Day detail photo (`<=90d`) & timestamp; wrong token `"Link not valid"` | P5, P6a | `reportcore.test.js`, `api-tests-report.js` Tests 2, 5 | Tap washed day & wrong token on phone | `DONE` |
| `C-3` | Dues, balance, 6-month history & `Paid on` date | P5 | `reportcore.test.js`, `api-tests-report.js` Test 3 | Check golden balances & paid dates | `DONE` |
| `C-4` | Pay now QR (desktop) & UPI app intent (mobile) | P5 | `reportcore.test.js` (`pay.js` + `upi.js`) | ₹1–5 UPI payment on real phone | `DONE` |
| `C-5` | "I've paid" WhatsApp link (`Paid ₹X for <ref>`) | P5 | `reportcore.test.js` (`pay.js`) | Tap "I've paid" on phone | `DONE` |

## Non-Functional & Security (`N-1` to `N-11`, `S-1` to `S-17`, DPDP)

- **`N-1`..`N-11`:** `N-1` (`api-tests-worker.js` Test 6 + camera check), `N-2` (`Retention.gs` + Test 28, manual 5-photo run pending), `N-3` (Home Drive widget + 120d budget), `N-4` (windowed reads + 150k unit `<500ms`; live 150k Sheet benchmark pending), `N-5` (`sw.js` `?o=` offline check pending on phone), `N-6` (`Backup.gs`, 9-run pruning & live restore rehearsal pending), `N-7`..`N-10` (see [`security-matrix.md`](security-matrix.md)), `N-11` (720p worker layout verified in P3).
- **`S-1` to `S-17` & `D-49`:** Tracked individually in [`docs/security-matrix.md`](security-matrix.md).
- **DPDP Act 2023:** Short/full notice drafted in [`docs/legal/dpdp-notice-draft.md`](legal/dpdp-notice-draft.md) (lawyer review pending); editor-only `eraseDryRun`/`eraseExecute` implemented (`D-32`; rehearsal pending).

## Definition of Done Checklist (Section 8)

| DoD Item | Status | Notes / Verification Reference |
| :--- | :--- | :--- |
| 1. All W-, O-, C- acceptance tests pass on real low-RAM Android phone | `MANUAL PENDING` | Worker/Report tested earlier; full Phase 6b `?o=` multi-owner check + untouched Phase 4b `customer.js`/`customers.js`/`plans.js` syntax note pending. |
| 2. Golden set in Section 7 produces exact expected statuses | `DONE` | `billingcore.test.js`, `dashboardcore.test.js`, `reportcore.test.js` + live golden TEST Sheet checks. |
| 3. QR tested with ₹1–5 real payments on GPay, PhonePe, Paytm | `MANUAL PENDING` | Tested in Phase 5 checklist. |
| 4. Photos <=100 KB; 90-day cleanup tested by back-dating 5 photos | `MANUAL PENDING` | Test 28 automated (`1` photo) passed; 5-photo `seedBackdatedPhotoTestData()` live run pending. |
| 5. Live at `cw.datastrivelabs.in` over HTTPS, deployed from GitHub | `MANUAL PENDING` | Preview tested; Always Use HTTPS + custom domain check at go-live. |
| 6. Second test owner set up from config alone in <=30 min (`CFG-5`) | `MANUAL PENDING` | Phase 6b Manual Step 6 (`new-owner-setup.md` + `api-tests-isolation.js`). |
| 7. All security tests S-1..S-17 pass; reviewed before go-live | `MANUAL PENDING` | Static checks PASS; live `api-tests-security.js` + `auditSharing()` + `goLiveCheck()` pending. |
| 8. Owner's real customer list imported & checked by owner | `MANUAL PENDING` | Using `Import.gs` / `/owner/#import` at go-live (`private/` workflow). |
| 9. Workers log washes unaided for 3 real mornings | `MANUAL PENDING` | Post-go-live pilot verification. |
| 10. Owner reconciles 10 real payments | `MANUAL PENDING` | Post-go-live pilot verification. |
| 11. Handover doc covers add/price/invoice/pay/reverse/restore | `DONE` | [`admin-runbook.md`](handover/admin-runbook.md), [`day0-checklist.md`](handover/day0-checklist.md), [`new-owner-setup.md`](handover/new-owner-setup.md). |
