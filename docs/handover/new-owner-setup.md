# New-Owner Setup Checklist (<= 30 Minutes)

**Applies to:** Car Wash App `v0.0.7` (Phase 6b)  
**Target time:** 30 minutes total  
**Owner account requirement:** Every live business MUST run from a **brand-new Google Apps Script project owned by that business owner's Google account**, deployed with `Execute as: Me` (`D-48`, `D-56`). Never share a single deployment or Sheet across different owners (`CFG-1`, `S-16`).

> **Verification caveats (read before starting):**
> - **Owner-copy timing & permissions (`NOT VERIFIED`):** The `< 30 min` timing target and whether a read-only viewer can use **Make a copy** on an Apps Script project (and whether Drive opens a standalone script file directly) have **NOT VERIFIED** live in this workspace.
> - **Alternative method (`clasp` multi-account) (`NOT VERIFIED`):** `@google/clasp` could not be inspected offline in the build sandbox, so exact multi-account flags (`--user` / `.clasprc.json` profiles) are **NOT VERIFIED**. Before relying on `clasp`, run `npx @google/clasp --help` on your machine to confirm exact auth/profile flags.

---

## Step Tracker (Fill During Onboarding)

| Step | Task | Target | Time Taken | Done |
|---:|---|---:|:---:|:---:|
| 1 | Copy template Apps Script project under owner's Google account | 3 min | ___ min | [ ] |
| 2 | Set initial Script Properties (`INITIAL_SLUG`, `INITIAL_BUSINESS_NAME`, `INITIAL_OWNER_PIN`, `ADMIN_EMAIL`) | 3 min | ___ min | [ ] |
| 3 | Run `setup()` and `setupOwnerPin()` in the Apps Script editor | 3 min | ___ min | [ ] |
| 4 | Deploy Web App (`Execute as: Me`, `Who has access: Anyone`) | 3 min | ___ min | [ ] |
| 5 | Verify Drive sharing (`Sheet` + backup folder private to owner + `ADMIN_EMAIL` only) | 2 min | ___ min | [ ] |
| 6 | Add owner entry to `web/owners.json` and deploy Cloudflare Pages | 3 min | ___ min | [ ] |
| 7 | Open `/owner/?o=<slug>`, sign in, configure business/UPI/WhatsApp settings | 4 min | ___ min | [ ] |
| 8 | Run Phase 6a CSV import (customers + vehicles), verify plans & `first_billing_month` | 5 min | ___ min | [ ] |
| 9 | Create worker profiles, record PINs securely, hand over `/worker/?o=<slug>` | 2 min | ___ min | [ ] |
| 10 | Run `auditSharing()`, `runIntegrityCheck()`, and `goLiveCheck()` (`ALL PASS`) | 2 min | ___ min | [ ] |
| **Total** | | **30 min** | **___ min** | |

---

## Step-by-Step Procedure

### Step 1 — Copy the Template Apps Script Project (Target: 3 min | Time taken: ___ min)

**Primary method (Google Apps Script editor UI):**
1. Sign in to Google with the **new owner's Google account** (the account that will own the business Sheet, Drive photos/backups, and Apps Script deployment).
2. Open the golden template Apps Script project shared by Data Strive Labs.
3. Click **Overview** (or **File** menu in legacy UI) -> **Make a copy** (`NOT VERIFIED` whether Viewer access suffices to copy; if disabled, temporarily grant Editor or push via `clasp` — record what worked in `docs/decisions.md` `D-56`).
4. Rename the copied project cleanly, e.g., `Car Wash - <Owner Slug>`.
5. Verify there is **no** existing bound spreadsheet attached or pointing to another owner's Sheet. (`setup()` creates a brand-new standalone Sheet in Step 3.)

**Alternative method (`clasp` CLI — `NOT VERIFIED` offline):**
- Check `npx @google/clasp --help` locally before using; authenticate under the owner's profile, `clasp create --type standalone --title "Car Wash - <slug>"`, and `clasp push`. Never commit `.clasprc.json` or `.clasp.json` with live customer script IDs.

---

### Step 2 — Set Initial Script Properties (Target: 3 min | Time taken: ___ min)

In the new Apps Script project: **Project Settings** -> **Script Properties** -> **Edit script properties**, add:

| Property | Required | Value |
|---|---|---|
| `INITIAL_SLUG` | Yes | Lowercase URL slug (matches `web/owners.json`, e.g. `ravi-wash`) |
| `INITIAL_BUSINESS_NAME` | Yes | Business display name (e.g. `Ravi Car Wash`) |
| `INITIAL_OWNER_PIN` | Recommended | Strong 6-digit owner PIN (must **not** be weak/sequential/repeated such as `123456`, `000000`, `111111`) |
| `ADMIN_EMAIL` | Recommended | Data Strive Labs support Google email (if admin audit/maintenance access is agreed) |
| `ENV` | Optional | Leave unset or set to `prod` (`setup()` defaults `ENV` to `'prod'`; **never** set `test` on a real owner) |

Do **not** set `SHEET_ID` yet; `setup()` generates the standalone Spreadsheet automatically, creates `/CarWash/Photos` and `/CarWash/Backups` in the owner's Drive root, and stores `SHEET_ID`, `SALT`, and `SIGNING_SECRET` in Script Properties.

---

### Step 3 — Run `setup()` and `setupOwnerPin()` (Target: 3 min | Time taken: ___ min)

1. Open `Setup.gs` in the Apps Script editor.
2. Select `setup` in the function dropdown and click **Run**.
3. Complete Google's one-time OAuth consent screen for the minimal scopes (`spreadsheets`, `drive`, `script.scriptapp`).
4. Check the Execution Log:
   - Confirm `setup()` prints the new `spreadsheetId`, folder IDs, and `elapsedSeconds`.
   - Record `elapsedSeconds` in your onboarding log (must comfortably finish under Apps Script's execution limit).
5. Select `setupOwnerPin` and click **Run** (this hashes `INITIAL_OWNER_PIN` using a fresh per-owner salt and refuses weak PINs, `D-48`).
6. Open **Project Settings** -> **Script Properties** and **delete `INITIAL_OWNER_PIN`** once `setupOwnerPin()` succeeds so no plaintext PIN stays in Script Properties.

---

### Step 4 — Deploy as Web App (`Execute as: Me`) (Target: 3 min | Time taken: ___ min)

1. Click **Deploy** -> **New deployment**.
2. Type: **Web app**.
3. Description: `v0.0.7 initial`.
4. **Execute as:** `Me (<owner Google account>)`.
5. **Who has access:** `Anyone` (security is enforced by per-endpoint HMAC tokens + PIN/token hashes in code, `S-10`).
6. Click **Deploy** and copy the resulting `https://script.google.com/macros/s/.../exec` Web App URL.
7. Run the 5-minute trigger installers from the editor if not already installed by `setup()` (verify time-driven triggers for daily photo cleanup and weekly backup exist under **Triggers**).

---

### Step 5 — Check Drive & Sheet Sharing (Target: 2 min | Time taken: ___ min)

1. Open the Spreadsheet URL logged by `setup()` and both Drive folders (`CarWashPhotos` and `CarWashBackups`).
2. Click **Share** on each:
   - Restricted access (NEVER "Anyone with the link").
   - Only the **owner's Google account** (Owner) and optionally **`ADMIN_EMAIL`** (Editor, if consented by the owner).
   - Zero public/domain-wide links.

---

### Step 6 — Register Owner in `web/owners.json` & Deploy Frontend (Target: 3 min | Time taken: ___ min)

1. Edit [`web/owners.json`](../../web/owners.json) (never hardcode business details in HTML/JS, `CFG-1`):
   ```json
   {
     "slug": "<slug>",
     "apiUrl": "https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec"
   }
   ```
   (Add the object inside the top-level `"owners"` array; confirm no `test` / `ZZTEST` placeholder remains active for live slugs and no secrets/tokens/salts are placed in `web/owners.json`.)
2. Run `node scripts/check-config.js` and `node scripts/scan-secrets.js` locally, commit, push, and deploy Cloudflare Pages.

---

### Step 7 — Owner Sign-In & Business Settings (Target: 4 min | Time taken: ___ min)

1. On the owner's phone/browser, open `https://<pages-domain>/owner/?o=<slug>`.
2. Sign in with the strong 6-digit PIN from Step 3.
3. Verify/set:
   - Business name & support WhatsApp number
   - UPI VPA (`Settings` -> UPI ID; initial `ownerChangeVpa` from empty records `oldMasked: "(not set)"`, `D-48`)
   - Plan pricing (`Plans` tab / `/owner/#plans`) matching the owner's agreed prices (`CFG-1`)
   - Default language preference

---

### Step 8 — Import Existing Customers, Vehicles & Billing Month (Target: 5 min | Time taken: ___ min)

1. Prepare the owner's migration CSV using the Phase 6a import schema (check there are no leading formula characters `=`, `+`, `-`, `@` meant as formulas; Sheet columns are plain-text `'@'` protected per `D-49`).
2. Open `/owner/#import` (or run Phase 6a CSV import flow): upload CSV -> preview/dry-run -> confirm import.
3. Verify imported customers have their expected `first_billing_month` (`YYYY-MM`) and plan assignments, and check a couple of customer welcome links (`/r/?t=<token>&o=<slug>`) render cleanly with correct branding and UPI QR.

---

### Step 9 — Add Workers & Hand Over Worker PWA (Target: 2 min | Time taken: ___ min)

1. Open `/owner/#workers`, add each worker with a unique strong 4-digit PIN (weak PINs like `1234`, `0000`, `1111` are refused by `isWeakPin`, `D-48`).
2. Share `https://<pages-domain>/worker/?o=<slug>` with workers and have them test-sign-in and install/bookmark the PWA (`?o=<slug>` stays namespaced in `cw:<slug>:*`, `D-47`).

---

### Step 10 — Run Final Go-Live Gate Checks (Target: 2 min | Time taken: ___ min)

In the owner's Apps Script editor (`GoLive.gs` / `Integrity.gs`):

1. Run `auditSharing()` — confirm zero `"Anyone with the link"` or public domain shares on the Sheet or Drive folders.
2. Run `runIntegrityCheck()` — confirm `ok: true` with zero orphan/mismatch counts.
3. Run `goLiveCheck()` — confirm **`ready: true`** (`ENV === 'prod'`, `OWNER_PIN_HASH` set, `TOKEN_HMAC_SECRET` set, valid `SETTINGS`, active plans >= 1, `auditSharing` clean, `runIntegrityCheck` clean, triggers present).
4. Record completion in [`access-log.md`](./access-log.md) and [`day0-checklist.md`](./day0-checklist.md).
