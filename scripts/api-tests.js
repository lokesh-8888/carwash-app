#!/usr/bin/env node
'use strict';

/**
 * File: scripts/api-tests.js
 * Purpose: Black-box integration tests against the deployed Apps Script Web App
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Never commit real tokens or production URLs.
 */

const assert = require('node:assert/strict');

const API_URL = process.env.API_URL;
const WORKER_NAME = process.env.WORKER_NAME || 'Ramesh';
const WORKER_PIN = process.env.WORKER_PIN;
const OWNER_PIN = process.env.OWNER_PIN;
let CUSTOMER_TOKEN_1 = process.env.CUSTOMER_TOKEN_1;
const CUSTOMER_TOKEN_2 = process.env.CUSTOMER_TOKEN_2;

if (!API_URL || !WORKER_PIN || !OWNER_PIN || !CUSTOMER_TOKEN_1 || !CUSTOMER_TOKEN_2) {
    console.error('Missing required env vars: API_URL, WORKER_PIN, OWNER_PIN, CUSTOMER_TOKEN_1, CUSTOMER_TOKEN_2');
    process.exit(1);
}

const results = [];

async function postAction(action, payload = {}) {
    const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, ...payload }),
        redirect: 'follow'
    });
    const text = await res.text();
    assert.equal(text.includes('_hash'), false, `Response for ${action} leaked "_hash"`);
    return JSON.parse(text);
}

async function runTest(name, fn) {
    try {
        await fn();
        results.push({ name, status: 'PASS', detail: '' });
    } catch (err) {
        results.push({ name, status: 'FAIL', detail: err && err.message ? err.message : String(err) });
    }
}

async function main() {
    const deviceId = 'apitest-' + Date.now();

    const workerLogin = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId });
    assert.equal(workerLogin.ok, true, 'Worker login failed');
    const workerToken = workerLogin.data.token;

    const ownerLogin = await postAction('login.owner', { pin: OWNER_PIN, deviceId });
    assert.equal(ownerLogin.ok, true, 'Owner login failed');
    const ownerToken = ownerLogin.data.token;

    // 1. Worker calling owner.getSettings & owner.listCustomers -> NOT_ALLOWED
    await runTest('1. Worker blocked from owner endpoints (S-10)', async () => {
        const r1 = await postAction('owner.getSettings', { token: workerToken });
        const r2 = await postAction('owner.listCustomers', { token: workerToken });
        assert.equal(r1.ok, false);
        assert.equal(r1.error.code, 'NOT_ALLOWED');
        assert.equal(r2.ok, false);
        assert.equal(r2.error.code, 'NOT_ALLOWED');
    });

    // 2. Customer token calling owner.* and worker.* -> NOT_ALLOWED
    await runTest('2. Customer blocked from owner & worker endpoints (S-10)', async () => {
        const r1 = await postAction('owner.getSettings', { customerToken: CUSTOMER_TOKEN_1 });
        const r2 = await postAction('worker.listVehicles', { customerToken: CUSTOMER_TOKEN_1 });
        assert.equal(r1.ok, false);
        assert.equal(r1.error.code, 'NOT_ALLOWED');
        assert.equal(r2.ok, false);
        assert.equal(r2.error.code, 'NOT_ALLOWED');
    });

    // 3. No token or tampered token -> UNAUTHENTICATED
    await runTest('3. Missing or tampered token returns UNAUTHENTICATED', async () => {
        const r1 = await postAction('session.whoami', {});
        const r2 = await postAction('session.whoami', { token: workerToken + 'tamper' });
        assert.equal(r1.ok, false);
        assert.equal(r1.error.code, 'UNAUTHENTICATED');
        assert.equal(r2.ok, false);
        assert.equal(r2.error.code, 'UNAUTHENTICATED');
    });

    // 4. worker.listVehicles contains no phone, address, or full plate
    await runTest('4. worker.listVehicles hides phone, address, full plate (S-13)', async () => {
        const r = await postAction('worker.listVehicles', { token: workerToken });
        assert.equal(r.ok, true);
        const raw = JSON.stringify(r);
        assert.equal(raw.includes('9000000001'), false);
        assert.equal(raw.includes('Sunrise Apts'), false);
        assert.equal(raw.includes('TS09EA4521'), false);
    });

    // 5. customer.report with token 1 never contains customer 2's name or plates
    await runTest('5. customer.report isolates customer 1 from customer 2 (S-17)', async () => {
        const r = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1 });
        assert.equal(r.ok, true);
        const raw = JSON.stringify(r);
        assert.equal(raw.includes('Lakshmi'), false);
        assert.equal(raw.includes('TS08FB1190'), false);
    });

    // 6. getPhoto scoping: customer 1 cannot fetch customer 2's photo; worker cannot
    await runTest('6. getPhoto scoping for customer, worker, owner', async () => {
        const rCust = await postAction('getPhoto', { customerToken: CUSTOMER_TOKEN_1, fileId: 'TEST_PHOTO_CW002' });
        assert.equal(rCust.ok, false);
        assert.equal(rCust.error.code, 'NOT_ALLOWED');

        const rWorker = await postAction('getPhoto', { token: workerToken, fileId: 'TEST_PHOTO_CW001' });
        assert.equal(rWorker.ok, false);
        assert.equal(rWorker.error.code, 'NOT_ALLOWED');

        const rOwner = await postAction('getPhoto', { token: ownerToken, fileId: 'TEST_PHOTO_CW001' });
        // Fake Drive ID returns NOT_FOUND in Drive (never NOT_ALLOWED)
        assert.notEqual(rOwner.error && rOwner.error.code, 'NOT_ALLOWED');
    });

    // 7. Regenerate customer 1's token -> old fails, new works
    await runTest('7. Regenerate customer 1 token invalidates old token (S-12)', async () => {
        const regen = await postAction('owner.regenerateCustomerToken', { token: ownerToken, customerId: 'CW001' });
        assert.equal(regen.ok, true);
        const newTok = regen.data.customerToken;
        const oldRes = await postAction('customer.report', { customerToken: CUSTOMER_TOKEN_1 });
        assert.equal(oldRes.ok, false);
        assert.equal(oldRes.error.code, 'UNAUTHENTICATED');

        const newRes = await postAction('customer.report', { customerToken: newTok });
        assert.equal(newRes.ok, true);
        CUSTOMER_TOKEN_1 = newTok;
    });

    // 8. Deactivate test worker W3 -> next call rejected
    await runTest('8. Deactivated worker rejected immediately (S-14)', async () => {
        const w3Login = await postAction('login.worker', { name: 'Srinu', pin: '3333', deviceId });
        assert.equal(w3Login.ok, true);
        const deact = await postAction('owner.deactivateWorker', { token: ownerToken, workerId: 'W3' });
        assert.equal(deact.ok, true);

        const nextCall = await postAction('worker.listVehicles', { token: w3Login.data.token });
        assert.equal(nextCall.ok, false);
        assert.equal(nextCall.error.code, 'UNAUTHENTICATED');
    });

    // 9. Lockout: fresh deviceId, 5 wrong PINs -> 6th with right PIN returns LOCKED
    await runTest('9. 5 wrong PINs lock device on 6th attempt (S-15)', async () => {
        const lockDev = 'locktest-' + Date.now();
        for (let i = 0; i < 5; i++) {
            const bad = await postAction('login.worker', { name: WORKER_NAME, pin: '0000', deviceId: lockDev });
            assert.equal(bad.ok, false);
            assert.equal(bad.error.code, 'UNAUTHENTICATED');
        }
        const sixth = await postAction('login.worker', { name: WORKER_NAME, pin: WORKER_PIN, deviceId: lockDev });
        assert.equal(sixth.ok, false);
        assert.equal(sixth.error.code, 'LOCKED');
    });

    // 10. Made-up / forbidden actions -> NOT_ALLOWED
    await runTest('10. Forbidden ledger/VPA actions return NOT_ALLOWED (S-5)', async () => {
        for (const act of ['updatePayment', 'deleteWash', 'deletePayment', 'setVpa']) {
            const r = await postAction(act, { token: ownerToken });
            assert.equal(r.ok, false);
            assert.equal(r.error.code, 'NOT_ALLOWED');
        }
    });

    // 11. _hash check already asserted on every postAction response
    await runTest('11. No response contains "_hash"', async () => {
        const r = await postAction('owner.getSettings', { token: ownerToken });
        assert.equal(r.ok, true);
        assert.equal(JSON.stringify(r).includes('_hash'), false);
    });

    console.table(results);
    const failed = results.filter((r) => r.status === 'FAIL').length;
    if (failed > 0) {
        process.exit(1);
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

