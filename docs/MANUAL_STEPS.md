# Manual Steps Checklist

## Phase 1 (v0.0.2 — Backend Core)

Run these steps in order against your **TEST** Sheet and Apps Script project:

1. Push the updated Apps Script files from `apps-script/`:
   ```powershell
   cd apps-script
   npx @google/clasp push
   ```
2. Open the Apps Script editor (`npx @google/clasp open-script`), set Script Properties (`ENV = test`, and `SHEET_ID = <your-test-sheet-id>` if standalone), then run **`setup()`**. Approve OAuth permissions and confirm the Sheet has **9 tabs** (including `Audit`).
3. Run **`seedTestData()`** in the Apps Script editor. Copy the 6 plain customer tokens from the Execution Log into `private/` (gitignored) — **never** into the repo.
4. Run **`runAllTests()`** in the Apps Script editor and confirm all tests log `PASS`.
5. Update the **existing** Web App deployment so the `/exec` URL stays the same:
   - **Deploy > Manage deployments > Edit (pencil icon) > Version: New version > Deploy**.
6. In PowerShell (from the repo root), set the test environment variables and run `scripts/api-tests.js`:
   ```powershell
   cd ..
   $env:API_URL = "<your-exec-url>"
   $env:WORKER_PIN = "1111"
   $env:OWNER_PIN = "123456"
   $env:CUSTOMER_TOKEN_1 = "<CW001-token-from-log>"
   $env:CUSTOMER_TOKEN_2 = "<CW002-token-from-log>"
   node scripts/api-tests.js
   ```
7. Run the local unit tests:
   ```powershell
   node --test tests/unit
   ```
8. Check the `Audit` tab in the test Sheet to confirm rows exist for logins, token regeneration, and worker deactivation.
9. Confirm a direct Drive photo URL (`https://drive.google.com/file/d/<fileId>/view`) is still **denied** in an incognito window (`S-11`).
10. Commit, merge `phase-1` into `main`, and tag `v0.0.2`:
    ```powershell
    git checkout main
    git merge --no-ff phase-1 -m "Merge phase-1 (v0.0.2)"
    git tag -a v0.0.2 -m "Phase 1: backend core"
    git push origin main --tags
    ```
