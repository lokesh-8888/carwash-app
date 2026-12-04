# Decision Log

| ID | Date | Decision | Reason | Status |
| --- | --- | --- | --- | --- |
| D-1 | 2026-12-04 | Add a 9th `Audit` tab in the Google Sheet. | Required to satisfy `N-7` (every write records who/when) and `S-1` (log every VPA change). | DECIDED |
| D-2 | 2026-12-04 | Apps Script Web App `/exec` URL lives in `web/owners.json`; secrets stay in Script Properties. | Static frontend needs the `/exec` URL before making any call (`CFG-3`); endpoint is harmless because every call enforces token/PIN checks (`S-10`). | DECIDED |
| D-3 | 2026-12-04 | `/owner/` has no service worker (`sw.js`) and uses `Cache-Control: no-store`. | Owner pages may be opened on shared phones; cached owner data would leak across sessions (Section 3). | DECIDED |
| D-4 | 2026-12-04 | Where follow-ups (`O-11`: note + next follow-up date) and `"Reminded <date>"` (`O-10`) are stored. Section 4 has no tab or columns for them. Options: add columns to `Customers`, or add a `Followups` tab. Decide before Phase 4. | Needed for `O-10` and `O-11` without breaking `Schema.gs` in Phase 4. | OPEN |
| D-5 | 2026-12-04 | Add `"late"` to `Washes.source` values (`app`, `manual`, `late`). | Aligns `Schema.gs` with `W-6` ("Forgot to log" yesterday). | DECIDED |
| D-6 | 2026-12-04 | `N-11` in requirements says tap targets `<=48 px`; intended rule is at least `48 px` (`>=48 px`). | Standard mobile accessibility minimum tap target size for 720p Android phones. | OPEN |

