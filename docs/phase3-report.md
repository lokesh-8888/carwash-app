# Phase 3 Report — Worker app (`v0.0.4`)

## Requirement Coverage

| ID | Requirement | Status | What I verified | What you must verify on real phone |
| --- | --- | --- | --- | --- |
| `W-1` | Worker login (name + 4-digit PIN, 30-day session) | Implemented | `app.js` stores `{ token, deviceId, workerName, savedAt }` in `localStorage`; `logout` keeps offline queue. | Sign in with `Ramesh / 1111`, close & reopen installed PWA. |
| `W-2` | Today's list, search by last 4 digits `< 1 s` | Implemented | `WashCore.gs` `buildTodayList` + `app.js` local search (`inputmode="numeric"`) + stale-while-revalidate cache. | Search `4521` (`TS09EA4521`) and confirm `< 1 s` local filter. |
| `W-3` | Tap vehicle -> camera -> auto compress & save (`<= 15 s`) | Implemented | `camera.js` (`<= 1024 px`, JPEG `0.6 -> 0.4`, `<= 300 KB` cap, memory cleanup) + `?debug=1` timing footer. | Capture real photo on 4G with `?debug=1`; confirm `<= 15 s` & Drive file `<= 100 KB`. |
| `W-4` | Washed tick + move to bottom + "Wash again?" | Implemented | `washcore.test.js` verifies sort order & `ALREADY_WASHED` / `confirmAgain`; `app.js` prompts before re-wash. | Tap a washed vehicle and verify "Wash again?" confirm flow. |
| `W-5`, `N-5` | Weak network IndexedDB queue + auto-retry + SW shell | Implemented | `queue.js` persists `{ washId, ..., blob }`; `sw.js` caches `/worker/` shell only (no POST/cross-origin caching). | Airplane mode: log 3 washes -> `Pending: 3` -> turn data on -> auto-clears. |
| `W-6` | "Forgot to log" (yesterday `source = late`) | Implemented | `washcore.test.js` verifies `yesterday 23:59:00+05:30` & `source: 'late'`; `#/late` view with "Late" badge. | Log a late wash and check `Washes` row (`source = late`) in Sheet. |
| `W-7` | Header `"Today: N washes"` | Implemented | `app.js` updates `my_count` after confirmed saves & refreshes; pending counted separately. | Confirm `Today: N washes` increments after upload. |
| `N-1`, `N-4`, `N-9`, `N-11` | Compression, speed, error+retry, 720p Telugu layout | Implemented | `base.css` (`17 px`, `1.6` line-height, `>=48 px` targets); `en.json`/`te.json` map all error codes + Retry button. | Screenshot all Telugu screens at 720p; native Telugu speaker review. |
| `S-13`, `S-14` | No phone/address/full plate; deactivated worker rejected | Implemented | `washcore.test.js` verifies S-13; `Auth.gs` + `api-tests-worker.js` Test 8 verify S-14. | Deactivate worker and verify next call is rejected. |

## Phone Verification Checklist (Manual)
- [ ] Add `web/icons/icon-192.png` and `web/icons/icon-512.png`.
- [ ] Open `<preview-url>/worker/?o=test1` on Android phone (HTTPS) and install to home screen.
- [ ] Sign in with `Ramesh` / `1111`; close and reopen installed PWA (session persists).
- [ ] Search `"4521"` -> `TS09EA4521` appears in `< 1 s`.
- [ ] Log wash with camera (`?debug=1`) -> `<= 15 s` on 4G, Done tick shows, moves to bottom.
- [ ] Tap washed vehicle -> "Wash again?" confirm works.
- [ ] Airplane mode -> log 3 washes -> `Pending: 3` -> turn data on -> queue clears automatically.
- [ ] Log a late wash (`Forgot to Log`) -> verify Sheet row (`source = late`, `photo_file_id`) & Drive photo `<= 100 KB`.
- [ ] Screenshot every screen in Telugu at 720p (no clipped text, `>=48 px` tap targets) and have a Telugu speaker review `te.json`.
- [ ] Deactivate test worker -> verify rejection on next call.
- [ ] Confirm in DevTools (`Application > Service Workers`) that only `/worker/` is controlled by `sw.js`.

## Edits to Earlier Phase Files
- `apps-script/AuthCore.gs`: Added `worker.listToday`, `worker.logWash`, `worker.myCount` to `ROLE_PERMISSIONS`.
- `apps-script/Api.gs`: Routed the 3 new worker actions in `dispatchAction()`.
- `apps-script/Photos.gs`: Extracted `uploadPrivateJpegPhoto()` and added `trashDriveFile_()` for duplicate/error cleanup.
- `apps-script/Seed.gs`: Dated seeded `Washes` rows to `2026-10-01` and added `resetWashTestData()`.
- `apps-script/Tests.gs`: Added `listToday_shape_s13` and `wash_late_2359_ist` checks.
- `apps-script/Code.gs`: Updated `VERSION` to `'0.0.4'`.
- `web/shared/config.js`: Persisted resolved owner slug in `localStorage` for installed PWA launches without `?o=`.
- `web/shared/api.js`: Added 30 s `AbortController` timeout returning retryable `TIMEOUT` error.
- `web/_headers`: Added `Cache-Control: no-cache` for `/worker/sw.js` and `/worker/manifest.webmanifest`.

## Performance Note (`listToday`)
`workerListToday` reads `Vehicles` and `Customers` from `CacheService` (5-min TTL) and performs a single `getDataRange().getValues()` read on `Washes`. Measure actual wall-clock latency in `apps-script` execution logs / `?debug=1` on the deployed Sheet with 300+ customers.

## Code Review Findings & Fixes (Idempotency, Queue Loss, Worker Data Exposure)
- **Finding 1 (Idempotency & Drive orphan cleanup):** Confirmed `Washes.gs` uploads the photo **outside** `LockService`, then re-checks `washId` and same-day-same-vehicle inside `withScriptLock_`; if a concurrent duplicate occurred or `setValues` fails, `trashDriveFile_()` moves the orphan Drive file to trash.
- **Finding 2 (Offline queue preservation):** Confirmed `app.js` `clearSessionOnly()` only removes `cw_worker_session` from `localStorage` and never touches IndexedDB `wash_queue`, so queued washes survive `UNAUTHENTICATED` / logout and resume flushing after re-login.
- **Finding 3 (Worker data exposure `S-13`):** Confirmed `WashCore.gs` `buildTodayList` strips `phone`, `flat_or_address`, and full `number_plate`, returning only `plate_last4` and customer first name (`customer_display_name`).

