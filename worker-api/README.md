# Car Wash App v2 — Cloudflare Workers + D1 Backend

Replaces the retired Google Apps Script + Google Sheets backend with:
- **Cloudflare Workers** (`src/index.js`): `POST` JSON API + `scheduled()` cron (02:00 IST photo cleanup past retention & 05:30 IST billing on each owner's billing day).
- **Cloudflare D1** (`migrations/0001_init.sql`): SQLite relational database with `owner_slug` multi-tenant isolation and durable `auth_locks`.
- **Photos**: compressed JPEGs (≤300 KB) stored privately in the owner's **Google Drive** under `CarWash Photos/<slug>/<YYYY-MM>/` (`src/drive.js`). Without Google secrets (local dev/tests) they fall back to the D1 `photos` table.
- **Business rules** (`core/*Core.js`): billing, dues, reports, auth rules. `scripts/build-core.mjs` bundles them into `src/core.js` (generated: never edit it by hand).

## Local Development & Tests
```powershell
node worker-api/scripts/build-core.mjs
node --test tests/worker-api/worker-api.test.js
```

Run the real Worker locally (node:sqlite stands in for D1, seeded with a test owner), then point the
contract suites at it — they must keep passing, because the web app speaks that contract:
```powershell
node worker-api/scripts/local-server.mjs        # prints the env vars to export
node scripts/api-tests-worker.js                # likewise api-tests-owner/-billing/-report/-manage/-ops/-security/-pilot
```

## Updating an existing deployment
```powershell
cd worker-api
npx wrangler d1 migrations apply carwash-db --remote   # applies 0003_parity.sql (notes, invoice_ref, logo_url, idempotency, indexes)
npx wrangler deploy
```

## Deploy to Cloudflare (one-time setup)
```powershell
cd worker-api
npx wrangler login
npx wrangler d1 create carwash-db
npx wrangler r2 bucket create carwash-photos
# Put the returned database_id into worker-api/wrangler.jsonc
npx wrangler d1 migrations apply carwash-db --remote
npx wrangler secret put SALT
npx wrangler secret put SIGNING_SECRET
npx wrangler deploy
```
Then point your owner's `apiUrl` in `web/owners.json` to your deployed Worker URL **with the owner slug**, e.g.
`https://carwash-api.<subdomain>.workers.dev/?o=<slug>`. One Worker + D1 serves many owners; every request is scoped by slug.

## Google Drive photo storage (one-time setup)

The Worker signs in to **your** Google account once and then uploads/reads/deletes photos itself.
It uses the `drive.file` permission: it can only see files it created, never the rest of your Drive.

1. Go to <https://console.cloud.google.com/>, create a project (e.g. `carwash`).
2. **APIs & Services > Library**: enable **Google Drive API**.
3. **APIs & Services > OAuth consent screen**: User type **External**; app name `Car Wash`; your email as support
   and developer contact. Add scope `.../auth/drive.file`. Then press **Publish app** (status "In production").
   Important: while it says "Testing", Google expires the sign-in after 7 days and photo uploads stop.
4. **APIs & Services > Credentials > Create credentials > OAuth client ID**: type **Desktop app**. Copy the client ID and secret.
5. On your computer: `node worker-api/scripts/google-auth.mjs <CLIENT_ID> <CLIENT_SECRET>`, sign in with the
   Google account whose Drive should hold the photos (you may see "Google hasn't verified this app": choose
   Advanced > Continue, it's your own app). It prints a refresh token.
6. From `worker-api/`:
   ```powershell
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put GOOGLE_REFRESH_TOKEN
   npx wrangler d1 migrations apply carwash-db --remote   # 0004_drive.sql (folder cache)
   npx wrangler deploy
   ```
From then on new photos go to Drive; photos already saved in D1 stay viewable and are cleaned up as usual.
If Drive is unreachable, a wash upload fails with a retryable error and the worker app keeps it in its offline queue.
