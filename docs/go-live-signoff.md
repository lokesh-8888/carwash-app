# Go-Live Sign-Off (`v1.0.0` Gate)

Tag **`v1.0.0`** ONLY after every Definition of Done item and Go-Live Blocker below is verified and marked `DONE`.

---

## 1. Definition of Done (Requirements Section 8)

| # | Item | Evidence File / Script | Who Verified | Date | Status |
|---:|---|---|---|---|---|
| 1 | All `W-`, `O-`, `C-` acceptance tests pass on real low-RAM Android phone | `scripts/api-tests-worker.js`, `api-tests-owner.js`, `api-tests-manage.js`, `api-tests-report.js`, `MANUAL_STEPS.md` | | | `PENDING` |
| 2 | Golden set in Section 7 produces exact expected statuses | `tests/unit/billingcore.test.js`, `scripts/api-tests-billing.js`, `Tests.gs` | | | `PENDING` |
| 3 | UPI QR tested with ₹1–5 real payments on GPay, PhonePe, Paytm | `docs/MANUAL_STEPS.md` (Phase 5), `web/r/pay.js` | | | `PENDING` |
| 4 | Photos <= 100 KB; 90-day cleanup tested by back-dating 5 test photos | `scripts/api-tests-ops.js`, `Retention.gs` | | | `PENDING` |
| 5 | Live at `cw.datastrivelabs.in` over HTTPS, deployed from GitHub | `scripts/check-headers.js`, `curl -I http://...` | | | `PENDING` |
| 6 | Second test owner set up from config alone in <= 30 min (`CFG-5`) | `docs/handover/new-owner-setup.md`, `scripts/api-tests-isolation.js` | | | `PENDING` |
| 7 | All security tests `S-1` to `S-17` pass; reviewed by Data Strive Labs | `docs/security-matrix.md`, `scripts/api-tests-security.js`, `check-security-static.js` | | | `PENDING` |
| 8 | Owner's real customer list imported and checked by owner | `scripts/prepare-import.js` (local `private/`), `/owner/#import` | | | `PENDING` |
| 9 | Workers log washes unaided for 3 real mornings | `docs/handover/pilot-plan.md`, `Pilot.gs` `pilotSummary()` | | | `PENDING` |
| 10 | Owner reconciles 10 real payments without remembering who paid | `docs/handover/reconciliation-log-template.md` (copy in `private/`) | | | `PENDING` |
| 11 | Handover doc covers add customer, change price, run invoices, mark paid, correct payment, restore backup | `docs/handover/owner-handover.md` | | | `PENDING` |

---

## 2. Go-Live Blockers (Must All Be Cleared)

| Blocker | Reference | Status |
|---|---|---|
| Native Telugu speaker reviewed & ticked every worker UI row | `docs/handover/telugu-review.md` | `PENDING` |
| Lawyer review received for DPDP privacy notice & erasure approach (`D-32`) | `docs/legal/dpdp-notice-draft.md` | `PENDING` |
| `goLiveCheck()` on production project reports `READY` | `apps-script/GoLive.gs` | `PENDING` |
| `auditSharing()` reports `PASS` (exact 2 accounts: owner + admin) | `apps-script/GoLive.gs`, `docs/handover/access-log.md` | `PENDING` |
| Restore rehearsal completed & timed (`verifyBackup` -> `applyRestore` -> `undoRestore`) | `apps-script/Restore.gs`, `docs/handover/admin-runbook.md` | `PENDING` |
| Second-owner (`test2`) isolation & `D-56` rehearsal completed | `scripts/api-tests-isolation.js`, `docs/decisions.md` | `PENDING` |
| Owner answers to open questions recorded | `docs/open-questions.md` | `PENDING` |

---

## 3. Sign-Off

- **Data Strive Labs Representative:** ___________________________  Date: `____-__-__`
- **Car Wash Owner:** _____________________________________  Date: `____-__-__`
