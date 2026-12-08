# Day-0 Go-Live Checklist (S-7, S-8, S-9)

Complete **every box** before handing the live app to a real car wash owner:

- [ ] **Google Account Security (`S-7`):** Confirm 2-step verification (2FA) is turned **ON** on the owner's Google account.
- [ ] **Private Sharing Only (`S-8`):** Share the live Google Sheet, `/CarWash` Drive folder, and Apps Script project **only** with the owner account and the single Data Strive Labs admin account (never personal or worker accounts).
- [ ] **Run Sharing Audit:** Set Script Property `ADMIN_EMAIL` and run `auditSharing()` in Apps Script editor -> all checkable items show `PASS`.
- [ ] **Environment Mode (`D-48`):** Confirm Script Property `ENV` is `"prod"` (never `"test"` on a real owner Sheet).
- [ ] **Owner PIN (`D-48`):** Set `INITIAL_OWNER_PIN` (6 strong non-sequential/non-repeated digits, never `123456`), run **`setupOwnerPin()`**, and verify `INITIAL_OWNER_PIN` was deleted afterwards.
- [ ] **Run `setup()`:** Confirm all 10 tabs, `'@'` text formatting, `/CarWash` folders, `SALT`, `SIGNING_SECRET`, defaults, and 3 time triggers (`runPhotoCleanup`, `runWeeklyBackup`, `runMonthlyInvoicesJob`) are installed cleanly.
- [ ] **Trigger Failure Notifications:** In Apps Script > **Triggers**, set **Failure notification settings > Notify me immediately** on all 3 triggers.
- [ ] **Owner App Settings:** Owner logs in and sets `business_name`, `owner_name`, `owner_slug`, `whatsapp_number`, `owner_vpa`, `first_billing_month`, and `Plans` prices.
- [ ] **Web App Deployment:** Deploy from the **OWNER's** Google account as Web App (**Execute as: Me**, **Access: Anyone**).
- [ ] **Public Config (`owners.json`):** Add `{ "slug": "<owner_slug>", "apiUrl": "<owner_exec_url>" }` to `web/owners.json` and deploy to Cloudflare Pages.
- [ ] **Password Manager (`admin-runbook.md`):** Save `SALT`, `SIGNING_SECRET`, `SHEET_ID`, and the Web App `/exec` URL in the company password manager.
- [ ] **Backup & Restore Rehearsal (`S-6`):** Run `runWeeklyBackup()`, then rehearse `verifyBackup()` -> `applyRestore()` -> `undoRestore()` once on the backup copy.
- [ ] **Go-Live Gate (`D-55`):** Run `runIntegrityCheck()` (0 errors), then run `goLiveCheck()` and confirm final line prints **`READY`**.
- [ ] **Cloudflare HTTPS:** Confirm **Always Use HTTPS** is ON in Cloudflare for `cw.datastrivelabs.in`.
- [ ] **Developer/Intern Access Cleanup (`S-9`):** Remove any intern/temporary developer access from Sheet/Drive/Script and record removal the same day in [`docs/handover/access-log.md`](access-log.md).
- [ ] **Legal & Notices:** Deliver reviewed [`docs/legal/dpdp-notice-draft.md`](../legal/dpdp-notice-draft.md) notice wording for customer sign-up/report page.
