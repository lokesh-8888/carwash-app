# Project Structure

## Tooling & Environment Files
- `.env.example` (owner: `tooling`, `v0.0.2`): Template of test environment variables for `scripts/api-tests.js` (placeholders only, no real secrets).
- `.env` (gitignored, **not** in `scripts/structure-manifest.json`): Local copy created by the developer with test values; never committed.

## Core Folders
- `apps-script/` — Google Apps Script backend (`Code.gs`, `Util.gs`, `Schema.gs`, `Sheet.gs`, `Audit.gs`, `AuthCore.gs`, `Auth.gs`, `Api.gs`, `Photos.gs`, `Setup.gs`, `Seed.gs`, `Tests.gs`, `WashCore.gs` [P3, `v0.0.4`], `Washes.gs` [P3, `v0.0.4`], `DashboardCore.gs` [P4a, `v0.0.5-a`], `Dashboard.gs` [P4a, `v0.0.5-a`], `ManageCore.gs` [P4b, `v0.0.5`], `Manage.gs` [P4b, `v0.0.5`], `Followups.gs` [P4b, `v0.0.5`], `Export.gs` [P4b, `v0.0.5`], `ReportCore.gs` [P5, `v0.0.6`], `Report.gs` [P5, `v0.0.6`], `RetentionCore.gs` [P6a, `v0.0.7-a`], `Retention.gs` [P6a, `v0.0.7-a`], `ImportCore.gs` [P6a, `v0.0.7-a`], `Import.gs` [P6a, `v0.0.7-a`], `Backup.gs` [P6a, `v0.0.7-a`], `Triggers.gs` [P6a, `v0.0.7-a`], `Archive.gs` [deferred v1.1], `IntegrityCore.gs` [P6b, `v0.0.7`], `Integrity.gs` [P6b, `v0.0.7`], `Restore.gs` [P6b, `v0.0.7`], `GoLive.gs` [P6b, `v0.0.7`]).
- `web/` — Static Cloudflare Pages frontend (`index.html`, `owners.json`, `_headers`, `shared/` including `storage.js` [P6b, `v0.0.7`], `spikes/`, `vendor/`, `worker/`, `owner/` including `views/import.js` [P6a, `v0.0.7-a`], `r/`).
- `tests/` — Node unit tests (`tests/unit/`: `authcore.test.js`, `billingcore.test.js`, `washcore.test.js`, `dashboardcore.test.js`, `managecore.test.js`, `reportcore.test.js`, `retentioncore.test.js`, `importcore.test.js`, `integritycore.test.js`, `storage.test.js`, `safewrite.test.js`) and Section 7/import fixtures (`tests/fixtures/`).
- `scripts/` — Tooling (`check-structure.js`, `structure-manifest.json`, `security-baseline.json` [P6b], `check-security-static.js` [P6b], `check-config.js` [P6b], `scan-secrets.js` [P6b], `check-headers.js` [P6b], `api-tests.js`, `api-tests-billing.js`, `api-tests-worker.js`, `api-tests-owner.js`, `api-tests-manage.js`, `api-tests-report.js`, `api-tests-ops.js`, `api-tests-security.js` [P6b], `api-tests-isolation.js` [P6b]).
- `docs/` — Requirements, decisions, `requirements-fixes.md`, `security-matrix.md`, `traceability.md`, manual steps, handover docs (`admin-runbook.md`, `new-owner-setup.md`, `day0-checklist.md`, `access-log.md`), legal drafts (`docs/legal/dpdp-notice-draft.md`), and per-phase reports (`phase6a-report.md`, `phase6b-report.md`).
- `private/` — Gitignored local folder for real customer lists and plain tokens (only `private/README.md` is tracked).

