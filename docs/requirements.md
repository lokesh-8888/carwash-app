# Car Wash App — Requirements (v1.1)

**Date:** Dec 9, 2026 · **Author:** @Anudeep

> **Changes since v1:** Updated in place (`D-62`) from [`docs/requirements-fixes.md`](requirements-fixes.md) and Phase 7 decisions (`D-57`–`D-63`): updated `/r/?t=<token>&o=<slug>` routing & `?o=<slug>` multi-owner lookup, 10-tab Sheet schema (`Audit`, `Followups`, `token_version`, `pin_changed_at`, `reverses_payment_id`, `Washes.source` `late`, `Settings.welcome_template`, `first_billing_month`, `logging_started_on`), `setupOwnerPin()`, 90-day removal + 30-day Drive trash + `D-40` / `D-32` DPDP erasure, `05:00–06:00` IST invoice trigger + read-only `Preview`, `logging_started_on` `"Not recorded yet"` calendar state, enforced CSP on all routes, and removal of Phase 0 spike pages. Unconfirmed owner business assumptions remain marked `(assumption, confirm with owner)`.

v1 lets a car wash owner with 300+ customers log every daily wash, bill each customer on the 1st, collect by UPI QR, and see who owes what at `cw.datastrivelabs.in` — at ₹0/month running cost.

---

## 1. Overview

The owner today tracks washes and dues from memory; v1 must replace memory with a record he trusts.

v1 must prove: the owner can bill 300+ customers on the 1st and say who has paid, who hasn't and how much, without remembering.

| Role | Who | Device | Language | What they do |
| --- | --- | --- | --- | --- |
| Worker | Wash staff (count TBD) | Android phone, low RAM | Telugu default, English toggle | Log each wash with a photo |
| Owner | Car wash owner | Android phone + laptop | English | Set prices, manage customers, bill, collect, follow up |
| Customer | 300+ vehicle owners | Any phone browser | English | See washes, dues, pay by UPI |
| Admin | Data Strive Labs | Laptop | English | Setup, deployment, support |

**Ownership:** the Sheet and Drive live in the owner's Google account (his data). The code belongs to Data Strive Labs; the owner gets a licence to use it. The owner will pay later, terms TBD.

---

## 2. Business rules

Billing is a fixed monthly subscription per customer, raised on the 1st for the previous month and paid by UPI to the owner's personal account.

**Pricing (owner-editable, stored in a `Plans` tab):**

| Plan code | Covers | Default price (₹/month) |
| --- | --- | --- |
| `CAR` | 1 car | 400 |
| `CAR_BIKE` | 1 car + 1 bike | 500 |
| `BIKE` | 1 bike | 150 (assumption, confirm with owner) |

**Rules:**

- **BR-1 Prices.** Owner can change any plan price. A change applies from the next invoice; past invoices never change.
- **BR-2 Custom price.** Owner can set a per-customer override price (discounts, special deals). Override beats plan price.
- **BR-3 Multiple vehicles.** One customer can have many vehicles. One invoice per customer per month, one line per vehicle, total at the bottom.
- **BR-4 Daily wash, fixed fee.** Each vehicle is washed daily. Off days do not reduce the bill in v1 (assumption, confirm with owner).
- **BR-5 Invoice date.** On the 1st in the 05:00–06:00 IST window, the system creates invoices for the previous month for every active customer (guarded by `Settings.first_billing_month`). Reference format: `CW<customer#>-<MMYY>`, e.g. `CW014-1125`.
- **BR-6 Joining mid-month.** First invoice is pro-rated by days active, rounded to the nearest ₹10 (owner can edit before sending).
- **BR-7 Stopping.** Owner marks a customer inactive with an end date. No invoice for later months; old dues stay. Stopped customers retain read-only `/r/` access while open balance > 0, credit > 0, or within 30 days of `end_date` (`D-34`).
- **BR-8 Unique amount.** Each invoice amount gets unique paise (₹400.14) so the owner can match a UPI credit by amount if the note is missing (`1..99` unique paise best-effort per whole rupee; `PAISE_REUSED` flag if >99 open invoices share a rupee amount, `D-8`; assumption, confirm with owner).
- **BR-9 Status.** `Unpaid` (₹0 received) · `Partial` (some) · `Paid` (full) · `Overpaid` (more than due; excess becomes credit on next invoice).
- **BR-10 Allocation.** A payment clears the oldest unpaid invoice first, unless the owner picks a specific invoice.
- **BR-11 No edits, only corrections.** Payment rows are never edited or deleted. A mistake is fixed by adding a reversing row (negative amount) with a reason. Four `D-40` editor/system-only DPDP/cleanup ledger updates (`markPhotosDeleted`, `scrubFollowups`, `scrubAuditDetail`, `removeTestWashRows`) are the sole documented exceptions (`D-32`, `D-40`).
- **BR-12 Proof.** Wash photos are kept 90 days. Older disputes are settled by the wash log (date, time, worker) without the photo.

---

## 3. Architecture and hosting

One static web app on `cw.datastrivelabs.in` talks to one Apps Script API that reads and writes the owner's Sheet and Drive; running cost is ₹0.

| Layer | Choice | Notes |
| --- | --- | --- |
| Web app (PWA) | HTML/CSS/vanilla JS, installable | One codebase, three areas: `/worker`, `/owner`, `/r/?t=<token>&o=<slug>` (`D-30`); neutral `noindex` root + `robots.txt` (`D-63`) |
| Hosting | Cloudflare Pages (free), CNAME `cw.datastrivelabs.in` | Deploy from the Company GitHub repo on every push to `main` |
| API | Google Apps Script Web App, deployed from owner's account | "Execute as: me", "Access: anyone"; every call checks a token |
| Database | Google Sheet in owner's Drive | Tabs in Section 4 |
| Photos | Google Drive folder `/CarWash/Photos/YYYY-MM` | Compressed on the phone before upload |
| QR | Client-side JS library (e.g. `qrcode-generator`) | `upi://pay?pa=<owner VPA>&pn=<name>&am=<amount>&tn=<ref>&cu=INR` |
| Reminders | WhatsApp click-to-chat links | Owner taps; no WhatsApp API in v1 |
| Scheduled jobs | Apps Script time triggers | Invoicing on 1st, weekly backup, 90-day photo cleanup |

**Access (no passwords to remember):**
- **Worker:** picks name + 4-digit PIN once; device stays signed in 30 days.
- **Owner:** 6-digit PIN + device remembered; PIN change from settings. Owner pages never cached on shared phones.
- **Customer:** private link with a 12-character random token. Read-only. Owner can regenerate a token if a link leaks.

Apps Script returns only the data that role is allowed to see. Tokens and PINs are stored hashed in a `Settings` tab.

**API calls:** send `POST` with `Content-Type: text/plain` to avoid CORS preflight on Apps Script.

### 3.1 Configurable for other car wash owners

The same app must be reusable for any other car wash or vehicle-cleaning business by changing configuration only, with no code changes. The first owner is customer #1; every later owner gets their own copy.

**Model:** one copy per owner (₹0 for Data Strive Labs). Each owner gets their own Sheet, Drive folder and Apps Script in their own Google account. Their data never mixes with another owner's.

| What changes per owner | Where it lives |
| --- | --- |
| Business name, logo, owner name, phone, WhatsApp number | `Settings` tab |
| UPI ID (VPA) and payee name | `Settings` tab |
| Plans and prices (car, bike, SUV, any new plan) | `Plans` tab |
| Billing day (default 1st), reminder days, reminder message text | `Settings` tab |
| Invoice prefix (default `CW`) | `Settings` tab |
| Worker app language (Telugu/English/other) and customer language | `Settings` tab + `lang.json` |
| Photo retention days (default 90) | `Settings` tab |
| Web address | `cw.datastrivelabs.in/<area>/?o=<owner-slug>` (`D-47`) |

**Build rules that make this work:**
- **CFG-1** No owner name, UPI ID, price, phone or text is hard-coded. Everything above is read from `Settings` or `Plans`.
- **CFG-2** A `setup()` Apps Script function creates all tabs, headers, triggers and Drive folders in a blank Sheet in under 2 minutes.
- **CFG-3** The web app reads the owner slug from the URL (`?o=<slug>`) and calls that owner's Apps Script URL, held in `web/owners.json` in the repo (public client config; split to per-owner JSON files before competing owners; endpoints enforce token/PIN checks).
- **CFG-4** A written "New owner setup" checklist (≤30 minutes): copy template, run `setup()` and `setupOwnerPin()` (`D-48`), fill `Settings`, import customers (`scripts/prepare-import.js` offline prep + `/owner/#import`), add slug to `web/owners.json`, deploy.
- **CFG-5** Acceptance test: set up a second test owner with different prices, UPI ID and business name. Both owners work side by side and neither sees the other's data.

Later (v2, when there are 10+ owners): move to one shared database with per-owner login and a Data Strive Labs admin panel. Not needed now.

---

## 4. Data model (Google Sheet)

Ten tabs; `Washes`, `Payments`, `Audit`, and `Followups` are append-only (except the four `D-40` system writers), and `Invoices` are generated, never typed by hand.

| Tab | Columns | Written by |
| --- | --- | --- |
| `Plans` | `plan_code`, `label`, `price`, `active` | Owner |
| `Customers` | `customer_id` (`CW001`…), `name`, `phone`, `flat_or_address`, `plan_code`, `custom_price`, `start_date`, `end_date`, `active`, `report_token_hash`, `notes`, `token_version` | Owner |
| `Vehicles` | `vehicle_id`, `customer_id`, `type` (`car`/`bike`), `number_plate`, `model`, `colour`, `active` | Owner |
| `Workers` | `worker_id`, `name`, `phone`, `pin_hash`, `active`, `pin_changed_at` | Owner |
| `Washes` | `wash_id`, `vehicle_id`, `customer_id`, `worker_id`, `washed_at`, `photo_file_id`, `photo_deleted` (`Y`/`N`), `source` (`app`/`manual`/`late`) | Worker app |
| `Invoices` | `invoice_ref`, `customer_id`, `month` (`YYYY-MM`), `line_items_json`, `amount_due`, `created_at`, `sent_at`, `status`, `amount_received`, `balance`, `days_overdue` | Monthly job |
| `Payments` | `payment_id`, `customer_id`, `invoice_ref`, `amount` (negative = reversal), `paid_on`, `mode` (`UPI`/`cash`), `utr`, `screenshot_file_id`, `reason`, `marked_by`, `marked_at`, `reverses_payment_id` | Owner |
| `Settings` | `business_name`, `logo_url`, `owner_slug`, `owner_name`, `owner_vpa`, `whatsapp_number`, `owner_pin_hash`, `invoice_prefix`, `billing_day`, `reminder_days`, `reminder_template`, `worker_language`, `photo_retention_days`, `last_backup_at`, `default_country_code`, `welcome_template`, `first_billing_month`, `logging_started_on` | Admin / Owner |
| `Audit` | `audit_id`, `at`, `actor_role`, `actor_id`, `action`, `target`, `detail`, `device_id` | System |
| `Followups` | `followup_id`, `customer_id`, `kind` (`note`/`followup_done`/`reminder`/`welcome`), `note`, `invoice_ref`, `next_followup_date`, `created_at`, `created_by` | Owner |

**Size check:** 300 customers × ~1.3 vehicles × 30 washes ≈ 12,000 Wash rows/month, ~144,000/year. Fine for Sheets, but slow to read whole. **Rule:** all live `Washes` reads use windowed/column-only scans (`D-41`); yearly archiving (`Archive.gs`) is deferred to `v1.1` (Jan 2028).

---

## 5. Functional requirements

Each requirement is done only when its acceptance test passes on the real low-RAM Android phone.

### 5.1 Worker app (`/worker`) — Telugu default

| ID | Requirement | Acceptance test |
| --- | --- | --- |
| W-1 | Sign in once with name + 4-digit PIN | Given a valid PIN, when the worker signs in, then they stay signed in for 30 days |
| W-2 | Today's list of vehicles, searchable by last 4 digits of number plate | Typing `"4521"` shows matching vehicles in under 1 s |
| W-3 | Tap vehicle → camera opens → photo → saved | Full flow ≤15 s on 4G; a green "Done" tick shows |
| W-4 | Already-washed vehicles show a tick and move to the bottom | Washed vehicle cannot be logged twice the same day without "Wash again?" confirm |
| W-5 | Works with weak network | If upload fails, the wash is queued on the phone and retried automatically; queue count is visible |
| W-6 | "Forgot to log" | Worker can log a wash for yesterday only, marked `source = late` |
| W-7 | My count today | Header shows `"Today: 42 washes"` |

### 5.2 Owner dashboard (`/owner`) — English

| ID | Requirement | Acceptance test |
| --- | --- | --- |
| O-1 | Home: total due, collected this month, # unpaid, # partial, washes today | Numbers match the Sheet exactly |
| O-2 | Dues list sorted by days overdue, filter: unpaid / partial / paid / all | 300 customers load in ≤3 s |
| O-3 | Customer page: vehicles, last 30 washes with photos, invoices, payments | Photo older than 90 days shows `"Photo removed"` |
| O-4 | Add / edit customer and vehicles; set plan or custom price | New customer appears in worker app within 1 min |
| O-5 | Plans: edit prices | Change applies to next invoice only (BR-1) |
| O-6 | Invoices: run on 1st automatically (05:00–06:00 IST window, `first_billing_month` guarded); read-only Preview (`D-59`), edit one amount, and mark "sent" | Previous-month invoices exist by 06:30 on the 1st; Preview writes zero rows |
| O-7 | QR per invoice, full-screen, with amount and reference | Scanned with GPay, PhonePe, Paytm: amount and note pre-filled |
| O-8 | Mark Paid: amount (defaults to balance), mode UPI/cash, UTR optional, screenshot optional | ₹200 on a ₹400.14 invoice → status Partial, balance ₹200.14 |
| O-9 | Correct a payment: adds a reversing row with reason | Original row unchanged; balance recalculated |
| O-10 | Reminder: "Send" opens WhatsApp with pre-filled English message, report link and amount | After sending, row shows `"Reminded 2 Dec"`; "Next" jumps to next unpaid customer |
| O-11 | Follow-ups: add a note + next follow-up date to any customer | Today's follow-ups list on home screen |
| O-12 | Workers: add, deactivate, reset PIN; washes per worker per day | Deactivated worker cannot sign in |
| O-13 | Export month to Excel/CSV | One click downloads invoices + payments |

### 5.3 Customer report (`/r/?t=<token>&o=<slug>`) — English, read-only

| ID | Requirement | Acceptance test |
| --- | --- | --- |
| C-1 | Shows customer name, vehicles, this month's wash calendar (`washed`, `not_washed`, `not_active`, `not_recorded` before `logging_started_on`, `future`) | Calendar matches `Washes` tab; days before `logging_started_on` without washes show `"Not recorded yet"` (`D-58`) |
| C-2 | Tap a day → photo (if under 90 days) and time | Wrong token shows `"Link not valid"`, no data |
| C-3 | Dues: current invoice, balance, last 6 months' history | Paid months show `"Paid on <date>"` |
| C-4 | "Pay now" shows the UPI QR on desktop and opens the UPI app on mobile | Payment reaches owner's VPA with reference in note |
| C-5 | "I've paid" button opens WhatsApp to owner with `"Paid ₹X for CW014-1125"` | Owner gets the message pre-filled |

---

## 6. Non-functional requirements

The app must stay fast on a ₹6,000 phone and stay inside Google's free limits for a year without anyone touching it.

| ID | Area | Requirement |
| --- | --- | --- |
| N-1 | Image compression | Resize to max 1024 px on the long side, JPEG quality 0.6, target ≤100 KB, done on the phone before upload (canvas). Reject upload if >300 KB after compression |
| N-2 | 90-day cleanup | Daily trigger at 02:00 IST moves photos older than 90 days to Drive trash (up to 30 days extra before permanent purge) and sets `photo_deleted = Y` (`D-39`). Wash row stays. Runs in 500-file batches inside 4.5-min cursor budget (`CLEANUP_CURSOR`). |
| N-3 | Storage budget | ~12,000 photos/month × 100 KB ≈ 1.2 GB/month; 90 days ≈ 3.6 GB, within the free 15 GB. Owner sees Drive used % on home screen; warn at 80% |
| N-4 | Speed | Worker list ≤1 s from cache; any owner screen ≤3 s; wash save ≤15 s end to end |
| N-5 | Offline | App shell and today's list cached by a service worker; washes queue offline (W-5) |
| N-6 | Backup | Weekly trigger copies the Sheet to `/CarWash/Backups`, keeps last 8 copies |
| N-7 | Audit | Every write records who and when. No deletes on `Washes` or `Payments` |
| N-8 | Security | Tokens/PINs hashed (SHA-256 + salt); customer token gives only that customer's data; owner VPA never editable from worker or customer pages |
| N-9 | Errors | Every failure shows a plain message in the user's language and a retry button; never a silent fail |
| N-10 | Script limits | Batch Sheet reads/writes (one `getValues` per call, not per row); cache the customer list in `CacheService` for 5 min |
| N-11 | Telugu layout | Font 16–18 px, line-height 1.6, tap targets ≥48 px; passes screenshot review on 720p |

### 6.1 Security of data and payments

The app never holds or moves money: customers pay from their own UPI app straight into the owner's bank, and the app only shows a QR. Security means protecting the UPI ID, the payment records and customer data.

**Payments**

| ID | Risk | Control | Acceptance test |
| --- | --- | --- | --- |
| S-1 | UPI ID changed so money goes elsewhere | UPI ID editable only in owner Settings, needs owner PIN, every change logged and prepares click-to-chat WhatsApp alert link (`D-26`) | Changing VPA without PIN fails; with PIN, a log row and WhatsApp alert link appear |
| S-2 | Customer pays the wrong person | Customer page and reminder say "Check the name shown is [owner name] before paying" | Text visible on C-4 and in reminder template |
| S-3 | Fake "I've paid" screenshot | Never auto-mark paid. Owner confirms in bank SMS/UPI app, then marks paid with UTR | No code path sets status Paid without an owner Mark Paid action |
| S-4 | Same payment counted twice | UTR must be unique across `Payments` | Entering an existing UTR is blocked with a message |
| S-5 | Payment records altered | `Payments` append-only; corrections by reversing row with reason; who/when on every row | No edit or delete button exists; API rejects update/delete calls |
| S-6 | Records lost | Weekly backup (N-6) + Sheet version history | Restore from backup tested once before go-live |

**Data and access**

| ID | Control | Acceptance test |
| --- | --- | --- |
| S-7 | Owner's Google account has 2-step verification on before go-live | Checked on Day 0 checklist |
| S-8 | Sheet and Drive shared only with owner + one Data Strive Labs admin account; never with workers or personal accounts | Sharing list shows exactly 2 accounts |
| S-9 | Intern builds on a test copy; access removed on the last day | Real Sheet sharing never includes intern; removal logged |
| S-10 | Role checks in Apps Script, not just in screens: worker = vehicles + washes; customer = own data only; owner = all | Calling owner API with a worker or customer token returns `"Not allowed"` |
| S-11 | Photos stay private in Drive (never "anyone with the link"); served as thumbnails only after token/PIN check | Opening a Drive file ID directly without login fails |
| S-12 | Customer link = 12-char random token; owner can regenerate; old link stops working | After regenerate, old link shows `"Link not valid"` |
| S-13 | Minimum data per screen: workers see name + last 4 plate digits, no phone numbers; customer page shows no other customer's data | Worker screen and API response contain no `phone` field |
| S-14 | Lost phone: owner deactivates worker in one tap | Deactivated worker's next call is rejected |
| S-15 | Brute-force guard: 5 wrong PINs locks that device for 15 min | 6th attempt within 15 min is refused |
| S-16 | HTTPS only (Cloudflare Pages); no secrets in GitHub repo (Apps Script URLs and salts kept in Script Properties) | Repo search for VPA, salt, PIN returns nothing |
| S-17 | Each owner's data in their own Google account (Section 3.1) | Test owner 2 cannot read owner 1 data with any token |

**Personal data (DPDP Act 2023):** tell customers once, on the report page and at signup, what is collected (name, phone, address, vehicle number, wash photos) and why (service and billing). Delete/anonymise PII and trash photos on request via editor-only `eraseDryRun`/`eraseExecute` (`D-32`, retaining opaque numeric ledger keyed by `customer_id`, pending lawyer confirmation). Photos auto-trashed after 90 days (up to 30 more days in Drive Trash). Owner is the data owner; Data Strive Labs processes it on his behalf. Get the notice wording checked by a lawyer. Enforced CSP is active on `/r/*`, `/owner/*`, and `/worker/*` (`D-36`, `D-57`). Also note API error code `ALREADY_WASHED` (`D-16`).

**Known limit:** Sheets + Apps Script is adequate for a single small business, not bank-grade; all data depends on the owner's Google account. Move to a real database with role-based login in v2 (10+ owners).

---

## 7. Sample data

Build and test with this fake data until the owner's real list is imported; it covers every plan, multiple vehicles, a mid-month join and a stopped customer.

**Customers**

```csv
customer_id,name,phone,flat_or_address,plan_code,custom_price,start_date,end_date,active
CW001,Ravi Kumar,9000000001,A-101 Sunrise Apts,CAR,,2026-11-01,,Y
CW002,Lakshmi Devi,9000000002,A-204 Sunrise Apts,CAR_BIKE,,2026-11-01,,Y
CW003,Suresh Reddy,9000000003,B-305 Sunrise Apts,CAR,350,2026-11-01,,Y
CW004,Priya Sharma,9000000004,B-102 Sunrise Apts,CAR,,2026-11-16,,Y
CW005,Kiran Rao,9000000005,C-401 Sunrise Apts,CAR,,2026-11-01,,Y
CW006,Anitha Naidu,9000000006,C-210 Sunrise Apts,CAR_BIKE,,2026-10-01,2026-11-30,N
```

**Vehicles** (`CW005` has two cars → two invoice lines)

```csv
vehicle_id,customer_id,type,number_plate,model,colour
V001,CW001,car,TS09EA4521,Swift,White
V002,CW002,car,TS08FB1190,Creta,Grey
V003,CW002,bike,TS08GC7734,Activa,Black
V004,CW003,car,AP39CD2208,i20,Red
V005,CW004,car,TS07HJ6612,Nexon,Blue
V006,CW005,car,TS10KK3301,Innova,Silver
V007,CW005,car,TS10KL3302,Baleno,White
V008,CW006,car,TS09MN8890,City,Black
V009,CW006,bike,TS09MP8891,Pulsar,Blue
```

**Workers:** W1 Ramesh, W2 Venkat, W3 Srinu (PIN `1111`/`2222`/`3333`, test only).

**Expected November invoices (golden set):**

| Invoice | Customer | Lines | Amount due (₹) | Test payment | Expected status |
| --- | --- | --- | --- | --- | --- |
| `CW001-1126` | Ravi | CAR | `400.xx` | `400.xx` | Paid |
| `CW002-1126` | Lakshmi | CAR_BIKE | `500.xx` | `250` | Partial |
| `CW003-1126` | Suresh | CAR (custom) | `350.xx` | — | Unpaid |
| `CW004-1126` | Priya | CAR, joined 16 Nov | `200.xx` (pro-rated) | `200.xx` | Paid |
| `CW005-1126` | Kiran | CAR + CAR | `800.xx` | `900` | Overpaid, ₹100 credit to Dec |
| `CW006-1126` | Anitha | CAR_BIKE, stopped 30 Nov | `500.xx` | — | Unpaid; no Dec invoice |

`.xx` = the unique paise from BR-8.

---

## 8. Scope, done, open questions

**Out of scope for v1:** payment gateway or automatic payment detection · WhatsApp Business API / auto-sent messages · UPI AutoPay · native app · shared multi-tenant database and admin panel for many owners (v1 uses one copy per owner, Section 3.1) · GST invoices · Hindi or other languages · number-plate OCR · voice input.

**Definition of done:**
- [ ] All W-, O-, C- acceptance tests pass on the real low-RAM Android phone
- [ ] Golden set in Section 7 produces exactly the expected statuses
- [ ] QR tested with ₹1–5 real payments on GPay, PhonePe, Paytm
- [ ] Photos ≤100 KB; 90-day cleanup tested by back-dating 5 test photos
- [ ] Live at `cw.datastrivelabs.in` over HTTPS, deployed from GitHub
- [ ] Second test owner set up from config alone in ≤30 minutes (CFG-5)
- [ ] All security tests S-1 to S-17 pass; reviewed by Data Strive Labs before go-live
- [ ] Owner's real customer list imported and checked by owner
- [ ] Workers log washes unaided for 3 real mornings
- [ ] Owner reconciles 10 real payments without remembering who paid
- [ ] Handover doc: add customer, change price, run invoices, mark paid, correct payment, restore backup

**Open questions (owner to answer before Day 3):**
1. Bike-only price, if anyone has only a bike? (assumption, confirm with owner)
2. Do off days ever reduce the bill (e.g. owner's holiday, worker absent 3+ days)? (assumption, confirm with owner)
3. How many workers, and does each have their own Android phone? (assumption, confirm with owner)
4. Owner's UPI ID and the exact name shown on it.
5. Any customers who pay cash? (Supported as `mode = cash`; assumption, confirm with owner)
6. Should customers get a WhatsApp message when their invoice is ready on the 1st, or only on reminders? (assumption, confirm with owner)
7. Reminder timing: how many days after the 1st, and how often after that? (5, 10, 20; assumption, confirm with owner)

> [!NOTE]
> **Risk to note:** the owner's UPI is a personal account. Around 300 business receipts a month into a savings account can draw bank questions; a free current account or UPI merchant (business) QR is worth considering later. Not a blocker for v1.
