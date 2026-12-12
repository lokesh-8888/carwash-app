# GEMINI.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---

## Car Wash App (v2) - Non-Negotiable Rules
- **Stack:** Vanilla HTML, CSS, and JS only (no React, Vite, Tailwind, or build tools) for `web/`. Backend is a Cloudflare Worker (`worker-api/src`) + Cloudflare D1 (`worker-api/migrations`), with photos in the owner's Google Drive (`worker-api/src/drive.js`, `drive.file` scope). Google Apps Script / Sheets are retired; do not reintroduce them.
- **Business rules:** Pure logic lives in `worker-api/core/*Core.js`; run `node worker-api/scripts/build-core.mjs` after editing, never edit `worker-api/src/core.js` by hand.
- **No hardcoding (CFG-1, S-16):** Never hardcode owner names, UPI VPAs, prices, phone numbers, salts, or secrets. Read per-owner config from `owners.json` + the D1 `settings` / `plans` tables; secrets are Wrangler secrets.
- **Worker API:** Always send `POST` requests with `Content-Type: text/plain` (to avoid CORS preflight) and the owner `slug`. Every D1 query is scoped by `owner_slug`; enforce role/token checks (`S-10`) via `ROLE_PERMISSIONS` on every endpoint. Keep the request/response contract that `scripts/api-tests-*.js` checks.
- **Immutable ledger (BR-11, S-5):** `Washes` and `Payments` are append-only. Never edit or delete payment rows; fix mistakes with a negative-amount reversing row + reason.
- **UI scoping:** Apply `taste-skill` styling to `/owner` and `/r/<token>` only. Keep `/worker` ultra-lightweight and utilitarian for ?6,000 720p Android phones (Telugu default, 16-18px font, 1.6 line-height, >=48px tap targets, IndexedDB offline queue).

## Workflow
- One phase per branch.
- Small commits.
- Update `docs/phase0-report.md` after each task.
