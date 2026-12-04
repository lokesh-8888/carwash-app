# Changelog

## v0.0.2 — Phase 1: Backend core
- Implemented `Schema.gs` (9 tabs including `Audit`, and `Washes.source` values `app`, `manual`, `late` per D-1/D-5).
- Implemented `Sheet.gs` (batched `getValues`/`setValues`, 5-minute `CacheService` for lookup tabs, `LockService` 10 s wait with retryable `BUSY`, append-only guard on `Washes`/`Payments`/`Audit`).
- Implemented `Audit.gs` and `Util.gs` (standard `{ ok, data }` / `{ ok, error }` envelope).
- Implemented `AuthCore.gs` (pure SHA-256, HMAC-SHA256 stateless tokens, 12-char customer tokens, device & account lockouts, single role-permission matrix) + `tests/unit/authcore.test.js`.
- Implemented `Auth.gs`, `Api.gs`, `Setup.gs`, `Seed.gs`, `Tests.gs`, `Photos.gs` (role/ownership auth), and minimal updates to `Code.gs`.
- Implemented `web/shared/config.js`, `web/shared/api.js`, and `scripts/api-tests.js`.

## v0.0.1 — Phase 0: Foundations and spikes
- Completed Phase 0 repo foundations and Apps Script, Drive photo, and UPI QR spikes.

## v0.0.0 — Scaffold
- Initialized project folder structure, stub files, fixtures, and structure checker.

