/**
 * File: worker-api/core/AuthCore.js
 * Purpose: Pure authentication and authorization logic (hashing, token make/verify, lockout logic, role matrix)
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Pure functions only, no Apps Script services, so Node can test it.
 */

var TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
var LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
var DEVICE_MAX_FAILURES = 5;
var ACCOUNT_MAX_FAILURES = 20;

var ROLE_PERMISSIONS = {
  'ping': ['public'],
  'echo': ['public'],
  'login.worker': ['public'],
  'login.owner': ['public'],
  'session.whoami': ['worker', 'owner'],
  'worker.listVehicles': ['worker', 'owner'],
  'worker.listToday': ['worker', 'owner'],
  'worker.logWash': ['worker', 'owner'],
  'worker.myCount': ['worker'],
  'uploadPhoto': ['worker', 'owner'],
  'getPhoto': ['owner', 'customer'],
  'customer.report': ['customer'],
  'customer.washPhoto': ['customer'],
  'owner.getSettings': ['owner'],
  'owner.bootstrap': ['owner'],
  'owner.getCustomerBundle': ['owner'],
  'owner.listCustomers': ['owner'],
  'owner.listWorkers': ['owner'],
  'owner.changePin': ['owner'],
  'owner.regenerateCustomerToken': ['owner'],
  'owner.deactivateWorker': ['owner'],
  'owner.previewInvoices': ['owner'],
  'owner.runInvoices': ['owner'],
  'owner.listInvoices': ['owner'],
  'owner.getInvoice': ['owner'],
  'owner.updateInvoiceAmount': ['owner'],
  'owner.markInvoiceSent': ['owner'],
  'owner.recordPayment': ['owner'],
  'owner.reversePayment': ['owner'],
  'owner.listPayments': ['owner'],
  'owner.getHome': ['owner'],
  'owner.listDues': ['owner'],
  'owner.getCustomer': ['owner'],
  'owner.listCustomerDirectory': ['owner'],
  'owner.createCustomer': ['owner'],
  'owner.updateCustomer': ['owner'],
  'owner.stopCustomer': ['owner'],
  'owner.reactivateCustomer': ['owner'],
  'owner.addVehicle': ['owner'],
  'owner.updateVehicle': ['owner'],
  'owner.deactivateVehicle': ['owner'],
  'owner.reactivateVehicle': ['owner'],
  'owner.listPlans': ['owner'],
  'owner.createPlan': ['owner'],
  'owner.updatePlan': ['owner'],
  'owner.createWorker': ['owner'],
  'owner.resetWorkerPin': ['owner'],
  'owner.reactivateWorker': ['owner'],
  'owner.workerWashCounts': ['owner'],
  'owner.updateSettings': ['owner'],
  'owner.changeVpa': ['owner'],
  'owner.getReportLink': ['owner'],
  'owner.addFollowup': ['owner'],
  'owner.completeFollowup': ['owner'],
  'owner.listFollowups': ['owner'],
  'owner.getReminderQueue': ['owner'],
  'owner.buildReminder': ['owner'],
  'owner.logReminder': ['owner'],
  'owner.customerNotes': ['owner'],
  'owner.exportMonth': ['owner'],
  'owner.importDryRun': ['owner'],
  'owner.importCommit': ['owner'],
  'owner.getWelcomeQueue': ['owner'],
  'owner.buildWelcome': ['owner'],
  'owner.logWelcome': ['owner']
};

var ACTION_RE = /^[A-Za-z][A-Za-z0-9_.]*$/;
var FORBIDDEN_ACTION_LIST = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf'];
function isForbiddenActionName_(name) {
  return FORBIDDEN_ACTION_LIST.indexOf(String(name)) !== -1;
}
var WEAK_PIN_BLOCKLIST = {
  '000000': true,
  '111111': true,
  '123123': true,
  '112233': true,
  '696969': true,
  '0000': true,
  '1111': true,
  '1212': true,
  '1122': true
};

function isRoleAllowed(action, role) {
  if (typeof action !== 'string' || !action) {
    return false;
  }
  if (isForbiddenActionName_(action)) {
    return false;
  }
  if (!Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, action)) {
    return false;
  }
  var allowed = ROLE_PERMISSIONS[action];
  if (allowed.indexOf('public') !== -1) {
    return true;
  }
  return allowed.indexOf(role) !== -1;
}

function validateApiAction(action) {
  if (typeof action !== 'string') {
    throw new Error('BAD_REQUEST: Missing action.');
  }
  var s = action.trim();
  if (!s || s.length > 64) {
    throw new Error('BAD_REQUEST: Invalid action.');
  }
  var parts = s.split('.');
  for (var i = 0; i < parts.length; i++) {
    if (isForbiddenActionName_(parts[i])) {
      throw new Error('NOT_ALLOWED: Not allowed.');
    }
  }
  if (!ACTION_RE.test(s)) {
    throw new Error('BAD_REQUEST: Invalid action format.');
  }
  return s;
}

function sanitizePayloadObject(obj, depth) {
  var d = depth || 0;
  if (d > 8) {
    throw new Error('BAD_REQUEST: Payload nested too deeply.');
  }
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    var arrOut = [];
    for (var i = 0; i < obj.length; i++) {
      arrOut.push(sanitizePayloadObject(obj[i], d + 1));
    }
    return arrOut;
  }
  var out = {};
  var keys = Object.keys(obj);
  for (var k = 0; k < keys.length; k++) {
    var key = keys[k];
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' ||
        key === 'toString' || key === 'valueOf' || key === 'hasOwnProperty') {
      continue;
    }
    out[key] = sanitizePayloadObject(obj[key], d + 1);
  }
  return out;
}

function isWeakPin(pin) {
  var s = String(pin === null || pin === undefined ? '' : pin).trim();
  if (!/^\d{4}$|^\d{6}$/.test(s)) return false;
  if (Object.prototype.hasOwnProperty.call(WEAK_PIN_BLOCKLIST, s)) return true;
  if (/^(\d)\1+$/.test(s)) return true;
  if (/^(\d{2})\1+$/.test(s)) return true;
  if (/^(\d{3})\1$/.test(s)) return true;

  var asc = true;
  var desc = true;
  for (var i = 1; i < s.length; i++) {
    var diff = parseInt(s.charAt(i), 10) - parseInt(s.charAt(i - 1), 10);
    if (diff !== 1) asc = false;
    if (diff !== -1) desc = false;
  }
  return asc || desc;
}

function pickStrongWorkerPin(nextPinFn) {
  var gen = typeof nextPinFn === 'function'
    ? nextPinFn
    : function () { return String(Math.floor(Math.random() * 10000)).padStart(4, '0'); };
  for (var attempt = 0; attempt < 100; attempt++) {
    var candidate = String(gen() || '').trim();
    if (/^\d{4}$/.test(candidate) && !isWeakPin(candidate)) {
      return candidate;
    }
  }
  return '7391';
}

function hashSecret(salt, purposeOrId, secret) {
  var input = String(salt) + ':' + String(purposeOrId) + ':' + String(secret);
  var digest = sha256Bytes_(utf8Bytes_(input));
  return bytesToHex_(digest);
}

function makeToken(payloadObj, signingSecret) {
  var json = JSON.stringify(payloadObj);
  var encodedPayload = bytesToBase64Url_(utf8Bytes_(json));
  var sigBytes = hmacSha256Bytes_(utf8Bytes_(String(signingSecret)), utf8Bytes_(encodedPayload));
  var encodedSig = bytesToBase64Url_(sigBytes);
  return encodedPayload + '.' + encodedSig;
}

function verifyToken(token, signingSecret, nowMs) {
  if (typeof token !== 'string' || !token) {
    return { ok: false, code: 'UNAUTHENTICATED', reason: 'Missing token' };
  }
  var parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, code: 'UNAUTHENTICATED', reason: 'Malformed token' };
  }
  var encodedPayload = parts[0];
  var providedSig = parts[1];
  var expectedSig = bytesToBase64Url_(
    hmacSha256Bytes_(utf8Bytes_(String(signingSecret)), utf8Bytes_(encodedPayload))
  );
  if (!constantTimeEqual_(providedSig, expectedSig)) {
    return { ok: false, code: 'UNAUTHENTICATED', reason: 'Invalid signature' };
  }
  var payload;
  try {
    payload = JSON.parse(bytesToUtf8_(base64UrlToBytes_(encodedPayload)));
  } catch (err) {
    return { ok: false, code: 'UNAUTHENTICATED', reason: 'Invalid payload' };
  }
  var now = typeof nowMs === 'number' ? nowMs : Date.now();
  if (!payload || typeof payload.exp !== 'number' || now >= payload.exp) {
    return { ok: false, code: 'UNAUTHENTICATED', reason: 'Token expired' };
  }
  return { ok: true, payload: payload };
}

function newCustomerToken(randomBytesFn) {
  var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  var out = '';
  while (out.length < 12) {
    var bytes = randomBytesFn(24);
    for (var i = 0; i < bytes.length && out.length < 12; i++) {
      var b = bytes[i] & 0xff;
      // 62 * 4 = 248: reject >= 248 to avoid modulo bias
      if (b < 248) {
        out += alphabet.charAt(b % 62);
      }
    }
  }
  return out;
}

function isLockedOut(state, nowMs) {
  if (!state || typeof state.lockedUntilMs !== 'number') {
    return false;
  }
  return nowMs < state.lockedUntilMs;
}

function recordAuthFailure(state, nowMs, maxFailures, windowMs) {
  var win = typeof windowMs === 'number' ? windowMs : LOCKOUT_WINDOW_MS;
  var limit = typeof maxFailures === 'number' ? maxFailures : DEVICE_MAX_FAILURES;

  if (!state || typeof state.windowStartMs !== 'number' || (nowMs - state.windowStartMs) >= win) {
    var fresh = { count: 1, windowStartMs: nowMs, lockedUntilMs: null };
    if (fresh.count >= limit) {
      fresh.lockedUntilMs = nowMs + win;
    }
    return fresh;
  }

  var nextCount = state.count + 1;
  var lockedUntil = state.lockedUntilMs;
  if (nextCount >= limit && (!lockedUntil || nowMs >= lockedUntil)) {
    lockedUntil = nowMs + win;
  }
  return {
    count: nextCount,
    windowStartMs: state.windowStartMs,
    lockedUntilMs: lockedUntil
  };
}

function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  var diff = a.length ^ b.length;
  var len = Math.max(a.length, b.length);
  for (var i = 0; i < len; i++) {
    var ca = i < a.length ? a.charCodeAt(i) : 0;
    var cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

function utf8Bytes_(str) {
  var bytes = [];
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(++i);
      var cp = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

function bytesToUtf8_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length;) {
    var b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      var b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      var b2 = bytes[i++];
      var b3 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else {
      var b4 = bytes[i++];
      var b5 = bytes[i++];
      var b6 = bytes[i++];
      var cp = (((b0 & 0x07) << 18) | ((b4 & 0x3f) << 12) | ((b5 & 0x3f) << 6) | (b6 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function bytesToHex_(bytes) {
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var h = (bytes[i] & 0xff).toString(16);
    hex += (h.length === 1 ? '0' + h : h);
  }
  return hex;
}

var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var b0 = bytes[i];
    var has1 = i + 1 < bytes.length;
    var has2 = i + 2 < bytes.length;
    var b1 = has1 ? bytes[i + 1] : 0;
    var b2 = has2 ? bytes[i + 2] : 0;
    var triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS.charAt((triplet >> 18) & 0x3f);
    out += B64_CHARS.charAt((triplet >> 12) & 0x3f);
    if (has1) out += B64_CHARS.charAt((triplet >> 6) & 0x3f);
    if (has2) out += B64_CHARS.charAt(triplet & 0x3f);
  }
  return out;
}

function base64UrlToBytes_(str) {
  var clean = str.replace(/=+$/, '');
  var bytes = [];
  for (var i = 0; i < clean.length; i += 4) {
    var c0 = B64_CHARS.indexOf(clean.charAt(i));
    var c1 = B64_CHARS.indexOf(clean.charAt(i + 1));
    var c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean.charAt(i + 2)) : -1;
    var c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean.charAt(i + 3)) : -1;
    if (c0 < 0 || c1 < 0) throw new Error('Invalid base64url');
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) bytes.push(((c1 & 0x0f) << 4) | (c2 >> 2));
    if (c3 >= 0) bytes.push(((c2 & 0x03) << 6) | c3);
  }
  return bytes;
}

var SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function rotr_(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function sha256Bytes_(msgBytes) {
  var h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ];
  var bytes = msgBytes.slice();
  var bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) {
    bytes.push(0);
  }
  var high = Math.floor(bitLen / 0x100000000);
  var low = bitLen >>> 0;
  bytes.push((high >>> 24) & 0xff, (high >>> 16) & 0xff, (high >>> 8) & 0xff, high & 0xff);
  bytes.push((low >>> 24) & 0xff, (low >>> 16) & 0xff, (low >>> 8) & 0xff, low & 0xff);

  var w = new Array(64);
  for (var offset = 0; offset < bytes.length; offset += 64) {
    for (var i = 0; i < 16; i++) {
      var j = offset + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (var t = 16; t < 64; t++) {
      var s0 = rotr_(w[t - 15], 7) ^ rotr_(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      var s1 = rotr_(w[t - 2], 17) ^ rotr_(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (var r = 0; r < 64; r++) {
      var S1 = rotr_(e, 6) ^ rotr_(e, 11) ^ rotr_(e, 25);
      var ch = (e & f) ^ ((~e) & g);
      var temp1 = (hh + S1 + ch + SHA256_K[r] + w[r]) >>> 0;
      var S0 = rotr_(a, 2) ^ rotr_(a, 13) ^ rotr_(a, 22);
      var maj = (a & b) ^ (a & c) ^ (b & c);
      var temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  var out = [];
  for (var k = 0; k < 8; k++) {
    out.push((h[k] >>> 24) & 0xff, (h[k] >>> 16) & 0xff, (h[k] >>> 8) & 0xff, h[k] & 0xff);
  }
  return out;
}

function hmacSha256Bytes_(keyBytes, msgBytes) {
  var key = keyBytes.length > 64 ? sha256Bytes_(keyBytes) : keyBytes.slice();
  while (key.length < 64) {
    key.push(0);
  }
  var oPad = new Array(64);
  var iPad = new Array(64);
  for (var i = 0; i < 64; i++) {
    oPad[i] = key[i] ^ 0x5c;
    iPad[i] = key[i] ^ 0x36;
  }
  var inner = sha256Bytes_(iPad.concat(msgBytes));
  return sha256Bytes_(oPad.concat(inner));
}

