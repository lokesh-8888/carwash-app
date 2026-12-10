# Owner Handover Guide (`v0.0.8`)

This guide covers every daily task in your Car Wash Owner App (`/owner/?o=<your-slug>`).

---

## 1. Daily & Monthly Tasks

1. **Add a customer and vehicles**
   - *Where to tap:* **Customers** -> **+ Add Customer** -> fill name, phone, flat/address, plan, start date, and first vehicle plate -> **Save**. (To add a 2nd/3rd vehicle, open the customer -> **+ Add Vehicle**.)
   - `[screenshot: customers-add]`
2. **Import customers from CSV**
   - *Where to tap:* **More** -> **Import Customers** -> choose Billing start date & CSV file -> check preview errors/warnings -> tick **I checked the preview** -> **Import Customers**.
   - `[screenshot: import-preview]`
3. **Change a plan price**
   - *Where to tap:* **More** -> **Plans** -> **Edit** next to the plan -> update price -> **Save**. *(Applies to future invoices only; already-generated invoices never change, `BR-1`.)*
   - `[screenshot: plans-list]`
4. **Set a customer custom price**
   - *Where to tap:* **Customers** -> tap customer name -> **Edit Customer** -> enter **Custom Monthly Price** (or leave blank to use plan price) -> **Save**.
   - `[screenshot: customer-edit]`
5. **Stop a customer**
   - *Where to tap:* **Customers** -> open customer -> **Stop Service** -> pick end date -> confirm. *(Stopped customers keep read-only `/r/` access while they have an open balance, credit, or within 30 days of end date.)*
   - `[screenshot: customer-stop]`
6. **Preview and run monthly invoices**
   - *Where to tap:* **Invoices** -> pick month -> tap **Preview** first (read-only; shows expected total, customer count, and line items without saving anything) -> verify numbers -> tap **Run Invoices Now** and confirm.
   - `[screenshot: invoices-preview]`
7. **Edit one invoice amount**
   - *Where to tap:* **Invoices** -> tap **Edit** next to an unsent, unpaid invoice -> enter new amount and reason -> **Save Amount**.
   - `[screenshot: invoices-edit]`
8. **Mark an invoice as Sent**
   - *Where to tap:* **Invoices** -> tap **Mark Sent** after sending the bill to the customer.
   - `[screenshot: invoices-sent]`
9. **Show UPI QR and Mark Paid**
   - *Where to tap:* **Dues** (or **Invoices**) -> tap **QR** to display the customer's exact-amount UPI QR, or tap **Mark Paid** -> enter amount, mode (`UPI`/`cash`), UTR (for UPI), and optional screenshot -> **Confirm & Save**.
   - `[screenshot: mark-paid-modal]`
10. **Partial and overpaid payments**
    - *Where to tap:* **Mark Paid** -> enter the exact rupee/paise amount received. Partial payments show **Partial** with remaining balance; overpayments leave credit that automatically applies to the next month's invoice.
    - `[screenshot: dues-partial-credit]`
11. **Correct a payment mistake**
    - *Where to tap:* Open the **Customer** page -> under **Payments**, tap **Reverse** next to the wrong entry -> enter reason -> **Add Reversal**. *(Original rows are never deleted; a negative reversing entry is added.)*
    - `[screenshot: payment-reversal]`
12. **Send WhatsApp reminders and welcome links**
    - *Where to tap:* **More** -> **Reminders** -> tap **Send Reminder** (always includes your S-2 payee-name notice) -> tap **Open WhatsApp**. For new customers: **More** -> **Welcome Links** -> **Send Welcome**.
    - `[screenshot: reminders-modal]`
13. **Track customer follow-ups**
    - *Where to tap:* Open **Customer** -> **Notes & Follow-ups** -> add note & next date -> **Save**; view due items anytime on **Home** or **More** -> **Follow-ups**.
    - `[screenshot: followups-list]`
14. **Add a worker or reset a worker PIN**
    - *Where to tap:* **More** -> **Workers** -> **+ Add Worker** (or **Reset PIN** next to a worker). Share the 4-digit PIN directly with that worker. *(Resetting PIN logs out their old phone immediately.)*
    - `[screenshot: workers-pin]`
15. **Deactivate a worker**
    - *Where to tap:* **More** -> **Workers** -> tap **Deactivate** next to the worker. *(Immediately blocks their phone from logging washes.)*
    - `[screenshot: workers-deactivate]`
16. **Export a month's CSVs**
    - *Where to tap:* **More** -> **Export** -> select month -> **Download Invoices & Payments CSV** (Excel-ready with Telugu support).
    - `[screenshot: export-csv]`
17. **Change your UPI ID (VPA)**
    - *Where to tap:* **More** -> **Settings** -> **Change UPI ID** -> enter your 6-digit Owner PIN and new UPI ID -> **Save** -> tap the WhatsApp security alert link to confirm on your phone (`S-1`).
    - `[screenshot: settings-vpa]`
18. **Where backups live & how to ask for a restore**
    - Weekly verified Sheet backups are saved automatically every Sunday (`03:00 IST`) in your Google Drive under **`/CarWash/Backups/`** (`CarWash-backup-...`).
    - To restore an earlier backup, **contact Data Strive Labs** with the backup date/time — do not edit Sheet IDs or tabs yourself.

---

## 2. How Updates Reach Your Copy (`D-56`)

Your business runs on **your own Google Apps Script copy** inside your Google account (`Execute as: Me`). When Data Strive Labs releases a fix or update:
- **Current `D-56` status (`OPEN` from Phase 6b):** Data Strive Labs updates the script code in your project, and a **New version** of your existing Web App deployment must be published so your `/exec` URL picks up the update. Depending on the final second-owner permission outcome recorded in `D-56`, either Data Strive Labs (as Editor) publishes that new version directly without changing **"Execute as: Me"**, or you click **Deploy > Manage deployments > Edit > New version > Deploy** on a quick screen-share.

---

## 3. Frequently Asked Questions (FAQ)

- **Customer paid cash:** Tap **Mark Paid**, set Mode to **Cash** (no UTR required), enter the exact amount, and save.
- **Customer disputes a wash:** Open their **Customer** page -> **Last 30 Washes** -> tap **View Photo** (photos stay available for 90 days; after 90 days, the timestamped wash log remains).
- **Customer asks to delete their data (DPDP):** **Do NOT delete rows in the Google Sheet yourself.** Stop the customer in `/owner`, then message Data Strive Labs with their `customer_id` so the official erasure procedure (`eraseDryRun` / `eraseExecute`) is run safely.
- **Worker or owner phone lost:**
  - *Worker phone:* Go to **More > Workers** -> tap **Deactivate** immediately.
  - *Owner phone:* Contact Data Strive Labs immediately, sign in from another device, and change your Owner PIN (**More > Settings** / `setupOwnerPin`) — changing the PIN revokes older 30-day owner sessions immediately.
- **Wrong payee name or wrong UPI ID:** Stop sharing QR/links immediately, check **More > Settings** (`UPI Payment ID`) and the `Audit` tab, change your Owner PIN + UPI ID if needed, and contact Data Strive Labs.
- **Home banner warnings (what each means):**
  - *Backup stale (>10 days):* Weekly backup hasn't completed recently — notify Data Strive Labs to check Triggers / run `runWeeklyBackup()`.
  - *Photo cleanup stale (>3 days):* Daily 90-day photo cleanup needs attention — notify Data Strive Labs to run `runPhotoCleanup()`.
  - *First billing month missing:* Go to **More > Settings** and set **First Billing Month** (`YYYY-MM`).
  - *Drive storage >= 80%:* Check Google Drive storage; do not delete `/CarWash/Photos` manually — contact Data Strive Labs.
