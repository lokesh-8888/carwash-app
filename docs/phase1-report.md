# Phase 1 Report — Backend core (`v0.0.2`)

## Requirement Coverage

| ID | Requirement | Status | What I verified | What you must verify by hand |
| --- | --- | --- | --- | --- |
| `S-5` | Append-only `Washes` and `Payments` | Implemented | `Sheet.gs` blocks updates to `APPEND_ONLY_TABS`; `Api.gs` has no update/delete endpoints for `Washes`/`Payments`. | `node scripts/api-tests.js` Test 10 (`updatePayment`, `deleteWash`, `deletePayment`, `setVpa` -> `NOT_ALLOWED`). |
| `S-10` | Role checks in Apps Script on every endpoint | Implemented | `AuthCore.test.js` verifies `ROLE_PERMISSIONS` matrix (`worker`, `owner`, `customer`, unknown actions). | `node scripts/api-tests.js` Tests 1 & 2 against deployed `/exec`. |
| `S-12` | Customer 12-char token + immediate regeneration | Implemented | `AuthCore.test.js` verifies 12-char alphanumeric generation; `ownerRegenerateCustomerToken` updates hash and clears `Customers` cache. | `node scripts/api-tests.js` Test 7 (old token fails, new works). |
| `S-13` | Minimum data per screen (no phone/address/full plate for workers) | Implemented | `Api.gs` `worker.listVehicles` returns only `{ vehicle_id, type, plate_last4, customer_display_name }`. | `node scripts/api-tests.js` Test 4. |
| `S-14` | One-tap worker deactivation | Implemented | `ownerDeactivateWorker` sets `active = 'N'` and clears `Workers` cache immediately. | `node scripts/api-tests.js` Test 8. |
| `S-15` | Brute-force lockout (5 device / 20 account failures -> 15 min) | Implemented | `AuthCore.test.js` verifies 5-attempt device lockout & 20-attempt account lockout for 15 min. | `node scripts/api-tests.js` Test 9. |
| `N-7` | Audit trail on writes/logins | Implemented | `Audit.gs` appends `Audit` rows on login success/fail, PIN change, token regen, and worker deactivation. | Inspect `Audit` tab in test Sheet after running `api-tests.js`. |
| `N-8` | Hashed tokens/PINs; no `*_hash` leaked | Implemented | `AuthCore.test.js` verifies salted SHA-256; `Api.gs` strips all `*_hash` fields. | `node scripts/api-tests.js` Test 11. |
| `N-10` | Batched Sheet reads/writes + 5-min cache + `LockService` | Implemented | `Sheet.gs` uses one `getDataRange().getValues()` per call, 300 s `CacheService`, and 10 s `LockService` (`BUSY`). | Run `runAllTests()` in Apps Script editor. |
| `CFG-1`, `CFG-2` | No hardcoding; idempotent `setup()` | Implemented | `Setup.gs` creates 9 tabs, `/CarWash/Photos` & `/CarWash/Backups`, `SALT`, `SIGNING_SECRET`, placeholder `Settings` & `Plans`. | Run `setup()` twice in Apps Script editor (`runAllTests()`). |
| `S-11` (part) | Private Drive photos + `getPhoto` role/customer scoping | Implemented | `Photos.gs` keeps `PRIVATE` sharing, checks `Washes.photo_file_id` ownership for `customer`, blocks `worker`, supports `thumbnail` mode per `phase0-report.md`. | `node scripts/api-tests.js` Test 6 + incognito Drive URL check. |
| `S-17` (part) | Customer data isolation | Implemented | `customer.report` scopes strictly to `actor.customer` and their active vehicles. | `node scripts/api-tests.js` Test 5. |

## Edits to Phase 0 Files (`Code.gs`, `Util.gs`)
- `apps-script/Code.gs`: Updated `VERSION` to `APP_VERSION` (`0.0.2`), delegated `doPost` to `dispatchAction(payload)` in `Api.gs`, and standardized `{ ok, data }` / `{ ok, error }` JSON responses via `Util.gs`.
- `apps-script/Util.gs`: Populated with `APP_VERSION`, `okResponse`, `errorResponse`, `nowIstString`, `nowIsoString`, `generateId`, and Script Property helpers.

## Security Code Review Findings & Fixes
- **Finding 1 (Timing side-channel on hash comparison):** `Auth.gs` originally used `===` to compare `pin_hash` and `report_token_hash`. **Fix:** Switched all PIN and customer token hash comparisons in `Auth.gs` to `constantTimeEqual_` from `AuthCore.gs`.
- **Finding 2 (Photo ID enumeration):** Confirmed `Photos.gs` `handleGetPhoto` checks `Washes.photo_file_id` before accessing Drive and returns `NOT_FOUND` for unknown IDs and `NOT_ALLOWED` for cross-customer access.
- **Finding 3 (Secret exposure):** Confirmed `Api.gs` strips all `*_hash` fields from `Settings`, `Customers`, and `Workers` responses, and `Seed.gs` refuses to run unless `ENV === "test"`.

## Live API Test Run (`scripts/api-tests.js`)
- **Result:** **11 / 11 PASS** against the deployed Apps Script `/exec` URL (`2026-12-04`):
  - `1. Worker blocked from owner endpoints (S-10)` — PASS
  - `2. Customer blocked from owner & worker endpoints (S-10)` — PASS
  - `3. Missing or tampered token returns UNAUTHENTICATED` — PASS
  - `4. worker.listVehicles hides phone, address, full plate (S-13)` — PASS
  - `5. customer.report isolates customer 1 from customer 2 (S-17)` — PASS
  - `6. getPhoto scoping for customer, worker, owner` — PASS
  - `7. Regenerate customer 1 token invalidates old token (S-12)` — PASS
  - `8. Deactivated worker rejected immediately (S-14)` — PASS
  - `9. 5 wrong PINs lock device on 6th attempt (S-15)` — PASS
  - `10. Forbidden ledger/VPA actions return NOT_ALLOWED (S-5)` — PASS
  - `11. No response contains "_hash"` — PASS

