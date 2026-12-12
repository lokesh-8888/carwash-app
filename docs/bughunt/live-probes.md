# Manual & Live Device Probes (`bughunt`)

All items below require real Google accounts, real Sheets/Drive/Apps Script, real phones, WhatsApp, or UPI apps and must be run against the **TEST** environment only.

1. **BUG-003 (Shared Phone Offline Queue):**
   - Env: Test PWA (`/worker/?o=test1`) on Android phone.
   - Steps: Sign in as Worker 1, turn on Airplane Mode, log 1 wash, sign out, turn off Airplane Mode, sign in as Worker 2.
   - Expected (bug present): Queued wash uploads under Worker 2's token (`Washes.worker_id` = Worker 2).

2. **BUG-005 (WhatsApp Welcome Link Trailing Period):**
   - Env: Test Owner (`/owner/?o=test1#welcome`) + WhatsApp on phone.
   - Steps: Tap Send on default welcome message, send to test number, tap the auto-linked URL in WhatsApp.
   - Expected (bug present): If WhatsApp includes the trailing `.` in `&o=test1.`, `/r/` shows "Link not valid".

3. **BUG-009 (Hand-Edited Settings Date Coercion):**
   - Env: Test Google Sheet `Settings` tab + `/owner/?o=test1#invoices`.
   - Steps: Type `2026-11` directly into `Settings.first_billing_month` in Google Sheets, then reload `/owner/?o=test1#invoices`.
   - Expected (bug present): UI displays `2026-10` instead of `2026-11`.

4. **BUG-014 (Stale Customer Report Pay Button):**
   - Env: Test `/r/?t=<CUSTOMER_TOKEN_1>&o=test1` + `/owner/?o=test1`.
   - Steps: Open `/r/` with an unpaid invoice, mark it Paid in `/owner/`, switch back to `/r/` within 30 seconds and tap `Pay`.
   - Expected (bug present): `upi://pay` opens with the old unpaid amount.

5. **iOS / Safari PWA & In-App Browser Checks (Sections 4E & 4G):**
   - Env: iPhone Safari + WhatsApp in-app browser opening `/r/?t=<CUSTOMER_TOKEN_1>&o=test1`.
   - Verify: `upi://pay` launch, QR fallback, camera capture `<input type="file" accept="image/*" capture="environment">`, and 7-day Safari ITP storage eviction.
