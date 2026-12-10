#!/usr/bin/env node
'use strict';

/**
 * File: scripts/check-headers.js
 * Purpose: Verify deployed Cloudflare Pages security & cache headers against D-53 & D-36
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Zero dependencies; requires PAGES_URL env var.
 */

const assert = require('node:assert/strict');

const PAGES_URL = String(process.env.PAGES_URL || '').trim().replace(/\/+$/, '');
if (!PAGES_URL || PAGES_URL.includes('PASTE_')) {
  console.error(
    'Missing or placeholder env var: PAGES_URL\n' +
    'Fix: set PAGES_URL in .env (e.g. https://<preview>.carwash-app-4o1.pages.dev) and run:\n' +
    '  node --env-file=.env scripts/check-headers.js'
  );
  process.exit(1);
}

const TARGETS = [
  '/',
  '/worker/',
  '/worker/sw.js',
  '/worker/manifest.webmanifest',
  '/owner/',
  '/r/',
  '/owners.json',
  '/vendor/qrcode.js'
];

const results = [];

async function checkTarget(route) {
  const url = PAGES_URL + route;
  const res = await fetch(url, { method: 'GET', redirect: 'manual' });
  const h = res.headers;

  assert.ok([200, 304].includes(res.status), `${route}: expected HTTP 200, got ${res.status}`);

  // Common D-53 headers on all paths
  const hsts = h.get('strict-transport-security') || '';
  assert.match(hsts, /max-age=15552000/, `${route}: HSTS missing max-age=15552000 (${hsts})`);
  assert.equal(/includeSubDomains/i.test(hsts), false, `${route}: HSTS must not include includeSubDomains`);
  assert.equal(/preload/i.test(hsts), false, `${route}: HSTS must not include preload`);
  assert.equal(h.get('x-content-type-options'), 'nosniff', `${route}: missing nosniff`);
  assert.equal(h.get('referrer-policy'), 'no-referrer', `${route}: referrer-policy must be no-referrer`);
  assert.equal(h.get('x-frame-options'), 'DENY', `${route}: X-Frame-Options must be DENY`);
  assert.equal(h.get('server-timing'), null, `${route}: unexpected Server-Timing header`);

  const cc = (h.get('cache-control') || '').toLowerCase();
  const pp = (h.get('permissions-policy') || '').toLowerCase();
  const csp = h.get('content-security-policy') || '';
  const cspRo = h.get('content-security-policy-report-only') || '';

  if (route === '/worker/' || route === '/worker/sw.js' || route === '/worker/manifest.webmanifest') {
    assert.ok(pp.includes('camera=(self)'), `${route}: Permissions-Policy must allow camera=(self)`);
    assert.ok(pp.includes('payment=()'), `${route}: Permissions-Policy must block payment=()`);
    assert.equal(cspRo, '', `${route}: Report-Only CSP must be removed (D-57)`);
    assert.ok(csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && csp.includes("style-src 'self'"), `${route}: missing enforced CSP (D-57)`);
  }
  if (route === '/worker/sw.js' || route === '/worker/manifest.webmanifest' || route === '/owners.json') {
    assert.ok(cc.includes('no-cache'), `${route}: Cache-Control must include no-cache (${cc})`);
  }
  if (route === '/owner/') {
    assert.ok(cc.includes('no-store'), `/owner/: Cache-Control must include no-store (${cc})`);
    assert.ok(pp.includes('camera=()'), `/owner/: Permissions-Policy must disable camera`);
    assert.equal(cspRo, '', `/owner/: Report-Only CSP must be removed (D-57)`);
    assert.ok(csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && csp.includes("style-src 'self'"), `/owner/: missing enforced CSP (D-57)`);
  }
  if (route === '/r/') {
    assert.ok(cc.includes('no-store'), `/r/: Cache-Control must include no-store (${cc})`);
    assert.equal(h.get('x-robots-tag'), 'noindex, nofollow', `/r/: missing X-Robots-Tag`);
    assert.ok(pp.includes('camera=()'), `/r/: Permissions-Policy must disable camera`);
    assert.equal(cspRo, '', `/r/: unexpected Report-Only CSP`);
    assert.ok(csp.includes("default-src 'none'") && csp.includes('script-src'), `/r/: missing enforced CSP`);
  }

  return `HTTP ${res.status}`;
}

(async () => {
  let failures = 0;
  for (const route of TARGETS) {
    try {
      const detail = await checkTarget(route);
      results.push({ route, status: 'PASS', detail });
    } catch (err) {
      failures += 1;
      results.push({ route, status: 'FAIL', detail: err && err.message ? err.message : String(err) });
    }
  }
  console.table(results);
  console.log('Note: Verify plain http://<domain> -> https:// redirect manually after turning on Cloudflare Always Use HTTPS.');
  if (failures > 0) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
