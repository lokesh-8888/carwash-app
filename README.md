# Car Wash App (Phase 0)

Static HTML/CSS/vanilla JS web app backed by Google Apps Script, Google Sheets, and Google Drive, hosted on Cloudflare Pages (`cw.datastrivelabs.in`).

Phase 0 contains the repo foundation and three technical risk spikes:
1. **Spike 1 (`web/spikes/api-test.html`)**: Apps Script `POST` (`Content-Type: text/plain`) and redirect handling.
2. **Spike 2 (`web/spikes/photo-test.html`)**: Client-side canvas compression (<=1024px, JPEG 0.6) + private Drive upload & retrieval.
3. **Spike 3 (`web/spikes/qr-test.html`)**: Client-side UPI QR generation with two-decimal amounts (`BR-8`).

## Run Locally

```bash
npx serve web
```

Then open the URL printed by `serve` (for example `http://localhost:3000`).

## Running API tests

1. Copy `.env.example` to `.env` and fill in your test `API_URL` and the `CW001`/`CW002` tokens from `seedTestData()`.
2. Run (requires Node 20.6+):
   ```powershell
   node --env-file=.env scripts/api-tests.js
   ```
3. On older Node versions, set the variables manually in PowerShell before running `node scripts/api-tests.js`:
   ```powershell
   $env:API_URL = "<your-exec-url>"
   $env:WORKER_PIN = "1111"
   $env:OWNER_PIN = "123456"
   $env:CUSTOMER_TOKEN_1 = "<CW001-token>"
   $env:CUSTOMER_TOKEN_2 = "<CW002-token>"
   node scripts/api-tests.js
   ```

## Deploy

Pushing to `main` deploys `web/` directly to Cloudflare Pages with no build command (output directory: `web`).
For Apps Script deployment and manual setup steps, see [docs/MANUAL_STEPS.md](docs/MANUAL_STEPS.md).

