# Car Wash App v2 — Cloudflare Workers + D1 Backend

Replaces Google Apps Script + Google Sheets + Google Drive with:
- **Cloudflare Workers** (`src/index.js`): `POST` JSON API + `scheduled()` cron (02:00 IST photo cleanup past retention & 05:30 IST billing on each owner's billing day).
- **Cloudflare D1** (`migrations/0001_init.sql`): SQLite relational database with `owner_slug` multi-tenant isolation and durable `auth_locks`.
- **Photos**: compressed JPEGs (≤300 KB) stored in the D1 `photos` table (`0002_photos.sql`), so no R2/billing setup is needed.
- **Shared Core Logic** (`scripts/build-core.mjs`): Bundles `apps-script/*Core.gs` directly into `src/core.js`.

## Local Development & Tests
```powershell
node worker-api/scripts/build-core.mjs
node --test tests/worker-api/worker-api.test.js
```

Run the real Worker locally (node:sqlite stands in for D1, seeded like `apps-script/Seed.gs`), then point the
Apps Script contract suites at it — they must keep passing, because the web app speaks that contract:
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
