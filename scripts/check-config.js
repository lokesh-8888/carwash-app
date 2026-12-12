#!/usr/bin/env node
'use strict';

/**
 * File: scripts/check-config.js
 * Purpose: Detect hard-coded UPI IDs, phones, sample prices/names, or slugs outside owners.json & defaults (CFG-1)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Zero dependencies; exits non-zero on any hit not allowlisted in security-baseline.json.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'security-baseline.json'), 'utf8'));
const excludedFiles = new Set((baseline.allowlists && baseline.allowlists.configCheckExcludedFiles) || []);
const justifiedSubstrings = (baseline.allowlists && baseline.allowlists.configCheckJustifiedSubstrings) || {};

function walk(dirRel, exts) {
  const full = path.join(ROOT, dirRel);
  if (!fs.existsSync(full)) return [];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      out.push(...walk(rel, exts));
    } else if (exts.some((e) => rel.endsWith(e))) {
      out.push(rel);
    }
  }
  return out.sort();
}

const files = [
  ...walk('worker-api/core', ['.js']),
  ...walk('worker-api/src', ['.js']).filter((f) => f !== 'worker-api/src/core.js'),
  ...walk('web', ['.js', '.html', '.json'])
];

const VPA_RE = /[a-z0-9._-]+@(ybl|okaxis|oksbi|okhdfcbank|okicici|paytm|upi|ibl|axl|apl|example)\b/i;
const PHONE_RE = /\b[6-9]\d{9}\b/;
const PRICE_RE = /(price|plan)[^;\n]{0,40}\b(400|500|350)\b|\b(400|500|350)\b[^;\n]{0,40}(price|plan)/i;
const NAME_RE = /\b(Ravi Kumar|Lakshmi Devi|Suresh Reddy|Priya Sharma|Kiran Rao|Anitha Naidu|Sunrise|Test Wash Two|Second-)\b/i;
const SLUG_RE = /['"`](test1|test2)['"`]/;

const hits = [];

for (const rel of files) {
  if (rel === 'web/vendor/qrcode.js' || rel === 'web/owners.json') continue;
  if (excludedFiles.has(rel)) continue;
  const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/);

  lines.forEach((line, idx) => {
    const ln = idx + 1;
    // Allow placeholder help examples in owner HTML/JS placeholder attributes or comments
    const isComment = /^\s*(\/\/|\*|<!--)/.test(line);
    const isPlaceholderAttr = /placeholder\s*=/.test(line);
    const allowSub = justifiedSubstrings[rel];
    if (allowSub && line.includes(allowSub)) return;

    if (VPA_RE.test(line) && !isPlaceholderAttr) {
      hits.push(`${rel}:${ln} [hardcoded-vpa] ${line.trim()}`);
    }
    if (PHONE_RE.test(line) && !isPlaceholderAttr) {
      hits.push(`${rel}:${ln} [hardcoded-phone] ${line.trim()}`);
    }
    if (PRICE_RE.test(line) && !isComment) {
      hits.push(`${rel}:${ln} [hardcoded-price] ${line.trim()}`);
    }
    if (NAME_RE.test(line) && !isComment) {
      hits.push(`${rel}:${ln} [hardcoded-sample-name] ${line.trim()}`);
    }
    if (SLUG_RE.test(line) && !isComment) {
      hits.push(`${rel}:${ln} [hardcoded-slug] ${line.trim()}`);
    }
  });
}

if (hits.length > 0) {
  console.error('Config check FAILED (CFG-1 hits found):');
  for (const h of hits) console.error(' - ' + h);
  process.exit(1);
}

console.log(`Config check (CFG-1): PASS (${files.length} files scanned, 0 violations)`);
