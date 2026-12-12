/**
 * File: tests/unit/authcore.test.js
 * Purpose: Unit tests for worker-api/core/AuthCore.js (run with node --test)
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Pure unit tests only; no network or Apps Script services.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadAuthCore() {
    const filePath = path.resolve(__dirname, '../../worker-api/core/AuthCore.js');
    const code = fs.readFileSync(filePath, 'utf8');
    const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Uint8Array, Buffer };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'AuthCore.js' });
    return sandbox;
}

const AuthCore = loadAuthCore();

test('hashSecret is deterministic and depends on salt, purpose/id, and secret', () => {
    const h1 = AuthCore.hashSecret('saltA', 'worker:W1', '1111');
    const h2 = AuthCore.hashSecret('saltA', 'worker:W1', '1111');
    const hDiffSalt = AuthCore.hashSecret('saltB', 'worker:W1', '1111');
    const hDiffId = AuthCore.hashSecret('saltA', 'worker:W2', '1111');
    const hDiffSecret = AuthCore.hashSecret('saltA', 'worker:W1', '2222');

    assert.equal(typeof h1, 'string');
    assert.equal(h1.length, 64);
    assert.equal(h1, h2);
    assert.notEqual(h1, hDiffSalt);
    assert.notEqual(h1, hDiffId);
    assert.notEqual(h1, hDiffSecret);
});

test('makeToken and verifyToken round-trip valid payload and reject tampered or expired tokens', () => {
    const secret = 'test-signing-secret-123';
    const now = 1700000000000;
    const payload = { role: 'worker', id: 'W1', deviceId: 'dev-1', exp: now + 60000 };

    const token = AuthCore.makeToken(payload, secret);
    assert.equal(token.split('.').length, 2);

    const valid = AuthCore.verifyToken(token, secret, now + 1000);
    assert.equal(valid.ok, true);
    assert.equal(valid.payload.role, 'worker');
    assert.equal(valid.payload.id, 'W1');
    assert.equal(valid.payload.deviceId, 'dev-1');

    // Wrong secret
    const wrongSecret = AuthCore.verifyToken(token, 'other-secret', now + 1000);
    assert.equal(wrongSecret.ok, false);

    // Tampered payload
    const parts = token.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ role: 'owner', id: 'OWNER', deviceId: 'dev-1', exp: now + 60000 })).toString('base64url');
    const tampered = AuthCore.verifyToken(tamperedPayload + '.' + parts[1], secret, now + 1000);
    assert.equal(tampered.ok, false);

    // Expired
    const expired = AuthCore.verifyToken(token, secret, now + 60001);
    assert.equal(expired.ok, false);

    // Malformed
    assert.equal(AuthCore.verifyToken('', secret, now).ok, false);
    assert.equal(AuthCore.verifyToken('abc', secret, now).ok, false);
});

test('newCustomerToken generates 12-char alphanumeric tokens from provided random bytes', () => {
    let counter = 0;
    const fakeBytes = (n) => {
        const arr = [];
        for (let i = 0; i < n; i++) {
            arr.push((counter++ * 37 + 13) & 0xff);
        }
        return arr;
    };
    const tok1 = AuthCore.newCustomerToken(fakeBytes);
    const tok2 = AuthCore.newCustomerToken(fakeBytes);
    assert.match(tok1, /^[A-Za-z0-9]{12}$/);
    assert.match(tok2, /^[A-Za-z0-9]{12}$/);
    assert.notEqual(tok1, tok2);
});

test('lockout logic locks device after 5 failures and account after 20 failures for 15 minutes', () => {
    const windowMs = 15 * 60 * 1000;
    let now = 1000000;

    // Device lockout at 5
    let devState = null;
    for (let i = 1; i <= 4; i++) {
        devState = AuthCore.recordAuthFailure(devState, now, 5, windowMs);
        assert.equal(AuthCore.isLockedOut(devState, now), false);
    }
    devState = AuthCore.recordAuthFailure(devState, now, 5, windowMs);
    assert.equal(AuthCore.isLockedOut(devState, now), true);
    assert.equal(AuthCore.isLockedOut(devState, now + windowMs - 1), true);
    assert.equal(AuthCore.isLockedOut(devState, now + windowMs), false);

    // Account lockout at 20
    let acctState = null;
    for (let i = 1; i <= 19; i++) {
        acctState = AuthCore.recordAuthFailure(acctState, now, 20, windowMs);
        assert.equal(AuthCore.isLockedOut(acctState, now), false);
    }
    acctState = AuthCore.recordAuthFailure(acctState, now, 20, windowMs);
    assert.equal(AuthCore.isLockedOut(acctState, now), true);
});

test('role-permission matrix enforces S-10 and rejects unknown/forbidden actions', () => {
    assert.equal(AuthCore.isRoleAllowed('worker.listVehicles', 'worker'), true);
    assert.equal(AuthCore.isRoleAllowed('worker.listVehicles', 'owner'), true);
    assert.equal(AuthCore.isRoleAllowed('worker.listVehicles', 'customer'), false);

    assert.equal(AuthCore.isRoleAllowed('owner.getSettings', 'owner'), true);
    assert.equal(AuthCore.isRoleAllowed('owner.getSettings', 'worker'), false);
    assert.equal(AuthCore.isRoleAllowed('owner.getSettings', 'customer'), false);

    assert.equal(AuthCore.isRoleAllowed('getPhoto', 'owner'), true);
    assert.equal(AuthCore.isRoleAllowed('getPhoto', 'customer'), true);
    assert.equal(AuthCore.isRoleAllowed('getPhoto', 'worker'), false);

    assert.equal(AuthCore.isRoleAllowed('customer.report', 'customer'), true);
    assert.equal(AuthCore.isRoleAllowed('customer.report', 'worker'), false);

    assert.equal(AuthCore.isRoleAllowed('updatePayment', 'owner'), false);
    assert.equal(AuthCore.isRoleAllowed('deleteWash', 'owner'), false);
    assert.equal(AuthCore.isRoleAllowed('deletePayment', 'owner'), false);
    assert.equal(AuthCore.isRoleAllowed('setVpa', 'owner'), false);

  // Inherited / prototype keys must NEVER pass permission checks
  for (const protoName of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.equal(AuthCore.isRoleAllowed(protoName, 'owner'), false);
    assert.equal(AuthCore.isRoleAllowed(protoName, 'public'), false);
  }
});

test('validateApiAction & sanitizePayloadObject harden router inputs (D-50)', () => {
  assert.equal(AuthCore.validateApiAction('ping'), 'ping');
  assert.equal(AuthCore.validateApiAction('owner.getHome'), 'owner.getHome');
  assert.equal(AuthCore.validateApiAction('owner.importDryRun'), 'owner.importDryRun');

  assert.throws(() => AuthCore.validateApiAction(''), /BAD_REQUEST/);
  assert.throws(() => AuthCore.validateApiAction(null), /BAD_REQUEST/);
  assert.throws(() => AuthCore.validateApiAction(123), /BAD_REQUEST/);
  assert.throws(() => AuthCore.validateApiAction('a'.repeat(65)), /BAD_REQUEST/);
  assert.throws(() => AuthCore.validateApiAction('1bad'), /BAD_REQUEST/);
  assert.throws(() => AuthCore.validateApiAction('owner.__proto__'), /BAD_REQUEST|NOT_ALLOWED/);
  assert.throws(() => AuthCore.validateApiAction('__proto__'), /NOT_ALLOWED/);
  assert.throws(() => AuthCore.validateApiAction('constructor'), /NOT_ALLOWED/);
  assert.throws(() => AuthCore.validateApiAction('toString'), /NOT_ALLOWED/);

  const parsed = JSON.parse('{"action":"ping","__proto__":{"polluted":true},"constructor":"bad","prototype":"bad","nested":{"constructor":"x","ok":42}}');
  const clean = AuthCore.sanitizePayloadObject(parsed);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean, 'prototype'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean.nested, 'constructor'), false);
  assert.equal(clean.nested.ok, 42);
  // Stripping toString / valueOf / hasOwnProperty prevents TypeError on String(obj) coercion
  const badProtoMethods = JSON.parse('{"customerToken":{"toString":"x","valueOf":"y","hasOwnProperty":"z"},"nested":{"toString":"x","ok":42}}');
  const safeClean = AuthCore.sanitizePayloadObject(badProtoMethods);
  assert.equal(Object.prototype.hasOwnProperty.call(safeClean.customerToken, 'toString'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safeClean.customerToken, 'valueOf'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safeClean.customerToken, 'hasOwnProperty'), false);
  assert.doesNotThrow(() => String(safeClean.customerToken));
  assert.equal(String(safeClean.customerToken), '[object Object]');
  assert.equal(safeClean.nested.ok, 42);
});

test('isWeakPin rejects repeated, ascending/descending, repeated pairs, and blocklisted 4/6-digit PINs (D-48)', () => {
  for (const weak6 of ['000000', '111111', '999999', '123456', '654321', '234567', '876543', '121212', '454545', '123123', '112233', '696969']) {
    assert.equal(AuthCore.isWeakPin(weak6), true, `Expected ${weak6} to be weak`);
  }
  for (const weak4 of ['0000', '1111', '8888', '1234', '4321', '5678', '8765', '1212', '1122']) {
    assert.equal(AuthCore.isWeakPin(weak4), true, `Expected ${weak4} to be weak`);
  }
  for (const strong of ['482917', '903158', '7391', '8402']) {
    assert.equal(AuthCore.isWeakPin(strong), false, `Expected ${strong} not to be weak`);
  }

  // pickStrongWorkerPin keeps trying until non-weak 4-digit PIN
  const seq = ['1234', '0000', '7391'];
  let idx = 0;
  const picked = AuthCore.pickStrongWorkerPin(() => seq[idx++]);
  assert.equal(picked, '7391');
});

