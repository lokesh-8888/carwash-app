#!/usr/bin/env node
'use strict';

/**
 * File: scripts/scan-secrets.js
 * Purpose: Scan working tree AND full git commit history for leaked secrets, VPAs, PINs, tokens, Sheet/Script IDs (S-16)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Never print .env contents or REAL_* env values; print only file, commit, and line number.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'security-baseline.json'), 'utf8'));
const allowedVpas = new Set(((baseline.allowlists && baseline.allowlists.testVpaAllowed) || []).map((v) => v.toLowerCase()));
const allowedPinFiles = new Set((baseline.allowlists && baseline.allowlists.testPinFilesAllowed) || []);

const LITERAL_HINTS = ['REAL_VPA', 'REAL_SHEET_ID', 'REAL_TOKEN_HINT']
  .map((k) => String(process.env[k] || '').trim())
  .filter(Boolean);

const hits = [];

function isBinaryOrSkipped(rel) {
  return /\.(png|jpg|jpeg|webp|ico|woff2?)$/i.test(rel) || rel === 'web/vendor/qrcode.js' || rel.startsWith('.agents/');
}

function isPlaceholderId(str) {
  return /^(PASTE_|TEST_|FAKE_|VOLTEST-|PHOTOTEST-|placeholder)/i.test(str);
}

function checkLine(rel, commitLabel, ln, line) {
  // Block committed .env files or real secrets
  if (/^\.env$/.test(rel)) {
    hits.push(`${commitLabel} ${rel}:${ln} [committed-env-file]`);
    return;
  }

  // PEM private key blocks
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) {
    hits.push(`${commitLabel} ${rel}:${ln} [pem-private-key]`);
  }

  // AKfycb Apps Script deployment IDs outside web/owners.json and docs/reports
  if (/AKfycb[A-Za-z0-9_-]{20,}/.test(line) && rel !== 'web/owners.json' && !rel.startsWith('docs/')) {
    hits.push(`${commitLabel} ${rel}:${ln} [apps-script-id]`);
  }

  // Hardcoded secret/salt/token string literals >= 24 chars assigned directly (excluding placeholders & test helpers)
  if (!rel.startsWith('tests/') && !rel.startsWith('scripts/') && !rel.startsWith('docs/') && rel !== '.env.example') {
    const assignMatch = line.match(/(?:salt|signing_?secret|owner_?pin_?hash|report_?token)\s*[:=]\s*['"]([A-Za-z0-9+/=_-]{24,})['"]/i);
    if (assignMatch && !isPlaceholderId(assignMatch[1])) {
      hits.push(`${commitLabel} ${rel}:${ln} [hardcoded-secret-literal]`);
    }
  }

  // UPI IDs outside docs/tests/Seed/placeholders
  const vpaMatches = line.match(/[a-z0-9._-]+@(ybl|okaxis|oksbi|okhdfcbank|okicici|paytm|upi|ibl|axl|apl|example)\b/gi);
  if (vpaMatches && !rel.startsWith('docs/') && !rel.startsWith('tests/') && !rel.startsWith('scripts/') && !/placeholder=/i.test(line)) {
    for (const v of vpaMatches) {
      if (!allowedVpas.has(v.toLowerCase())) {
        hits.push(`${commitLabel} ${rel}:${ln} [unallowlisted-vpa]`);
      }
    }
  }

  // Literal 44-char Google Sheet/Drive IDs outside .env.example / docs / tests
  if (!rel.startsWith('docs/') && !rel.startsWith('tests/') && rel !== '.env.example' && rel !== 'scripts/scan-secrets.js') {
    const idMatch = line.match(/(?:SHEET_ID|SPREADSHEET_ID|drive\.google\.com\/(?:file\/d|spreadsheets\/d)\/)([A-Za-z0-9_-]{35,50})/);
    if (idMatch && !isPlaceholderId(idMatch[1])) {
      hits.push(`${commitLabel} ${rel}:${ln} [google-id-literal]`);
    }
  }

  // Allowed test PIN leakage check in runtime code outside test/seed allowlists
  if (rel.startsWith('apps-script/') && !allowedPinFiles.has(rel)) {
    if (/['"](1111|2222|3333|4444|123456|654321)['"]/.test(line)) {
      hits.push(`${commitLabel} ${rel}:${ln} [test-pin-outside-allowlist]`);
    }
  }

  // Optional secret hints (NEVER print value)
  for (let i = 0; i < LITERAL_HINTS.length; i++) {
    if (line.includes(LITERAL_HINTS[i])) {
      hits.push(`${commitLabel} ${rel}:${ln} [real-secret-hint-${i + 1}]`);
    }
  }
}

// 1. Check working tree tracked/untracked files (excluding .env & .gitignored local files)
const trackedAndUntracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: ROOT,
  encoding: 'utf8'
}).split(/\r?\n/).filter(Boolean);

// Explicitly ensure .env is NOT tracked in git
const envTracked = execFileSync('git', ['ls-files', '.env'], { cwd: ROOT, encoding: 'utf8' }).trim();
if (envTracked) {
  hits.push(`WORKTREE .env:1 [env-file-tracked-in-git]`);
}

for (const rel of trackedAndUntracked) {
  if (isBinaryOrSkipped(rel)) continue;
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
  const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => checkLine(rel, 'WORKTREE', idx + 1, line));
}

// 2. Scan full git commit history across all refs via git rev-list --all
const commits = execFileSync('git', ['rev-list', '--all'], { cwd: ROOT, encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(Boolean);

const grepPatterns = [
  '-----BEGIN [A-Z ]*PRIVATE KEY-----',
  'AKfycb[A-Za-z0-9_-]{20,}',
  '[a-z0-9._-]+@(ybl|okaxis|oksbi|okhdfcbank|okicici|paytm|upi|ibl|axl|apl)',
  'docs\\.google\\.com/spreadsheets/d/[A-Za-z0-9_-]{25,}',
  '(SALT|SIGNING_SECRET|OWNER_PIN|SHEET_ID)\\s*=\\s*[\'"][^\'"]{6,}[\'"]',
  ...LITERAL_HINTS
];

for (const c of commits) {
  // Check if .env was ever committed
  const envInCommit = execFileSync('git', ['ls-tree', '-r', '--name-only', c, '--', '.env'], { cwd: ROOT, encoding: 'utf8' }).trim();
  if (envInCommit) {
    hits.push(`${c.slice(0, 7)} .env:1 [env-committed-in-history]`);
  }

  for (const pat of grepPatterns) {
    const isFixed = LITERAL_HINTS.includes(pat);
    const args = ['grep', '-n', isFixed ? '-F' : '-E', '-e', pat, c];
    try {
      const out = execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
      for (const matchLine of out.split(/\r?\n/).filter(Boolean)) {
        const firstColon = matchLine.indexOf(':');
        const secondColon = matchLine.indexOf(':', firstColon + 1);
        const thirdColon = matchLine.indexOf(':', secondColon + 1);
        if (thirdColon === -1) continue;
        const fileRel = matchLine.slice(firstColon + 1, secondColon);
        const lineNum = matchLine.slice(secondColon + 1, thirdColon);
        const content = matchLine.slice(thirdColon + 1);
        if (!isBinaryOrSkipped(fileRel)) {
          checkLine(fileRel, c.slice(0, 7), lineNum, content);
        }
      }
    } catch (err) {
      // git grep exits 1 when 0 matches; ignore exit status 1
      if (err.status !== 1) throw err;
    }
  }
}

if (hits.length > 0) {
  console.error('Secret scan FAILED:');
  for (const h of Array.from(new Set(hits))) console.error(' - ' + h);
  process.exit(1);
}

console.log(`Secret scan (S-16): PASS (${trackedAndUntracked.length} worktree files, ${commits.length} commits scanned)`);
