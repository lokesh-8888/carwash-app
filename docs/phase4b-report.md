# Phase 4b Report — Owner Management Screens (`v0.0.5`)

## Scope Delivered
- **Pure Core & Unit Tests:** `apps-script/ManageCore.gs`, `tests/unit/managecore.test.js` (11 tests covering phone/plate normalisation, vehicle/customer/plan/worker/settings/VPA validation, `D-22` derived report tokens, `D-27`/`D-28` reminder builder with uneditable `S-2` sentence, `D-4` follow-up derivation, `D-25` worker wash counts, `D-29` BOM + CRLF + formula-injection CSV builder).
- **Schema & Migration:** `Schema.gs` (10th tab `Followups`, `Customers.token_version`, `Workers.pin_changed_at`, `Settings.default_country_code`, `UPDATE_WHITELIST_TABS`), `Setup.gs` (idempotent migration & defaults), `Sheet.gs` (`updateRow` whitelist enforcing single-row `setValues` inside `LockService`, never mutating key column, returning old/new diff with `*_hash` masked as `'changed'`).
- **Auth & Security:** `AuthCore.gs` (27 `owner.*` permissions), `Auth.gs` (`D-24` `pin_changed_at` worker session invalidation, `D-22` derived report tokens + `ownerGetReportLink` + `ownerRegenerateCustomerToken`).
- **Backend Endpoints:** `Manage.gs`, `Followups.gs`, `Export.gs`, `Api.gs`, `Code.gs` (`VERSION = '0.0.5'`), `Tests.gs` (tests 17–19).
- **Owner Web UI (`/owner`):**
  - `web/shared/format.js`: `normalisePhoneClient`, `buildWhatsappUrl`, `buildReportUrl`.
  - `web/owner/index.html` & `web/owner/app.js`: full navigation (sidebar + mobile 5-tab bar + `#more` menu) with zero service worker and zero page caching (`D-3`).
  - `web/owner/views/home.js`: Today's Follow-ups widget (overdue-first + Done button).
  - `web/owner/views/customer.js`: Edit Customer, Stop/Reactivate, Add/Edit/Deactivate/Reactivate Vehicle (with `D-7` whole-month billing warning), Notes & Follow-ups form/history, Report Link card (Copy, Share WhatsApp, Regenerate, `needs_regenerate` notice).
  - `web/owner/views/customers.js`, `plans.js`, `reminders.js`, `followups.js`, `workers.js`, `settings.js`, `export.js`.
- **Integration Tests:** `scripts/api-tests-manage.js` (12 tests).

## Code Review Findings & Fixes
1. **Authorization (`S-10`):** Every new `owner.*` action is registered in `AuthCore.gs` `ROLE_PERMISSIONS.owner` and rejected with `NOT_ALLOWED` for `worker` / `customer` tokens (verified in `api-tests-manage.js` test 1).
2. **Data-Change Auditing (`N-7`):** All mutations go through `Sheet.gs` `updateRow` (whitelisted to `Customers`, `Vehicles`, `Plans`, `Workers`, `Settings`) or append-only `appendRows`, followed by `logAudit` with field-level diffs (`pin_hash`/`token_hash` logged only as `'changed'`).
3. **PIN/Token Handling (`S-1`, `D-22`, `D-24`):** Worker PIN reset updates `pin_changed_at`, invalidating older worker JWTs on the next request. `owner.changeVpa` requires owner PIN, updates `owner_vpa`, logs old/new VPA in `Audit`, and returns the `S-1` WhatsApp alert link. Report tokens are derived via HMAC-SHA256 without storing plaintext tokens.
4. **XSS & CSV Injection (`D-29`):** All API strings rendered in `/owner/views/*.js` pass through `OwnerApp.esc()`. CSV export prepends UTF-8 BOM, uses `CRLF`, and prefixes `=`, `+`, `-`, `@`, `\t`, `\r` cells with `'`.

## Verification Checklist
### Automated (run locally)
- `node --test tests/unit`
- `node --check` on all new/modified `.js` files
- `node scripts/check-structure.js`

### Manual / Device Verification (owner to run)
- [ ] `clasp push` + `setup()` + `runAllTests()` (19/19 PASS) on TEST Sheet
- [ ] `node --env-file=.env scripts/api-tests-manage.js` (12/12 PASS)
- [ ] Real phone WhatsApp click-to-chat reminder opens prefilled message with `S-2` sentence and marks `Reminded`
- [ ] Worker PIN reset ends existing session on real phone (`D-24`)
- [ ] `owner.changeVpa` sends `S-1` WhatsApp alert to owner's WhatsApp number
- [ ] Exported CSVs open in Excel with Telugu names intact and no formula execution
