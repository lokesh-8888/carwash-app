# Phase 0 Report

> **Note (`D-63`, `v0.0.8`):** The Phase 0 `web/spikes/` pages listed below were removed in Phase 7 (`v0.0.8`) and remain available in git history.

## Spike Summary

| Spike | What was built | What you verified yourself | What I must test by hand | Result | Risks found |
| --- | --- | --- | --- | --- | --- |
| **Repo & Config (Task 1–2)** | `README.md`, `web/index.html`, placeholder routes (`/worker`, `/owner`, `/r`), `web/owners.json`, `web/_headers`, `apps-script/Code.gs`, `apps-script/appsscript.json` (`Asia/Kolkata`), `apps-script/.claspignore`, `.gitignore`, `docs/open-questions.md`, `docs/MANUAL_STEPS.md`. | Verified all files exist, `owners.json` is valid JSON with placeholder URL, `appsscript.json` is valid JSON with `Asia/Kolkata`, and no secrets (VPA, PINs, salts, tokens) are committed. | Deploy `web/` to Cloudflare Pages and `apps-script/` via `clasp` (see `docs/MANUAL_STEPS.md`). | | `appsscript.json` uses `"access": "ANYONE_ANONYMOUS"` (the manifest value for "Anyone" in the deploy UI) so unauthenticated `fetch()` is not redirected to Google login. |
| **Spike 1: Apps Script POST (`api-test.html`)** | `doGet` + `doPost` (`ping`, `echo`) in `Code.gs`; `web/spikes/api-test.html` reading `owners.json`, sending `POST` with `Content-Type: text/plain` + `redirect: 'follow'`, showing RTT in ms and plain-language error + Retry button (`N-9`). | Verified HTML/JS syntax and local static serving (`http://127.0.0.1` HTTP 200); verified `owners.json` placeholder guard and error/retry DOM wiring. | Test Ping & Echo from `localhost` and from `https://cw.datastrivelabs.in/spikes/api-test.html`; record typical latency in ms. | `localhost` PASS: Ping `1840 ms` (IST `2026-12-04 15:12:59 IST`), Echo `1487 ms`. Pages domain pending. | Apps Script cold starts can add 1–3 s latency on the first request after idle; `302` redirect must be followed (`redirect: 'follow'`). |
| **Spike 2: Private Photo Upload & Retrieval (`photo-test.html`)** | `uploadPhoto` (creates `/CarWash/Photos/YYYY-MM`, enforces `<= 300 KB`, sets `PRIVATE` sharing, returns `fileId` only) and `getPhoto` (`TEST_TOKEN` placeholder + optional `thumbnail` mode) in `Code.gs`; `web/spikes/photo-test.html` with `capture="environment"`, canvas resize (`<= 1024 px`, JPEG `0.6`), size check (`<= 100 KB`), timings, and Retry button. | Verified HTML/JS syntax, local serving (HTTP 200), and `Code.gs` size-cap / private-sharing / TODO marker logic by inspection. | (a) Camera capture & end-to-end timing on real Android phone on 4G (`<= 15 s`, `<= 100 KB`); (b) Open `https://drive.google.com/file/d/<fileId>/view` in incognito and confirm access is **DENIED** (`S-11`); (c) Compare full base64 vs thumbnail fetch speed. | `localhost` PASS (test image 4.4 KB -> 2.1 KB): compress `8 ms`, upload `10022 ms`, fetch `1911 ms`, total `11.94 s` (`<= 15 s`). Phone/4G, incognito `S-11`, and thumbnail comparison pending. | Fetching 30 full base64 photos (`~3 MB` JSON) in one list can be slow on 4G and hit Apps Script payload/time limits. See **Photo List Design Note** below. |
| **Spike 3: UPI QR (`qr-test.html`)** | `web/spikes/qr-test.html` building `upi://pay?pa=...&pn=...&am=...&tn=...&cu=INR` with `encodeURIComponent`, 2-decimal amount support (`BR-8`), raw URI display, and mobile "Open in UPI app" link using local `web/vendor/qrcode.js`. | Verified HTML/JS syntax, local serving (HTTP 200), and that no UPI ID is stored in the repo. | Copy `qrcode-generator` into `web/vendor/qrcode.js` (Step 1 in `MANUAL_STEPS.md`), then test QR scan & ₹1.14 payment on GPay, PhonePe, and Paytm. | | `web/vendor/qrcode.js` could not be downloaded inside the offline sandbox; must be copied via `npm` before testing Spike 3. |

---

## Spike 2: Photo List Design Note (30 Photos in `O-3`)
If `getPhoto` returns full ~100 KB base64 strings for 30 photos at once, that is ~3 MB of JSON (~4 MB base64) and 30 Drive reads, which will feel slow on 4G and risk Apps Script execution/response limits.

**Proposed Phase 1 design:**
1. **Lazy loading on demand:** The customer wash list loads metadata (`wash_id`, `washed_at`, `photo_file_id`) first without any image data.
2. **Small thumbnails for list/grid:** Either generate a tiny thumbnail on upload (`~200 px`, `~10–15 KB`) or fetch via `file.getThumbnail()` on demand as rows scroll into view, and only fetch the full `<= 100 KB` image when the user taps a specific day/photo.

---

## Decision Needed: Requirements Conflict Note (Task 7)
- **Conflict:** Section 3 / `S-16` states Apps Script URLs are kept in Script Properties (not in the GitHub repo), whereas `CFG-3` states `web/owners.json` in the repo holds each owner's Apps Script URL.
- **Why:** The browser runs static HTML/JS on Cloudflare Pages and needs the owner's `/exec` URL before it can make any API call, so the URL itself cannot be secret.
- **Proposed resolution:** Keep each owner's `/exec` URL in `web/owners.json` (public, harmless because every endpoint in `Code.gs` enforces token/PIN checks in `S-10`), and keep all real secrets (salts, PIN hashes, VPA change controls) in Apps Script **Script Properties** and the Sheet `Settings` tab.
- **Owner/Admin confirmation:** `[ ] Confirmed` / `[ ] Needs change`
