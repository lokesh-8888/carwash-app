# Commands Log (`bughunt`)

| # | Command | Exit Code | Notes |
|---|---|---|---|
| 1 | `git checkout -b bughunt` (BypassSandbox) | 0 | Created and checked out `bughunt` branch |
| 2 | `node -v; git tag -l; git ls-files private .env` | 0 | Node `v26.14.0`; tags up to `v0.0.8`; `.env` untracked |
| 3 | `node --test tests/unit; node scripts/check-structure.js; node scripts/check-security-static.js; node scripts/check-config.js; node scripts/scan-secrets.js` | 0 | Baseline: 80/80 unit tests, 0 CSP items, 74 config files, 1815 worktree files / 48 commits clean |
| 4 | `node scripts/bughunt-sim.js --runs=200` | 0 | 200 seeds × 14 months × 300 customers (`144,303 ms`), 0 invariant violations |
| 5 | `node scripts/bughunt-fuzz.js --seed=20261212` | 0 | 2 confirmed property findings (`toPaise(1e21)`, `findWindowStartRow`) |
| 6 | `node .../scratch/mutation-probe.js` | 0 | 25 mutations: 18 KILLED, 1 SURVIVED (`M07`), 6 NOT_APPLIED; temp dir deleted |
| 7 | `node --test tests/bughunt` | 1 | 7/7 reproduction tests (`BUG-001, 002, 004, 005, 006, 007, 008`) failed for exact root causes |
| 8 | `node scripts/check-structure.js` | 0 | Verified after registering all `bughunt` files |
| 9 | `node --test tests/unit` | 0 | Verified 80/80 unit tests still green |
