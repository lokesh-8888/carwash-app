# Pilot Plan (First Real Owner Rollout)

**Version:** `v0.0.8` (Phase 7)  
**Target:** Safely validate the app on one real business through at least 3 worker mornings and 1 full billing + payment reconciliation cycle before tagging `v1.0.0`.

---

## 1. Purpose & Roles

- **Purpose:** Verify real-world reliability on low-RAM Android phones, clean Sheet/Drive quota behavior, accurate billing & UPI QR payments, and zero data/security leaks before removing the owner's paper notebook.
- **Roles:**
  - **Car Wash Owner:** Owns the Google account/Sheet/Drive, confirms pricing/settings, reviews invoices/payments, handles customer WhatsApp messages, and keeps their usual paper notebook/memory as a **parallel safety net for the entire first billing cycle**.
  - **Workers (3 assumed):** Log daily washes with photos on `/worker/?o=<slug>` using Chrome on their Android phones.
  - **Data Strive Labs (Admin/Support):** Assists Day-0 setup, monitors Apps Script Executions & `pilotSummary()`, runs integrity/backup checks, and handles any rollback or `eraseExecute` requests.

> **Apps Script Daily Quota Note (`NOT VERIFIED`):**  
> Exact daily Apps Script execution/Drive/URLFetch/Lock quotas for the owner's specific Google account type (free Gmail vs Google Workspace) are **NOT VERIFIED** inside the build environment. Compare the morning **Apps Script > Executions** logs against Google's current Apps Script Quotas page after every pilot morning (expected volume ~300–400 wash photo uploads/morning).

---

## 2. Day-by-Day Schedule (Fill Real Dates Before Starting)

| Day | Target Date | Focus | Key Actions |
|---|---|---|---|
| **Day 0** | `____-__-__` | Account & Data Setup | Follow [`day0-checklist.md`](day0-checklist.md) and [`new-owner-setup.md`](new-owner-setup.md) on the owner's Google account. Prepare raw customer register locally via `scripts/prepare-import.js` inside `private/`, import via `/owner/#import`, set `logging_started_on` & `first_billing_month`, verify `auditSharing()`, `runIntegrityCheck()`, `goLiveCheck()` (`READY`). |
| **Day 1** | `____-__-__` | Worker Training (Morning 1) | Give workers [`worker-guide.md`](worker-guide.md) (after native Telugu review). Sign in on each phone, log morning washes alongside the owner's notebook. Check Apps Script Executions & `pilotSummary()` after morning shift. |
| **Day 2** | `____-__-__` | Supervised Logging (Morning 2) | Workers log independently with support nearby for offline queue / forgot-to-log (`Yesterday`) / camera issues. Reconcile morning counts against notebook. |
| **Day 3** | `____-__-__` | Unaided Logging (Morning 3) | Workers complete full morning unaided. Confirm zero pending queue items stuck on phones and zero Executions failures. |
| **Day 4+** | `____-__-__` | Welcome Links (Gated) | **Only after** (a) lawyer-reviewed DPDP notice is live and (b) workers log 3 mornings unaided, send welcome links via `/owner/#welcome`. |
| **Billing - 7d** | `____-__-__` | Invoice Preview | Open `/owner/#invoices`, tap **Preview** for the upcoming billing month, and have the owner verify customer names, pro-ratings, and expected total against their notebook. |
| **1st of Month** | `____-__-01` | First Real Billing Run | Scheduled trigger fires between **05:00 and 06:00 IST**. Check `/owner/#invoices` by **06:30 IST**; if missing, tap **Run Invoices Now** manually. Review exceptions, edit at most true exceptions, mark invoices **Sent**, send customer links/reminders on agreed days (`5, 10, 20` or owner-confirmed days). |
| **Billing + 1..15d** | `____-__-__` | Payment & Reconciliation | Collect real UPI/cash payments, mark paid in `/owner`, and run the **10-payment reconciliation exercise** using [`reconciliation-log-template.md`](reconciliation-log-template.md) (saved in `private/`). |

---

## 3. Daily Morning Check (Data Strive Labs + Owner)

1. **Owner Home (`/owner/#home`):** Compare **Washes Today** vs active vehicles; confirm zero unexpected Ops warnings.
2. **Worker phones:** Confirm `Pending: 0` on every worker phone once back on mobile data/Wi-Fi.
3. **Apps Script Executions (`script.google.com > Executions`):** Record any failed executions and note the **longest run time** (watch for `> 30s` or quota warnings).
4. **Google Drive usage:** Check `/owner/#home` storage meter (`< 80%`) and `/CarWash/Backups/` after Sunday `03:00 IST`.
5. **`Audit` tab & `pilotSummary()`:** Run `pilotSummary()` in the editor (`PILOT_DAYS=7`) and review daily coverage %, late logs, blank photos, and missed vehicle IDs.

---

## 4. Success Criteria (From Requirements Section 8 DoD)

- All `W-`, `O-`, `C-` acceptance checks pass on the real low-RAM Android phone.
- Golden set and real first billing run produce accurate statuses with zero unexpected mismatches.
- QR tested with real payments on GPay, PhonePe, and Paytm (`S-2` payee name verified).
- Photos `<= 100 KB`; 90-day cleanup & weekly backup verified.
- Workers log washes unaided for **3 real mornings**.
- Owner reconciles **10 real payments** without relying on memory (using [`reconciliation-log-template.md`](reconciliation-log-template.md)).
- All blockers in [`docs/go-live-signoff.md`](../go-live-signoff.md) ticked before tagging `v1.0.0`.

---

## 5. STOP Conditions & Immediate Actions

**STOP immediately** if any of these occur:
1. Any wrong invoice or payment balance appears for a customer.
2. Any customer sees another customer's name, vehicle, photo, or balance (`S-17`).
3. More than a few vehicles are missed on **two consecutive days**.
4. Repeated failures appear on the Apps Script **Executions** page.
5. Any UPI QR or payment prompt shows a **wrong payee name** (`S-2`).

**Immediate actions on STOP:**
1. **Pause** sending any new customer welcome/invoice/reminder links.
2. If a wrong link/token was exposed, open `/owner/#customer-<id>` and tap **Regenerate report link** immediately (`S-12`).
3. Fall back to the owner's paper notebook for daily tracking and billing.
4. Notify Data Strive Labs immediately with the timestamp, customer ID (never PII in public channels), and Executions error text.

### Rollback Note
- **Frontend CSP rollback (`D-57`):** If enforced CSP breaks a screen in `/owner` or `/worker`, change `Content-Security-Policy` back to `Content-Security-Policy-Report-Only` on `/worker/*` and `/owner/*` in `web/_headers` and push.
- **Data rollback (`S-6`):** If Sheet corruption occurs, follow [`admin-runbook.md`](admin-runbook.md) Section 8 (`verifyBackup()` -> `applyRestore()`).
