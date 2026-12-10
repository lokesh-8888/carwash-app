# Admin Operations Runbook (Car Wash App v0.0.7-a)

This runbook is for the **system administrator / deployer**, not the car wash owner. All editor procedures below run inside the owner's Google Apps Script project (`script.google.com`) and are intentionally blocked from HTTP (`Api.gs`).

---

## 1. Critical Secrets & Password Manager Checklist (At Go-Live)

When provisioning any owner's Google Sheet + Apps Script project, **immediately save these values in your company password manager**:

| Item | Where it lives | Why losing it is critical |
| :--- | :--- | :--- |
| `SALT` | Apps Script > Project Settings > **Script Properties** | Invalidates all owner/worker PIN hashes and report token hashes (`S-15`). |
| `SIGNING_SECRET` | Apps Script > Project Settings > **Script Properties** | Derives every customer report link (`D-22`). Losing it breaks every sent customer `/r/` link! |
| `SHEET_ID` | Sheet URL / **Script Properties** | Identifies the live production Google Sheet. |
| `ENV` | **Script Properties** (`prod` for live owners) | Must be `prod` for real owners so destructive `Seed.gs` test helpers abort cleanly. |
| Live Web App URL (`/exec`) | Apps Script > Deploy > Manage deployments | Placed into `web/owners.json` under the owner's slug. |

Never store `SALT`, `SIGNING_SECRET`, or `.env` files in git or share them with anyone.

---

## 2. Scheduled Triggers & Failure Notifications

`setup()` calls `installAllTriggers()` (`apps-script/Triggers.gs`), which idempotently installs three time-driven triggers in IST:
1. **`runPhotoCleanup`** — Daily at **02:00 IST** (90-day photo cleanup, `N-2`).
2. **`runWeeklyBackup`** — Weekly on **Sunday at 03:00 IST** (`N-6`).
3. **`runMonthlyInvoicesJob`** — Daily at **05:00 IST** (runs 1st-of-month invoicing unless before `Settings.first_billing_month`).

### Enable Google failure notification emails (one-time per project)
1. Open the Apps Script project (`script.google.com`) > **Triggers** (clock icon in left sidebar).
2. Edit each of the three triggers above (`runPhotoCleanup`, `runWeeklyBackup`, `runMonthlyInvoicesJob`).
3. Set **Failure notification settings** to **Notify me immediately** (recommended) or **Notify me daily**, then save.

---

## 3. Monitoring Health (`last_backup_at` & `LAST_CLEANUP_AT`)

The owner Home screen (`/owner/#home`) displays **Ops warnings** automatically (`D-46`):
- **Backup stale warning:** Shown if `Settings.last_backup_at` is blank or older than **10 days**.
- **Cleanup stale warning:** Shown if Script Property `LAST_CLEANUP_AT` is blank or older than **3 days**.
- **First billing month missing:** Shown if `Settings.first_billing_month` is blank.

To inspect manually:
- **Last backup timestamp:** Open the Google Sheet `Settings` tab > column `last_backup_at`, or check recent `backup` rows in the `Audit` tab.
- **Last cleanup timestamp & cursor:** Open Apps Script > **Project Settings > Script Properties** and inspect `LAST_CLEANUP_AT` and `CLEANUP_CURSOR` (the next `Washes` row index to scan).

---

## 4. Backups, Contents & Restore Procedure

### Location & Contents (`/CarWash/Backups`)
- `runWeeklyBackup()` (`apps-script/Backup.gs`) creates a verified copy in Google Drive folder **`/CarWash/Backups/`** named `CarWash-backup-yyyy-MM-dd-HHmmss`.
- Verification compares all tab names, header rows, and `getLastRow()` counts against the live Sheet. If verification fails, the partial copy is trashed and older backups are **not** pruned.
- On success, older `CarWash-backup-*` files beyond the **newest 8** are trashed (`BACKUP_KEEP_COUNT = 8`), `Settings.last_backup_at` is updated, and an `Audit` entry is written.
- **Important — what a backup does NOT include:**
  1. **Wash / payment Drive photos** (they live in `/CarWash/Photos/`, governed by 90-day retention).
  2. **Apps Script `ScriptProperties`** (`SALT`, `SIGNING_SECRET`, `ENV`, `SHEET_ID`, `LAST_CLEANUP_AT`, `CLEANUP_CURSOR`). That is why `SALT` and `SIGNING_SECRET` must be in your password manager!

### Restore Procedure *(live restore & second-owner test run in Phase 6b)*
1. Identify the latest verified backup in `/CarWash/Backups/` (`CarWash-backup-...`).
2. Copy or open that backup Spreadsheet and note its Spreadsheet ID (from its URL).
3. Update `SHEET_ID` in Apps Script **Project Settings > Script Properties** to the restored Spreadsheet ID (and verify `SALT`, `SIGNING_SECRET`, `ENV=prod` remain set).
4. Run `setup()` in the Apps Script editor to confirm schema/headers and re-attach triggers to the bound/active project if needed, then verify `/owner` login and recent rows.

---

## 5. Manual Photo Cleanup & Google Drive Storage Checks

### Running cleanup manually
1. Open the Apps Script editor, select **`runPhotoCleanup`**, and click **Run**.
2. Check **Execution log** (and the `Audit` tab) for `files_trashed`, `rows_marked`, `rows_skipped`, `elapsed_ms`, `budget_ended`, and `transient_error`.
3. `runPhotoCleanup` runs batches of 500 files inside a **4.5-minute time budget** (`D-39`). If `budget_ended: true`, simply run it again to continue clearing the backlog from `CLEANUP_CURSOR`.
4. Only if you suspect older unsettled rows were skipped or corrected, select **`resetCleanupCursor`** and run it to reset `CLEANUP_CURSOR = 2`, then run `runPhotoCleanup`.

### Drive quota management (15 GB free Google account)
- Trashed Drive files stay in Google Drive Trash and **still count toward the 15 GB quota for 30 days** (`~120 days` total photo footprint ≈ `4.8 GB` at normal volume).
- Check Google Drive Storage (`drive.google.com/#quota`) periodically.
- If usage nears 80%+, confirm `runPhotoCleanup` is succeeding and not stalled (`LAST_CLEANUP_AT`), and do **not** manually empty Drive Trash unless the 30-day recovery safety window is no longer needed.

---

## 6. Go-Live Configuration (`first_billing_month` & Bulk Customer Import)

### Setting `first_billing_month` (`D-45`)
- Before go-live, open `/owner/#settings` (or edit `Settings.first_billing_month`) and set `first_billing_month` to the launch month in `YYYY-MM` format (for example, `2026-12`; future months are rejected).
- Any attempt to run `owner.runInvoices` or the monthly trigger for an earlier month is rejected (`BAD_REQUEST: Billing starts from <month>.`).

### Importing an owner's initial customer register (`D-43`, `D-44`)
1. Keep the owner's raw file (Excel, WhatsApp export, notebook photos) strictly offline in `private/` (never paste real customer PII into chat or git).
2. Format as CSV with header columns matching `tests/fixtures/import-sample.csv`:
   `customer_ref,name,phone,flat_or_address,plan_code,custom_price,start_date,end_date,notes,vehicle_type,number_plate,model,colour`
   - Rows sharing the same non-blank `customer_ref` attach multiple vehicles to one customer (first row carries customer fields; subsequent vehicle rows can leave customer columns blank). Blank `customer_ref` creates a separate 1-row customer.
   - Dates accept `YYYY-MM-DD`, `DD/MM/YYYY`, or `DD-MM-YYYY`.
3. Open `/owner/#import` in the owner app:
   - Upload the CSV and set a **Default start date**.
   - Inspect **Preview & Validation** (fix any row errors reported).
   - Click **Import customers** (safe to retry; `importKey` deduplication prevents double creation).
4. Use the **Send welcome messages** tab below on `/owner/#import` to tap through WhatsApp click-to-chat welcome links (includes each customer's derived `/r/?t=...&o=<slug>` report URL and logs `kind = welcome`).

---

## 7. DPDP Data Erasure Procedure (`D-32`)

Use this editor-only procedure when a customer exercises their right to erasure under India's DPDP Act, 2023. *(There is deliberately no HTTP API or web UI for erasure.)*

1. **Receive & record request:** Receive the request (e.g., over WhatsApp) and note the date and customer's registered phone/flat.
2. **Verify identity:** Confirm the requester actually controls the registered phone/customer account before proceeding.
3. **Stop customer first:** In the owner app (`/owner`), stop the customer (`active = N`, `end_date = today`). `eraseDryRun` refuses active customers.
4. **Dry run in Apps Script editor:**
   - Open **Project Settings > Script Properties** and add:
     - `ERASE_CUSTOMER_ID` = `<customer_id>` (e.g., `CW042`)
     - *(Only if erasing a customer who still has an unpaid balance or credit and the owner approves writing off tracking)* `ERASE_ALLOW_OPEN_BALANCE` = `yes`
   - Run **`eraseDryRun()`** and inspect the Execution log counts (vehicles, washes/photos, follow-ups, audit rows, invoices/payments).
5. **Execute erasure:**
   - Add Script Property `ERASE_CONFIRM` = `ERASE <customer_id>` (exact string, e.g., `ERASE CW042`).
   - Run **`eraseExecute()`**.
   - What it does:
     - Trashes all Drive wash photos (`Washes.photo_file_id`) and payment screenshots (`Payments.screenshot_file_id`) for that customer.
     - Replaces `Customers` PII with `"Erased <customer_id>"`, blanks `phone`, `flat_or_address`, `notes`, `report_token_hash`, and increments `token_version` (immediately invalidating `/r/` links).
     - Blanks `Vehicles.model`/`colour`, sets `number_plate` to `"ERASED<vehicle_id>"`, sets `active = N`.
     - Uses `D-40` system writers to set `Washes.photo_deleted = Y`, `Followups.note = "[erased]"` (and blank `next_followup_date`), and `Audit.detail = "[erased]"` for that customer/vehicle targets.
     - Automatically deletes `ERASE_CUSTOMER_ID` and `ERASE_CONFIRM` Script Properties when done, and writes a count-only `eraseCustomer` entry in `Audit`.
   - *(Cleanup tip)* If you temporarily set `ERASE_ALLOW_OPEN_BALANCE = yes`, delete that Script Property manually afterward.
6. **Confirm to customer:** Reply to the customer confirming personal details and photos have been removed (noting trashed Drive copies clear permanently within ~30 days), while anonymised invoice/payment ledger records keyed only by opaque ID (`<customer_id>`) are retained for tax/accounting compliance (`BR-11` / `S-5`).

---

## 8. Restore Tooling, Integrity Check & Go-Live Gate (`D-51`, `D-55`)

### Integrity Check (`runIntegrityCheck`)
1. Open the Apps Script editor and run **`runIntegrityCheck()`** (chunks `Washes` into 10,000-row blocks over the last 400 days).
2. Review the Execution log (`PASS`/`FAIL`, counts, zero PII) and confirm `LAST_INTEGRITY_AT` and `LAST_INTEGRITY_ERRORS` updated in Script Properties.

### Guarded Restore (`verifyBackup`, `applyRestore`, `undoRestore`)
- **Critical warning:** Any washes, payments, customers, or edits recorded **after** the backup copy was created are **NOT** in the backup and must be recovered/re-entered using the live Sheet's Google Sheets Version History and Drive Trash first.
- `SALT` and `SIGNING_SECRET` stay in Apps Script `ScriptProperties` (never inside backups), so existing worker/owner PINs and customer `/r/` links keep working after restore.
1. Set Script Property `RESTORE_SHEET_ID` to the backup Spreadsheet ID and run **`verifyBackup()`** (`Restore.gs`).
2. Compare logged `rowDiffs` and confirm zero errors (`PASS`).
3. Set `RESTORE_CONFIRM` = `RESTORE <last-6-chars-of-RESTORE_SHEET_ID>` (or `RESTORE_FORCE=yes` only if overriding a broken check) and run **`applyRestore()`**.
   - `applyRestore()` saves the previous ID into `PREVIOUS_SHEET_ID`, switches `SHEET_ID`, clears all `SHEET_ID`-hashed caches (`clearAllTableCaches`), writes a `restore` Audit row into the restored Sheet, sets `LAST_RESTORE_AT`, and removes `RESTORE_*` properties.
4. To revert back to the original live Sheet, set `RESTORE_CONFIRM` = `RESTORE <last-6-of-PREVIOUS_SHEET_ID>` and run **`undoRestore()`**.

### Going-Live Gate (`auditSharing`, `goLiveCheck`)
1. Set `ADMIN_EMAIL` in Script Properties and run **`auditSharing()`** — must pass for Sheet, `/CarWash` tree, and 300 newest photo samples (`AppsScriptProject` reports `NOT VERIFIED` if Drive blocks inspecting the script file).
2. Run **`goLiveCheck()`** — must log `READY` (all 14 production checks passing; verify `owner_slug` reminder matches `web/owners.json`).

---

## 9. Multi-Owner Release Updates (`D-56` OPEN) & `owners.json` Limitation

- **`web/owners.json` public visibility (`D-47`):** Lists `{ slug, apiUrl }` publicly for browser lookup. Before onboarding competing owners, split into per-owner files (`/owners/<slug>.json`) so one owner cannot enumerate another owner's slug list.
- **`D-56` Update distribution across owner copies (mark real outcome after second-owner rehearsal):**
  - **Outcome A (`[ ] Confirmed`):** Data Strive Labs admin (editor on owner's script) can run `clasp push` and deploy a **New version** of the owner's existing Web App deployment while keeping **"Execute as: Me (Owner)"**.
  - **Outcome B (`[ ] Confirmed`):** Platform resets or blocks publishing under the owner's identity for an editor, so the owner (or a supervised screen-share) clicks **Deploy > Manage deployments > New version** on each release.

---

## 10. Incident Response Playbooks

### Enforced CSP Rollback (`D-57`)
- If enforced `Content-Security-Policy` breaks any screen in `/owner` or `/worker`, open [`web/_headers`](../../web/_headers), temporarily change `Content-Security-Policy:` back to `Content-Security-Policy-Report-Only:` on `/worker/*` and `/owner/*`, commit, and push. Confirm **Cloudflare Web Analytics is OFF** on the Pages project (its injected script violates `script-src 'self'`).

### Daily Pilot Summary (`D-60`)
- Run editor-only `pilotSummary()` in [`apps-script/Pilot.gs`](../../apps-script/Pilot.gs) (`PILOT_DAYS` default `7`, range `1..31`) to inspect daily coverage, worker counts, late logs, blank photos, and missed vehicle IDs (counts/IDs only, zero PII).

### A. Worker phone stolen / lost (`S-14`, `D-24`)
1. In `/owner/#workers`, tap **Deactivate** on the lost phone's worker immediately (blocks existing session token on the next API call).
2. Once the worker gets a replacement phone, tap **Reactivate** and **Reset PIN** (`pin_changed_at` permanently invalidates all older tokens for that worker).

### B. Customer `/r/` link leaked (`S-12`, `D-22`)
1. In `/owner`, open that customer's page (`#customer-<id>`) and tap **Regenerate report link**.
2. `token_version` increments immediately, invalidating the leaked token (`"Link not valid"`), and sends the new `/r/?t=...&o=<slug>` link on WhatsApp.

### C. Suspected wrong / unauthorized UPI ID (`S-1`)
1. Open the Google Sheet **`Settings`** tab immediately and check `owner_vpa`, plus **`Audit`** for any recent `owner.changeVpa` or `owner.updateSettings` rows.
2. In `/owner/#settings`, change `owner_pin` (via Change PIN) **and** restore the correct `owner_vpa` (verifies owner PIN and logs the change), then inspect `Audit` and `device_id` to revoke/investigate any unknown sessions.

