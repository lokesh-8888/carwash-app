# Car Wash App (v2 Cloudflare) — Owner & Admin Handover

Quick operational guide for running the live Cloudflare Pages + Workers + D1 app.

## 1. Access Links
Replace `<DOMAIN>` with your live Cloudflare Pages domain and `<slug>` with the shop slug (e.g. `sparkle`).

- **Admin Console:** `https://<DOMAIN>/admin/` (requires Worker secret `ADMIN_SECRET`)
- **Owner Portal:** `https://<DOMAIN>/owner/?o=<slug>` (6-digit owner PIN)
- **Worker App:** `https://<DOMAIN>/worker/?o=<slug>` (worker name + 4-digit PIN)
- **Customer Report:** `https://<DOMAIN>/r/?t=<12-char-token>&o=<slug>` (private read-only link)

## 2. Add a New Owner (Zero Code / Zero Git Push)
1. Open `/admin/`, enter `ADMIN_SECRET`, click **Unlock**.
2. Fill **Create New Owner** (slug, business name, owner name, strong 6-digit PIN, optional WhatsApp/UPI ID, invoice prefix, first billing month, starter plan prices, worker language).
3. Click **Create Owner** and share the generated **Owner Portal** and **Worker App** links.
4. No changes to `owners.json` or GitHub are needed.

## 3. Daily Owner Operations (`/owner/?o=<slug>`)
- **Add Customer:** Open **Customers** → **+ Add Customer** → enter name, flat/address, phone, plan (or custom price), start date, and at least 1 vehicle.
- **Change Plan Price:** Open **Plans** → **Edit** → update price. Applies to the **next** invoice only; past invoices stay unchanged.
- **Run Invoices:** Invoices run automatically on the owner's `billing_day` (default 1st at 05:30 IST). To preview or run manually: **Invoices** → **Preview** → **Run Invoices**.
- **Mark Paid:** Open **Dues** or a **Customer** page → **Mark Paid** → verify amount, mode (`UPI`/`cash`), optional UTR & screenshot → submit. Status updates immediately (`Paid` / `Partial` / `Overpaid`).
- **Correct a Payment (Reversal):** Payments are append-only (never edited or deleted). On the Customer page → **Payments** → **Reverse** → enter reason. This appends a negative reversing row and recalculates the balance.
- **Send Reminders / Welcome Links:** Open **Reminders** or **Import & Welcome → Welcome Links** → tap **Send on WhatsApp**. Customer report `"I've paid"` button appears whenever **Owner WhatsApp Number** is set in **Settings**.
- **Export CSVs:** Open **Export** → pick month → **Download CSVs** (invoices + payments).

## 4. Backup & Restore
### Option A — 1-Click JSON Backup (`/admin/`)
1. Open `/admin/` → **Download Backup**.
2. Save the downloaded `carwash-d1-backup-YYYY-MM-DD.json` file outside Git (e.g. Google Drive or local Documents).
3. This also updates `last_backup_at` across all owners so the Owner Home backup warning clears.

### Option B — Full SQL Export & Restore (CLI)
```powershell
cd worker-api
# Export full SQL backup (store outside the repo, never commit to Git)
npx wrangler d1 export carwash-db --remote --output="$HOME\Documents\carwash-backup-YYYY-MM-DD.sql"

# Check Time Travel recovery point (point-in-time recovery)
npx wrangler d1 time-travel info carwash-db

# Restore to a Time Travel bookmark if a bad write occurred
npx wrangler d1 time-travel restore carwash-db --bookmark=<BOOKMARK_ID>
```

## 5. Worker Secrets (Cloudflare)
Set once per Worker deployment inside `worker-api/`:
- `npx wrangler secret put SALT`
- `npx wrangler secret put SIGNING_SECRET`
- `npx wrangler secret put ADMIN_SECRET`

Never commit secrets, `.env`, or `.sql`/`.json` backups to GitHub.
