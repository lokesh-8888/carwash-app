# Car Wash App v2 — Cloudflare Workers + D1 + R2 Backend

Replaces Google Apps Script + Google Sheets + Google Drive with:
- **Cloudflare Workers** (`src/index.js`): `POST` JSON API + `scheduled()` cron (daily 02:00 IST R2 photo cleanup & 05:30 IST billing check).
- **Cloudflare D1** (`migrations/0001_init.sql`): SQLite relational database with `owner_slug` multi-tenant isolation and durable `auth_locks`.
- **Cloudflare R2** (`PHOTOS` binding): Object storage for wash photos and screenshots.
- **Shared Core Logic** (`scripts/build-core.mjs`): Bundles `apps-script/*Core.gs` directly into `src/core.js`.

## Local Development & Tests
```powershell
node worker-api/scripts/build-core.mjs
node --test tests/worker-api/worker-api.test.js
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
Then point your owner's `apiUrl` in `web/owners.json` to your deployed Worker URL (e.g. `https://carwash-api.<subdomain>.workers.dev`).
