#!/usr/bin/env node
'use strict';

/**
 * File: scripts/perf-bench.js
 * Purpose: Read-only live HTTP latency benchmark against deployed Apps Script Web App
 * Owning phase: Performance engineering (Stage 1)
 * Rule: Node 18+ built-in fetch, zero dependencies, read-only (never writes Sheet/Drive data), no PII in output.
 */

const API_URL = process.env.API_URL;
const OWNER_PIN = process.env.OWNER_PIN;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const CUSTOMER_TOKEN_1 = process.env.CUSTOMER_TOKEN_1;

if (!API_URL || !OWNER_PIN || !WORKER_PIN || !CUSTOMER_TOKEN_1) {
  console.error('Missing required env vars: API_URL, OWNER_PIN, WORKER_PIN, CUSTOMER_TOKEN_1');
  process.exit(1);
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

async function callApi(action, payload = {}) {
  const t0 = performance.now();
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...payload }),
    redirect: 'follow'
  });
  const text = await res.text();
  const elapsedMs = performance.now() - t0;
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`${action}: non-JSON HTTP ${res.status}`);
  }
  return {
    ok: Boolean(json && json.ok),
    json,
    elapsedMs,
    sizeKb: Number((Buffer.byteLength(text, 'utf8') / 1024).toFixed(2))
  };
}

async function measureEndpoint(label, action, payload, runs = 10) {
  const times = [];
  let sizeKb = 0;
  let okCount = 0;
  for (let i = 0; i < runs; i++) {
    const r = await callApi(action, payload);
    if (r.ok) okCount++;
    times.push(r.elapsedMs);
    sizeKb = r.sizeKb;
  }
  times.sort((a, b) => a - b);

  // 5 parallel calls
  const pResults = await Promise.all(
    Array.from({ length: 5 }, () => callApi(action, payload))
  );
  const pTimes = pResults.map((x) => x.elapsedMs).sort((a, b) => a - b);

  return {
    endpoint: label,
    ok: `${okCount}/${runs}`,
    min_ms: Math.round(times[0]),
    median_ms: percentile(times, 50),
    p95_ms: percentile(times, 95),
    max_ms: Math.round(times[times.length - 1]),
    size_kb: sizeKb,
    par5_median_ms: percentile(pTimes, 50)
  };
}

async function main() {
  const devId = 'perf-bench-' + Date.now();
  const wLogin = await callApi('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId: devId });
  if (!wLogin.ok || !wLogin.json.data || !wLogin.json.data.token) {
    throw new Error('Worker login failed: ' + JSON.stringify(wLogin.json && wLogin.json.error));
  }
  const workerToken = wLogin.json.data.token;

  const oLogin = await callApi('login.owner', { pin: OWNER_PIN, deviceId: devId });
  if (!oLogin.ok || !oLogin.json.data || !oLogin.json.data.token) {
    throw new Error('Owner login failed: ' + JSON.stringify(oLogin.json && oLogin.json.error));
  }
  const ownerToken = oLogin.json.data.token;

  const rows = [
    await measureEndpoint('ping', 'ping', {}),
    await measureEndpoint('login.worker', 'login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId: devId }),
    await measureEndpoint('worker.listToday', 'worker.listToday', { token: workerToken }),
    await measureEndpoint('login.owner', 'login.owner', { pin: OWNER_PIN, deviceId: devId }),
    await measureEndpoint('owner.getHome', 'owner.getHome', { token: ownerToken }),
    await measureEndpoint('owner.listDues', 'owner.listDues', { token: ownerToken, filter: 'all' }),
    await measureEndpoint('owner.getCustomer (CW001)', 'owner.getCustomer', { token: ownerToken, customerId: 'CW001' }),
    await measureEndpoint('owner.listInvoices', 'owner.listInvoices', { token: ownerToken }),
    await measureEndpoint('owner.listCustomerDirectory', 'owner.listCustomerDirectory', { token: ownerToken }),
    await measureEndpoint('customer.report', 'customer.report', { customerToken: CUSTOMER_TOKEN_1 })
  ];

  console.table(rows);
  console.log('\nBASELINE_JSON=' + JSON.stringify({ measuredAt: new Date().toISOString(), rows }));
}

main().catch((err) => {
  console.error(err && err.message ? err.message : String(err));
  process.exit(1);
});
