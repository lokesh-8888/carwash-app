# Project Structure

## Tooling & Environment Files
- `.env.example` (owner: `tooling`, `v0.0.2`): Template of test environment variables for `scripts/api-tests.js` (placeholders only, no real secrets).
- `.env` (gitignored, **not** in `scripts/structure-manifest.json`): Local copy created by the developer with test values; never committed.

## Core Folders
- `apps-script/` — Google Apps Script backend (`Code.gs`, `Util.gs`, `Schema.gs`, `Sheet.gs`, `Audit.gs`, `AuthCore.gs`, `Auth.gs`, `Api.gs`, `Photos.gs`, `Setup.gs`, `Seed.gs`, `Tests.gs`, `WashCore.gs` [P3, `v0.0.4`], `Washes.gs` [P3, `v0.0.4`], `DashboardCore.gs` [P4a, `v0.0.5-a`], `Dashboard.gs` [P4a, `v0.0.5-a`], `ManageCore.gs` [P4b, `v0.0.5`], `Manage.gs` [P4b, `v0.0.5`], `Followups.gs` [P4b, `v0.0.5`], `Export.gs` [P4b, `v0.0.5`], `ReportCore.gs` [P5, `v0.0.6`], `Report.gs` [P5, `v0.0.6`], `RetentionCore.gs` [P6a, `v0.0.7-a`], `Retention.gs` [P6a, `v0.0.7-a`], `ImportCore.gs` [P6a, `v0.0.7-a`], `Import.gs` [P6a, `v0.0.7-a`], `Backup.gs` [P6a, `v0.0.7-a`], `Triggers.gs` [P6a, `v0.0.7-a`], `Archive.gs` [deferred v1.1]).
- `web/` — Static Cloudflare Pages frontend (`index.html`, `owners.json`, `_headers`, `shared/`, `spikes/`, `vendor/`, `worker/`, `owner/` including `views/import.js` [P6a, `v0.0.7-a`], `r/`).
- `tests/` — Node unit tests (`tests/unit/`, including `washcore.test.js` [P3, `v0.0.4`], `dashboardcore.test.js` [P4a, `v0.0.5-a`], `managecore.test.js` [P4b, `v0.0.5`], `reportcore.test.js` [P5, `v0.0.6`], `retentioncore.test.js` [P6a, `v0.0.7-a`], and `importcore.test.js` [P6a, `v0.0.7-a`]) and Section 7 fixtures (`tests/fixtures/import-sample.csv`, `tests/fixtures/import-bad.csv`).
- `scripts/` — Tooling (`check-structure.js`, `structure-manifest.json`, `api-tests.js`, `api-tests-billing.js` [P2, `v0.0.3`], `api-tests-worker.js` [P3, `v0.0.4`], `api-tests-owner.js` [P4a, `v0.0.5-a`], `api-tests-manage.js` [P4b, `v0.0.5`], `api-tests-report.js` [P5, `v0.0.6`], `api-tests-ops.js` [P6a, `v0.0.7-a`]).
- `docs/` — Requirements, decisions, manual steps, handover runbook (`docs/handover/admin-runbook.md` [P6a, `v0.0.7-a`]), legal drafts (`docs/legal/dpdp-notice-draft.md`), and per-phase reports (`docs/phase6a-report.md`, etc.).
- `private/` — Gitignored local folder for real customer lists and plain tokens (only `private/README.md` is tracked).

