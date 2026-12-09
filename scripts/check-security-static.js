#!/usr/bin/env node
'use strict';

/**
 * File: scripts/check-security-static.js
 * Purpose: Static security & baseline audit (D-52, D-53, S-3, S-5, S-10)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Zero dependencies; exits non-zero on any unallowlisted security violation.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'security-baseline.json'), 'utf8'));
const allow = baseline.allowlists || {};
const failures = [];

function walk(dirRel, exts) {
  const full = path.join(ROOT, dirRel);
  if (!fs.existsSync(full)) return [];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      out.push(...walk(rel, exts));
    } else if (!exts || exts.some((e) => rel.endsWith(e))) {
      out.push(rel);
    }
  }
  return out.sort();
}

function stripJsComments(code) {
  return String(code || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// 1. Parse ROLE_PERMISSIONS from AuthCore.gs and switch cases from Api.gs
(function checkPermissionsAndRouter() {
  const authCore = readRel('apps-script/AuthCore.gs');
  const apiGs = readRel('apps-script/Api.gs');

  const permBlockMatch = authCore.match(/var\s+ROLE_PERMISSIONS\s*=\s*\{([\s\S]*?)\};/);
  if (!permBlockMatch) {
    failures.push('Could not parse ROLE_PERMISSIONS in apps-script/AuthCore.gs');
    return;
  }
  const permActions = [];
  for (const m of permBlockMatch[1].matchAll(/'([^']+)'\s*:\s*\[/g)) {
    permActions.push(m[1]);
  }

  const routedActions = [];
  for (const m of apiGs.matchAll(/case\s+'([^']+)'\s*:/g)) {
    routedActions.push(m[1]);
  }

  const permSet = new Set(permActions);
  const routeSet = new Set(routedActions);

  for (const r of routedActions) {
    if (!permSet.has(r)) failures.push(`Routed action '${r}' missing from ROLE_PERMISSIONS`);
  }
  for (const p of permActions) {
    if (!routeSet.has(p)) failures.push(`Permission '${p}' has no switch case in Api.gs`);
    if (/(delete|remove|edit|set)(Payment|Wash|Followup|Audit|Status|Vpa)|update(Payment|Wash|Followup)/i.test(p)) {
      failures.push(`Forbidden mutation action name in permission table: ${p}`);
    }
    if (/(update|set)/i.test(p) && !(allow.actionNamesWithUpdateOrSet || []).includes(p)) {
      failures.push(`Unallowlisted update/set action name: ${p}`);
    }
  }

  for (const edFn of allow.editorOnlyFunctions || []) {
    if (permSet.has(edFn) || routeSet.has(edFn)) {
      failures.push(`Editor-only function '${edFn}' must NOT be in ROLE_PERMISSIONS or Api.gs router`);
    }
  }
})();

// 2. S-3: Only baseline statusWriters may write invoice status or 'Paid'
(function checkStatusWriters() {
  const gsFiles = walk('apps-script', ['.gs']);
  const allowedWriters = allow.statusWriters || {};
  for (const rel of gsFiles) {
    if (Object.prototype.hasOwnProperty.call(allowedWriters, rel)) continue;
    const stripped = stripJsComments(readRel(rel));
    if (/['"]Paid['"]/.test(stripped) || /\bstatus\s*:\s*['"](Paid|Partial|Unpaid|Overpaid)['"]/.test(stripped)) {
      failures.push(`Unallowlisted file references invoice status/'Paid': ${rel}`);
    }
  }
})();

// 3. No eval / new Function / document.write, and no http:// in web/
(function checkUnsafeConstructsAndHttp() {
  const webFiles = walk('web', ['.js', '.html']);
  const gsFiles = walk('apps-script', ['.gs']);
  for (const rel of [...webFiles, ...gsFiles]) {
    if (rel === 'web/vendor/qrcode.js') continue;
    const raw = readRel(rel);
    const stripped = rel.endsWith('.js') || rel.endsWith('.gs') ? stripJsComments(raw) : raw;
    if (/\beval\s*\(|new\s+Function\s*\(|document\.write\s*\(/.test(stripped)) {
      failures.push(`Unsafe dynamic code/DOM call in ${rel}`);
    }
    if (rel.startsWith('web/') && /http:\/\//i.test(stripped)) {
      failures.push(`Plain http:// URL found in ${rel}`);
    }
  }
})();

// 4. caches. and serviceWorker only in allowed worker files
(function checkServiceWorkerAndCaches() {
  const webFiles = walk('web', ['.js', '.html']);
  const allowedSw = allow.serviceWorkerAndCachesAllowed || {};
  for (const rel of webFiles) {
    if (Object.prototype.hasOwnProperty.call(allowedSw, rel)) continue;
    const stripped = stripJsComments(readRel(rel));
    if (/\bcaches\.|\bserviceWorker\b/.test(stripped)) {
      failures.push(`Unallowlisted caches.*/serviceWorker reference in ${rel}`);
    }
  }
})();

// 5. Direct localStorage / sessionStorage only in web/shared/storage.js; indexedDB.open only in web/worker/queue.js
(function checkStorageIsolation() {
  const webFiles = walk('web', ['.js', '.html']);
  const allowedStorage = allow.directStorageAllowed || {};
  for (const rel of webFiles) {
    if (rel === 'web/vendor/qrcode.js') continue;
    const stripped = rel.endsWith('.js') ? stripJsComments(readRel(rel)) : readRel(rel);
    if (!Object.prototype.hasOwnProperty.call(allowedStorage, rel)) {
      if (/\b(?:localStorage|sessionStorage)\b/.test(stripped)) {
        failures.push(`Direct localStorage/sessionStorage access outside storage.js in ${rel}`);
      }
    }
    if (rel !== 'web/worker/queue.js' && /\bindexedDB\s*\.\s*open\b/.test(stripped)) {
      failures.push(`Direct indexedDB.open outside web/worker/queue.js in ${rel}`);
    }
  }
})();

// 6. innerHTML allowlist with justifications
(function checkInnerHtml() {
  const webFiles = walk('web', ['.js', '.html']);
  const allowedHtml = allow.innerHTMLAllowed || {};
  for (const rel of webFiles) {
    if (rel === 'web/vendor/qrcode.js') continue;
    const stripped = rel.endsWith('.js') ? stripJsComments(readRel(rel)) : readRel(rel);
    if (/\.innerHTML\s*=/.test(stripped) && !Object.prototype.hasOwnProperty.call(allowedHtml, rel)) {
      failures.push(`Unallowlisted .innerHTML assignment in ${rel}`);
    }
  }
})();

// 7. appsscript.json oauthScopes exact match + forbidden Apps Script services
(function checkScopesAndServices() {
  const manifest = JSON.parse(readRel('apps-script/appsscript.json'));
  const actualScopes = Array.isArray(manifest.oauthScopes) ? manifest.oauthScopes.slice().sort() : [];
  const expectedScopes = (baseline.oauthScopes || []).slice().sort();
  if (JSON.stringify(actualScopes) !== JSON.stringify(expectedScopes)) {
    failures.push(`appsscript.json oauthScopes mismatch.\nExpected: ${JSON.stringify(expectedScopes)}\nActual:   ${JSON.stringify(actualScopes)}`);
  }

  const allowedNet = new Set(allow.appsScriptNetworkServicesAllowed || []);
  for (const rel of walk('apps-script', ['.gs'])) {
    if (allowedNet.has(rel)) continue;
    const stripped = stripJsComments(readRel(rel));
    if (/\b(UrlFetchApp|HtmlService|MailApp|GmailApp)\b/.test(stripped)) {
      failures.push(`Forbidden Apps Script service used in ${rel}`);
    }
  }
})();

// 8. Vendored file SHA-256 verification
(function checkVendorHashes() {
  for (const [rel, expectedSha] of Object.entries(baseline.vendoredHashes || {})) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    if (actualSha !== expectedSha) {
      failures.push(`Vendored file hash mismatch for ${rel}: expected ${expectedSha}, got ${actualSha}`);
    }
  }
})();

// 9. Enforce zero inline <script>, <style>, style="", on*= handlers, javascript:, setAttribute("style"), cssText in web/ (D-57)
const inlineViolations = [];
(function checkEnforcedCspStatic() {
  const targetFiles = walk('web', ['.html', '.js']);
  for (const rel of targetFiles) {
    if (rel === 'web/vendor/qrcode.js') continue;
    const lines = readRel(rel).split(/\r?\n/);
    lines.forEach((line, idx) => {
      const ln = idx + 1;
      if (/<script(?![^>]*\bsrc=)/i.test(line)) {
        inlineViolations.push({ file: rel, line: ln, kind: 'inline-script', snippet: line.trim().slice(0, 100) });
      }
      if (/<style\b/i.test(line)) {
        inlineViolations.push({ file: rel, line: ln, kind: 'inline-style-tag', snippet: line.trim().slice(0, 100) });
      }
      if (/\bstyle\s*=\s*["']/i.test(line)) {
        inlineViolations.push({ file: rel, line: ln, kind: 'style-attr', snippet: line.trim().slice(0, 100) });
      }
      if (/\son[a-z]{2,}\s*=/i.test(line)) {
        inlineViolations.push({ file: rel, line: ln, kind: 'inline-handler-attr', snippet: line.trim().slice(0, 100) });
      }
      if (/javascript:/i.test(line)) {
        inlineViolations.push({ file: rel, line: ln, kind: 'javascript-url', snippet: line.trim().slice(0, 100) });
      }
      if (/setAttribute\s*\(\s*['"]style['"]|\bcssText\b/i.test(line)) {
        inlineViolations.push({ file: rel, line: ln, kind: 'style-text-api', snippet: line.trim().slice(0, 100) });
      }
    });
  }
  for (const v of inlineViolations) {
    failures.push(`CSP violation in ${v.file}:${v.line} [${v.kind}] ${v.snippet}`);
  }
})();

// 10. Public site hygiene: web/spikes/ removed and no file under web/ mentions "spike" (D-63)
(function checkNoSpikes() {
  if (fs.existsSync(path.join(ROOT, 'web', 'spikes'))) {
    failures.push('web/spikes/ directory must be deleted (D-63)');
  }
  for (const rel of walk('web', ['.html', '.js', '.css', '.json', '.txt', '.webmanifest'])) {
    if (rel === 'web/vendor/qrcode.js') continue;
    if (/\bspike/i.test(readRel(rel))) {
      failures.push(`Reference to "spike" found in ${rel} (D-63)`);
    }
  }
})();

console.log(`Static Security Check — D-57 CSP inline/handler scan: ${inlineViolations.length} items`);
if (process.argv.includes('--list-csp')) {
  for (const v of inlineViolations) {
    console.log(`  ${v.file}:${v.line} [${v.kind}] ${v.snippet}`);
  }
}

if (failures.length > 0) {
  console.error('\nStatic security check FAILED:');
  for (const f of failures) console.error(' - ' + f);
  process.exit(1);
}

console.log('Static security baseline check: PASS (all 10 rules verified)');
