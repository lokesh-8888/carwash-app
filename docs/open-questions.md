# Open Questions (Section 8)

Owner to answer before Day 3. Safe defaults are marked **ASSUMPTION** so development can proceed without blocking.

1. **Bike-only price, if anyone has only a bike?**
   - **ASSUMPTION:** Placeholder price `150` (₹150/month) in the `Plans` tab (`BIKE`), configurable by the owner at any time (BR-1).
   - **Owner answer:** 

2. **Do off days ever reduce the bill (e.g. owner's holiday, worker absent 3+ days)?**
   - **ASSUMPTION:** Off days do not reduce the monthly fixed bill in v1 (BR-4). Owner can apply a manual custom override or edit an invoice before marking it sent if an exception is needed.
   - **Owner answer:** 

3. **How many workers, and does each have their own Android phone?**
   - **ASSUMPTION:** 3 workers (matching Section 7 sample data), each with their own low-RAM Android phone. Shared-phone switching (sign out / pick name + PIN) will still work if two workers share a device.
   - **Owner answer:** 

4. **Owner's UPI ID and the exact name shown on it.**
   - **ASSUMPTION:** Placeholder `YOUR_UPI_ID_HERE` and `YOUR_PAYEE_NAME_HERE` stored in the `Settings` tab (never in the repo, CFG-1 / S-16). Real VPA and payee name will be entered during Day 0 setup.
   - **Owner answer:** 

5. **Any customers who pay cash? (Supported as `mode = cash`.)**
   - **ASSUMPTION:** Yes, cash payments are supported via `mode = cash` in the `Payments` tab without requiring a UTR.
   - **Owner answer:** 

6. **Should customers get a WhatsApp message when their invoice is ready on the 1st, or only on reminders?**
   - **ASSUMPTION:** Owner sends a WhatsApp click-to-chat message on the 1st after reviewing and marking invoices as sent, plus follow-up reminders.
   - **Owner answer:** 

7. **Reminder timing: how many days after the 1st, and how often after that?**
   - **ASSUMPTION:** First reminder on Day 5 of the month, then every 3 days (e.g., Days 5, 8, 11, 14) until paid (`reminder_days` configurable in `Settings`).
   - **Owner answer:** 
