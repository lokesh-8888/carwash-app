# Car Wash App (`v0.0.8`)

Static HTML/CSS/vanilla JS web app hosted on Cloudflare Pages (`cw.datastrivelabs.in`), backed by a **Cloudflare Worker + D1** API (`worker-api/`) with wash/payment photos stored privately in the owner's **Google Drive**. See [worker-api/README.md](worker-api/README.md) for setup and deploy.

> v2 replaced the original Google Apps Script + Google Sheets backend. The pure business rules (billing, dues, reports, auth) live in `worker-api/core/*Core.js` and are bundled into the Worker by `worker-api/scripts/build-core.mjs`.

## Run Locally

```bash
npx serve web
```

Then open the URL printed by `serve` (for example `http://localhost:3000`).

## Running API tests

The contract suites in `scripts/api-tests-*.js` run against any deployment of the API. Locally:
```bash
node worker-api/scripts/local-server.mjs   # real Worker on node:sqlite, seeded test owner; prints the env vars to export
node scripts/api-tests.js                  # and api-tests-worker/-owner/-billing/-report/-manage/-ops/-security/-pilot
```

### Verification & Ops Scripts (`scripts/`)
- `node --test tests/unit/*.test.js tests/worker-api/*.test.js` — Offline unit tests for `worker-api/core/*Core.js` and `storage.js`, plus Worker regression and Google Drive tests.
- `node scripts/check-security-static.js` — Permission-table/Worker-router parity, `S-3` status writers, storage/SW rules, Worker outbound-network rule, vendored SHA-256, and `D-53` inline CSP list.
- `node scripts/check-config.js` — `CFG-1` scan for hard-coded VPAs, phones, prices, sample names, or slugs outside `owners.json`.
- `node scripts/scan-secrets.js` — `S-16` secret/ID scan across working tree and full git commit history.
- `node scripts/check-structure.js` — Verifies manifest structure against [`scripts/structure-manifest.json`](scripts/structure-manifest.json).
- `node --env-file=.env scripts/check-headers.js` — Verifies deployed Cloudflare Pages security/cache headers (`PAGES_URL`).
- `node scripts/export-i18n-review.js` — Verifies worker `en.json`/`te.json` key parity and writes `docs/handover/telugu-review.md`.
- `node scripts/prepare-import.js --in private/<raw>.csv --out private/<ready>.csv [--map private/<map>.json]` — Local-only CSV/TSV cleanup (`private/` only, prints counts/rows only).
- Live integration suites (`--env-file=.env`): `api-tests.js`, `api-tests-billing.js`, `api-tests-worker.js`, `api-tests-owner.js`, `api-tests-manage.js`, `api-tests-report.js`, `api-tests-ops.js`, `api-tests-security.js`, `api-tests-isolation.js`, `api-tests-pilot.js`.

## Deploy

Pushing to `main` deploys `web/` directly to Cloudflare Pages with no build command (output directory: `web`).
The API is deployed separately with Wrangler; see [worker-api/README.md](worker-api/README.md). (`docs/` still describes the v1 Apps Script setup for historical reference.)

