# Manual Steps Checklist

## Phase 1 (v0.0.2 — Backend Core)

Run these steps in order against your **TEST** Sheet and Apps Script project:

1. Push the updated Apps Script files from `apps-script/`:
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
2. Open the Apps Script editor (`npx @google/clasp open-script`), set Script Properties (`ENV = test`, and `SHEET_ID = <your-test-sheet-id>` if standalone), then run **`setup()`**. Approve OAuth permissions and confirm the Sheet has **9 tabs** (including `Audit`).
3. Run **`seedTestData()`** in the Apps Script editor. Copy the 6 plain customer tokens from the Execution Log into `private/` (gitignored) — **never** into the repo.
4. Run **`runAllTests()`** in the Apps Script editor and confirm all tests log `PASS`.
5. Update the **existing** Web App deployment so the `/exec` URL stays the same:
   - **Deploy > Manage deployments > Edit (pencil icon) > Version: New version > Deploy**.
6. Run `scripts/api-tests.js` from the repo root using `.env` (requires Node 20.6+):
   - Copy `.env.example` to `.env` and fill in `API_URL`, `CUSTOMER_TOKEN_1`, and `CUSTOMER_TOKEN_2`. *(Customer tokens come from the `seedTestData()` Execution Log and must **never** be committed to Git.)*
   - Run:
     ```powershell
     cd ..
     node --env-file=.env scripts/api-tests.js
     ```
   - *(Older Node alternative: set `$env:API_URL`, `$env:WORKER_PIN`, `$env:OWNER_PIN`, `$env:CUSTOMER_TOKEN_1`, `$env:CUSTOMER_TOKEN_2` manually in PowerShell, then run `node scripts/api-tests.js`.)*
7. Run the local unit tests:
   ```powershell
   node --test tests/unit
   ```
8. Check the `Audit` tab in the test Sheet to confirm rows exist for logins, token regeneration, and worker deactivation.
9. Confirm a direct Drive photo URL (`https://drive.google.com/file/d/<fileId>/view`) is still **denied** in an incognito window (`S-11`).
10. Commit, merge `phase-1` into `main`, and tag `v0.0.2`:
    ```powershell
    git checkout main
    git merge --no-ff phase-1 -m "Merge phase-1 (v0.0.2)"
    git tag -a v0.0.2 -m "Phase 1: backend core"
    git push origin main --tags
    ```

## Phase 4b (v0.0.5 — Owner Management Screens)

1. Push Apps Script from `apps-script/` and update the **existing** Web App deployment to a new version (**Deploy > Manage deployments > Edit > Version: New version > Deploy**):
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
2. In the Apps Script editor, run **`setup()`** (creates 10th tab `Followups`, adds `token_version`, `pin_changed_at`, `default_country_code` columns, backfills default `reminder_days` / `reminder_template`), then run **`runAllTests()`**; expect all 19 tests to log `PASS`.
3. From repo root, run unit and API test suites (keep golden data in place; do NOT run `resetBillingTestData()`):
   ```powershell
   cd ..
   node --test tests/unit
   node --env-file=.env scripts/api-tests.js
   node --env-file=.env scripts/api-tests-owner.js
   node --env-file=.env scripts/api-tests-manage.js
   ```
4. Push branch `phase-4b` and open `<preview-url>/owner/?o=test1` on laptop and real phone.
5. Complete the device checklist in `docs/phase4b-report.md` (Customers & Vehicles add/edit/stop/reactivate, Plans add/edit, Reminders WhatsApp click-to-chat + S-2 text, Follow-ups add/complete/Home widget, Workers add/reset PIN kills old session/wash counts, Settings + S-1 UPI change alert, Export two Excel CSVs with Telugu text).
6. Merge `phase-4b` into `main` and tag `v0.0.5`:
   ```powershell
   git checkout main
   git merge --no-ff phase-4b -m "Merge phase-4b (v0.0.5)"
   git tag -a v0.0.5 -m "Phase 4b: owner management screens"
   git push origin main --tags
   ```

## Phase 2 (v0.0.3 — Billing Engine)

1. Push the updated Apps Script files from `apps-script/`:
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
2. In the Apps Script editor (`npx @google/clasp open-script`), run **`setup()`**; confirm the `Payments` tab gained `reverses_payment_id` and **Triggers** (clock icon) shows **exactly one** daily trigger for `runMonthlyInvoicesJob`.
3. Run **`resetBillingTestData()`**, then **`runAllTests()`**; confirm all 11 tests log `PASS`.
4. Update the **existing** Web App deployment to a new version (**Deploy > Manage deployments > Edit > Version: New version > Deploy**) so the `/exec` URL stays the same.
5. Run local unit tests from repo root:
   ```powershell
   cd ..
   node --test tests/unit
   ```
6. Run Phase 1 regression tests:
   ```powershell
   node --env-file=.env scripts/api-tests.js
   ```
7. Run **`resetBillingTestData()`** again in the Apps Script editor, then run Phase 2 billing tests:
   ```powershell
   node --env-file=.env scripts/api-tests-billing.js
   ```
8. Open the TEST Sheet and inspect:
   - `Invoices` (`CW001-1126` to `CW006-1126`)
   - `Payments` (reversal row with `reverses_payment_id`, original row untouched)
   - `Audit` (invoice run, payment, reversal, amount edit, mark-sent rows)
9. Merge `phase-2` into `main` and tag `v0.0.3`:
   ```powershell
   git checkout main
   git merge --no-ff phase-2 -m "Merge phase-2 (v0.0.3)"
   git tag -a v0.0.3 -m "Phase 3 prerequisite: billing engine"
   git push origin main --tags
   ```

## Phase 3 (v0.0.4 — Worker App)

1. Add `web/icons/icon-192.png` and `web/icons/icon-512.png` (provided by you; not created by agent).
2. Push Apps Script from `apps-script/`:
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
   In the Apps Script editor, run **`resetWashTestData()`**, then **`runAllTests()`**; confirm all 13 tests log `PASS`.
3. Update the **existing** Web App deployment to a new version (**Deploy > Manage deployments > Edit > Version: New version > Deploy**).
4. Run local unit tests from repo root:
   ```powershell
   cd ..
   node --test tests/unit
   ```
5. Run API test suites (ensure `W3` is `active = Y` and `CW001` token in `.env` is current):
   ```powershell
   node --env-file=.env scripts/api-tests.js
   # After resetBillingTestData():
   node --env-file=.env scripts/api-tests-billing.js
   # After resetWashTestData():
   node --env-file=.env scripts/api-tests-worker.js
   ```
6. Push branch `phase-3` to GitHub and open the Cloudflare Pages preview URL on your real Android phone (HTTPS): `<preview-url>/worker/?o=test1`.
7. Run the phone checklist in `docs/phase3-report.md` (install PWA, Ramesh/1111 login, search `4521` <1 s, camera <=15 s on 4G, Done tick, Wash again?, airplane mode 3 washes -> Pending: 3 -> reconnect auto-flush, late wash, Sheet/Drive <=100 KB check, 720p Telugu screenshot & native speaker review, deactivated worker rejection).
8. In Chrome DevTools (`Application > Service Workers` or `chrome://serviceworker-internals`), confirm only `/worker/` is covered by the service worker.
9. Delete the test photos from Google Drive `/CarWash/Photos` by hand when done.
10. Merge `phase-3` into `main` and tag `v0.0.4`:
    ```powershell
    git checkout main
    git merge --no-ff phase-3 -m "Merge phase-3 (v0.0.4)"
    git tag -a v0.0.4 -m "Phase 3: worker app"
    git push origin main --tags
    ```

## Phase 4b (v0.0.5 — Owner Management Screens)

1. Push Apps Script from `apps-script/` and update the **existing** Web App deployment to a new version (**Deploy > Manage deployments > Edit > Version: New version > Deploy**):
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
2. In the Apps Script editor, run **`setup()`** (creates 10th tab `Followups`, adds `token_version`, `pin_changed_at`, `default_country_code` columns, backfills default `reminder_days` / `reminder_template`), then run **`runAllTests()`**; expect all 19 tests to log `PASS`.
3. From repo root, run unit and API test suites (keep golden data in place; do NOT run `resetBillingTestData()`):
   ```powershell
   cd ..
   node --test tests/unit
   node --env-file=.env scripts/api-tests.js
   node --env-file=.env scripts/api-tests-owner.js
   node --env-file=.env scripts/api-tests-manage.js
   ```
4. Push branch `phase-4b` and open `<preview-url>/owner/?o=test1` on laptop and real phone.
5. Complete the device checklist in `docs/phase4b-report.md` (Customers & Vehicles add/edit/stop/reactivate, Plans add/edit, Reminders WhatsApp click-to-chat + S-2 text, Follow-ups add/complete/Home widget, Workers add/reset PIN kills old session/wash counts, Settings + S-1 UPI change alert, Export two Excel CSVs with Telugu text).
6. Merge `phase-4b` into `main` and tag `v0.0.5`:
   ```powershell
   git checkout main
   git merge --no-ff phase-4b -m "Merge phase-4b (v0.0.5)"
   git tag -a v0.0.5 -m "Phase 4b: owner management screens"
   git push origin main --tags
   ```

## Phase 4a (v0.0.5-a — Owner Money Screens)

1. Push Apps Script from `apps-script/` and update the **existing** Web App deployment to a new version (**Deploy > Manage deployments > Edit > Version: New version > Deploy**):
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
2. In the Apps Script editor, run **`runAllTests()`**; expect all 16 tests to log `PASS`. *(Optional: run `seedLoadTestData()` on the TEST Sheet to benchmark 300 customers, then `cleanupLoadTestData()` when done.)*
3. From repo root, run unit and API test suites:
   ```powershell
   cd ..
   node --test tests/unit
   node --env-file=.env scripts/api-tests.js
   # After resetBillingTestData() (then leave golden data in place):
   node --env-file=.env scripts/api-tests-billing.js
   # After resetWashTestData():
   node --env-file=.env scripts/api-tests-worker.js
   node --env-file=.env scripts/api-tests-owner.js
   ```
4. In the TEST Sheet `Settings` tab, fill `owner_vpa` (your test UPI ID), `business_name`, and `owner_name`.
5. Push branch `phase-4a` and open `<preview-url>/owner/?o=test1` on laptop and on your real Android phone; sign in with owner PIN `123456`.
6. Complete the device checklist in `docs/phase4a-report.md` (Home numbers, card jumps, 300-row Dues <=3 s, Customer View photo & Photo removed, Invoices run/edit/mark sent, QR scan on GPay/PhonePe/Paytm with ₹1 real payment, Mark Paid ₹200 on ₹400.14 -> Partial, duplicate UTR blocked, double-tap protection, Correct payment reversal, close/reopen session without cached money data, DevTools no SW & no cache for `/owner`).
7. Merge `phase-4a` into `main` and tag `v0.0.5-a`:
   ```powershell
   git checkout main
   git merge --no-ff phase-4a -m "Merge phase-4a (v0.0.5-a)"
   git tag -a v0.0.5-a -m "Phase 4a: owner money screens"
   git push origin main --tags
   ```

## Phase 5 (v0.0.6 — Customer Report Page)

### Security Headers Added for `/r` (`web/_headers`, D-36)
| Path | Header | Reason |
| --- | --- | --- |
| `/r/` and `/r/index.html` | `Cache-Control: no-store, no-cache, must-revalidate` | Never cache customer money/wash HTML on shared or borrowed phones. |
| `/r/*` | `X-Robots-Tag: noindex, nofollow` | Keep private customer report links out of search engines. |
| `/r/*` | `Referrer-Policy: no-referrer` | Prevent leaking `?t=<token>` in `Referer` headers when opening WhatsApp or external links. |
| `/r/*` | `X-Content-Type-Options: nosniff` | Prevent MIME-type sniffing. |
| `/r/*` | `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://script.google.com https://script.googleusercontent.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` | Block inline scripts/styles, external scripts/images, framing, and unexpected network destinations while allowing Apps Script `POST` + `302` redirect. |

Verify headers after Cloudflare Pages deploy:
```powershell
curl -I "https://<preview-url>/r/"
curl -I "https://<preview-url>/r/index.html"
curl -I "https://<preview-url>/r/app.js"
```

### Deployment & Device Steps (in order)
1. Push Apps Script from `apps-script/` and update the **existing** Web App deployment to a new version (**Deploy > Manage deployments > Edit > Version: New version > Deploy**):
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
   Then run **`runAllTests()`** in the Apps Script editor (expect all 24 tests to log `PASS`).
2. From repo root, run unit tests and all 5 API suites (do NOT run `resetBillingTestData()`):
   ```powershell
   cd ..
   node --test tests/unit
   node --env-file=.env scripts/api-tests.js
   node --env-file=.env scripts/api-tests-worker.js
   node --env-file=.env scripts/api-tests-owner.js
   node --env-file=.env scripts/api-tests-manage.js
   node --env-file=.env scripts/api-tests-report.js
   ```
3. Push branch `phase-5` (`git push -u origin phase-5`), open `<preview-url>/r/?t=<token>&o=test1` on laptop and on the real phone, and run the `curl -I` header checks above.
4. Complete the device checklist:
   - First-visit privacy panel shows once (`cw_notice_v1`), and footer **Privacy notice** link opens the full text.
   - Calendar matches the `Washes` tab for **This month** and **Last month**; Priya's days before the 16th are greyed (`not_active`).
   - Tap today's wash -> shows photo and time; edit one test wash row's `washed_at` to 91 days ago in the TEST Sheet -> shows `"Photo removed"`; a late log (`source = late`) shows `"Logged the next day"`.
   - Wrong token and a token with one letter changed show `"Link not valid"` with no data; regenerate a link in the owner app and confirm the old link stops working.
   - Desktop shows the QR directly; phone opens the UPI app and **"Show QR instead"** works.
   - Scan QR with GPay, PhonePe, and Paytm: amount and note are prefilled and payee name matches `Settings.owner_name`.
   - Make a real ₹1–5 payment, mark it paid in the owner app, return to the report tab (wait >60 s or tap Refresh) and confirm `"Paid on <date>"` and updated balance appear.
   - **"I've paid"** opens WhatsApp to your own number with `"Paid ₹<amount> for <ref>"`, and `"Check the name shown is <owner name> before paying"` (`S-2`) is visible on the pay panel; status does NOT change on the report page (`S-3`).
   - Browser console shows zero CSP errors and no external requests; DevTools > Application shows no service worker and nothing in `localStorage` except `cw_notice_v1`.
5. Send `docs/legal/dpdp-notice-draft.md` to a lawyer for review (needed before go-live).
6. Send yourself a Phase 4b reminder from the owner app and confirm the link in it now uses `/r/?t=<token>&o=<slug>` and opens the report.
7. Merge `phase-5` into `main`, tag `v0.0.6`, and push:
   ```powershell
   git checkout main
   git merge --no-ff phase-5 -m "Merge phase-5 (v0.0.6)"
   git tag -a v0.0.6 -m "Phase 5: customer report"
   git push origin main --tags
   ```

---

## Phase 6a — Data retention, backups, bulk import & go-live ops (`v0.0.7-a`)

### Important Rules Before Testing
- Make a safety copy of the TEST Sheet (`File > Make a copy`) before running `setup()`, since Phase 6a adds new `Settings` columns and time-driven triggers.
- Keep the Phase 2–5 golden data intact — do **NOT** run `resetBillingTestData()`.
- Keep any real customer list strictly inside `private/` (gitignored); never paste real customer data into the repo or agent chat.

### Deployment & Verification Steps (in order)
1. Push Apps Script from `apps-script/` and create a **New version** on the existing Web App deployment (**Deploy > Manage deployments > Edit > Version: New version > Deploy**):
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
   Open the Apps Script editor (`npx @google/clasp open-script` or via Google Sheet **Extensions > Apps Script**) and run **`setup()`**. Approve the OAuth permission prompt for the new time-driven triggers.
2. In the Apps Script editor, run **`runAllTests()`** and verify all tests (1–29) log `PASS` in the Execution log. Verify in **Triggers** that `runPhotoCleanup` (daily 02:00 IST), `runWeeklyBackup` (Sunday 03:00 IST), and `runMonthlyInvoicesJob` (daily 05:00 IST) are installed, and enable **Failure notification settings > Notify me immediately** on all three.
3. Run **`runWeeklyBackup()`** in the editor, confirm a verified copy appears in Google Drive under `/CarWash/Backups/CarWash-backup-*`, and verify `Settings.last_backup_at` updates in the Sheet.
4. Run **`seedBackdatedPhotoTestData()`** (`ENV=test` required) -> note `PHOTOTEST_OLD_IDS` and `PHOTOTEST_NEW_IDS` in the Execution log -> put them in `.env` -> run **`runPhotoCleanup()`** -> inspect the `Audit` summary and confirm old photos (`>90` days) are trashed in Drive and marked `photo_deleted = Y`, while new photos remain active. Afterward run **`removePhotoTestRows()`**.
5. *(150k-row performance & windowed-read verification — allow a few minutes in the editor):*
   - Run **`seedWashVolumeTestData()`** repeatedly until it logs `done (150,000 rows)` (takes several ~10k/240s chunks).
   - Confirm **`runAllTests()`** runs cleanly with >5,000 `Washes` rows (Tests 21 & 23 guard full-tab reads).
   - Set `VOLUME_TEST=1` in `.env` and run `node --env-file=.env scripts/api-tests-ops.js` to benchmark windowed read latency (`worker.listToday`, `owner.getHome`, `owner.getCustomer`, `customer.report`).
   - Run **`removeWashVolumeTestData()`** until it logs `done`, reset `VOLUME_TEST=0` in `.env`, and run **`resetCleanupCursor()`** if needed.
6. From repo root, run Node unit tests and all API test suites:
   ```powershell
   cd ..
   node --test tests/unit
   node --env-file=.env scripts/api-tests.js
   node --env-file=.env scripts/api-tests-worker.js
   node --env-file=.env scripts/api-tests-owner.js
   node --env-file=.env scripts/api-tests-manage.js
   node --env-file=.env scripts/api-tests-report.js
   node --env-file=.env scripts/api-tests-ops.js
   ```
7. Push branch `phase-6a` (`git push -u origin phase-6a`), open the Cloudflare Pages preview URL `/owner/` on desktop and on phone:
   - Check `/owner/#home` for the ops warnings (`backup_stale`, `cleanup_stale`, `first_billing_month_missing`) and the quiet Ops summary card.
   - Check `/owner/#settings` (`first_billing_month`, `welcome_template`) and `/owner/#invoices` (`min` month disabled before `first_billing_month`).
   - Open `/owner/#import`, test uploading `tests/fixtures/import-bad.csv` (verify error table) and `tests/fixtures/import-sample.csv` (dry-run preview + commit + Welcome links list; tap a WhatsApp Welcome link to confirm preview/link opens cleanly), and stop the fake `ZZIMPORT-` test customers afterward if tested manually.
8. Save `SALT`, `SIGNING_SECRET`, `SHEET_ID`, and the Web App `/exec` URL in your company password manager as documented in [docs/handover/admin-runbook.md](handover/admin-runbook.md).
9. *(Optional dry-run erasure check on a stopped dummy customer):* set `ERASE_CUSTOMER_ID` in Script Properties, run **`eraseDryRun()`** in the editor to verify counts, and optionally test **`eraseExecute()`** on a disposable stopped test customer (remove test Script Properties afterward).
10. When Phase 6a checks pass, merge `phase-6a` into `main`, tag **`v0.0.7-a`**, and push (do not tag prematurely):
   ```powershell
   git checkout main
   git merge --no-ff phase-6a -m "Merge phase-6a (v0.0.7-a)"
   git tag -a v0.0.7-a -m "Phase 6a: retention, backup, import & ops"
   git push origin main --tags
   ```
11. Proceed to Phase 6b (full `S-1..S-17` security audit, live backup-restore drill, and second-owner setup test).

---

## Phase 6b — Security verification, restore rehearsal & multi-owner readiness (`v0.0.7`)

1. Make copies of the TEST Sheets. From `apps-script/` run `npx @google/clasp push`, then update the **existing** Web App deployment to a **New version** (**Deploy > Manage deployments > Edit > Version: New version > Deploy**). In the Apps Script editor, run `setup()` and `runAllTests()` (`ENV` must equal `"test"`; expect Tests 1–35 to pass).
2. From repo root, run unit tests and all static security checks (fix or justify any baseline hit):
   ```powershell
   node --test tests/unit
   node scripts/check-security-static.js
   node scripts/check-config.js
   node scripts/scan-secrets.js
   node scripts/check-structure.js
   ```
3. Run all earlier API suites (`worker`, `owner`, `manage`, `report`, `ops`, `api-tests.js`), then run `node --env-file=.env scripts/api-tests-security.js` (note: allow ~15 min if rotating lockout names repeat).
4. Push branch `phase-6b` (`git push -u origin phase-6b`); set `PAGES_URL` in `.env` to the preview URL and run `node --env-file=.env scripts/check-headers.js`. In Cloudflare dashboard turn on **Always Use HTTPS**, then run `curl.exe -I "http://<domain>"` and confirm an HTTPS redirect.
5. **Restore rehearsal (`S-6`):** In TEST Apps Script editor run `runIntegrityCheck()`; set `RESTORE_SHEET_ID` to a backup copy's ID; run `verifyBackup()`; note a working `/r/` customer token and owner login; set `RESTORE_CONFIRM = "RESTORE <last6>"` and run `applyRestore()`; verify the customer link and owner PIN still work and Home totals match the backup; run `undoRestore()` to restore live data. Record time taken.
6. **Second-owner rehearsal (`CFG-5`, timed, target <= 30 min):** With the second test Google account, follow [`docs/handover/new-owner-setup.md`](handover/new-owner-setup.md) step by step; run `seedSecondOwnerTestData()` (`ENV=test`); put the second `/exec` URL in `web/owners.json`; push; fill `API_URL_2`, `OWNER_PIN_2`, `WORKER_NAME_2`, `WORKER_PIN_2`, `CUSTOMER_TOKEN_2A` in `.env`; run `node --env-file=.env scripts/api-tests-isolation.js`. Record minutes per step, total time, and which script-copy method worked.
7. **`D-56` test:** From the test admin account (editor on owner 2's script), try `clasp push` and publishing a new Web App version of the existing deployment; record whether **Execute as** remains the owner's, and mark the outcome in `docs/handover/admin-runbook.md`.
8. Set `ADMIN_EMAIL` in Script Properties with sharing set to exactly owner + admin, run `auditSharing()`; temporarily add a third account and confirm `auditSharing()` logs `FAIL`, then remove it and log both events in `docs/handover/access-log.md`. Run `goLiveCheck()` on the TEST project and confirm `NOT READY` with the expected test failures.
9. **Device checks on real phone:** open `<preview>/owner/?o=test1` and sign in; open `<preview>/owner/?o=test2` and confirm login screen appears with zero owner 1 data; repeat with `/worker/?o=test1` and `/worker/?o=test2` and confirm offline queue does not cross owners; inspect DevTools console for CSP report-only warnings and compare with [`docs/phase6b-report.md`](phase6b-report.md).
10. Hand [`docs/legal/dpdp-notice-draft.md`](legal/dpdp-notice-draft.md) and [`docs/handover/day0-checklist.md`](handover/day0-checklist.md) to the person running go-live.
11. Merge `phase-6b` into `main`, tag **`v0.0.7`**, and push:
    ```powershell
    git checkout main
    git merge --no-ff phase-6b -m "Merge phase-6b (v0.0.7)"
    git tag -a v0.0.7 -m "Phase 6b: security, restore, multi-owner"
    git push origin main --tags
    ```

---

## Phase 7 — Pilot Build (`v0.0.8` -> `v1.0.0`)

1. Make copies of the TEST Sheets. Push `apps-script/` (`cd apps-script; npx @google/clasp push`), update the **existing** Web App deployment to a **New version**, then in the editor run `setup()` (adds `logging_started_on`) and `runAllTests()` (`ENV` must be `"test"`, expect 37/37 pass).
2. From repo root, run unit tests and static checks:
   ```powershell
   node --test tests/unit
   node scripts/check-security-static.js
   node scripts/check-config.js
   node scripts/scan-secrets.js
   node scripts/check-structure.js
   ```
3. Run all API suites including `scripts/api-tests-pilot.js` (`api-tests-billing.js` only after `resetBillingTestData()`):
   ```powershell
   node --env-file=.env scripts/api-tests.js
   node --env-file=.env scripts/api-tests-worker.js
   node --env-file=.env scripts/api-tests-owner.js
   node --env-file=.env scripts/api-tests-manage.js
   node --env-file=.env scripts/api-tests-report.js
   node --env-file=.env scripts/api-tests-ops.js
   node --env-file=.env scripts/api-tests-security.js
   node --env-file=.env scripts/api-tests-pilot.js
   ```
4. Push `phase-7` (`git push -u origin phase-7`). In Cloudflare Pages dashboard confirm **Web Analytics is OFF** (its beacon violates enforced CSP) and production branch is `main`. Run `node --env-file=.env scripts/check-headers.js` against the preview URL.
5. **CSP device check (BEFORE merging):** On the real low-RAM phone open `/worker/` preview and walk every screen (sign in, list, search, camera wash log, queue offline then online, late log, language toggle, update bar) with remote DevTools open (or device mode on laptop, then repeat camera capture on phone); open `/owner/` on laptop and phone and walk every screen (home, dues, customer page with photo, invoices with **Preview**, QR, mark paid, reminders, import, settings); open `/r/`. Confirm **zero CSP errors** in console. If any screen breaks, use the rollback note in `web/_headers` and `docs/handover/admin-runbook.md`.
6. **Preview test:** On `test1`, open `/owner/#invoices`, tap **Preview** for `2026-11` (or an open month) and compare names and amounts with the `Invoices` tab.
7. **Calendar test:** Set `logging_started_on` in `/owner/#settings` to today, open a customer `/r/` link and confirm prior days show grey `"Not recorded yet"` with the `"Daily records on this page start on <date>."` note; clear `logging_started_on` back to blank afterward.
8. Log a few test washes, run `pilotSummary()` in the Apps Script editor, and inspect the Execution log.
9. Run `node scripts/export-i18n-review.js`; give [`docs/handover/telugu-review.md`](handover/telugu-review.md) to a native Telugu speaker and keep any marked-up copy in `private/`.
10. Practise `node scripts/prepare-import.js --in private/<fake>.csv --out private/<fake>-ready.csv` on a FAKE messy file placed in `private/` and import the result into the TEST project via `/owner/#import`.
11. Merge `phase-7` into `main`, tag **`v0.0.8`**, and push:
    ```powershell
    git checkout main
    git merge --no-ff phase-7 -m "Merge phase-7 (v0.0.8)"
    git tag -a v0.0.8 -m "Phase 7: pilot build"
    git push origin main --tags
    ```
12. Follow [`docs/handover/pilot-plan.md`](handover/pilot-plan.md) and [`docs/handover/day0-checklist.md`](handover/day0-checklist.md) on the real owner's account. Tag **`v1.0.0`** ONLY after every item and blocker in [`docs/go-live-signoff.md`](go-live-signoff.md) is ticked.


