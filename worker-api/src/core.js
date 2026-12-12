// AUTO-GENERATED from worker-api/core/*Core.js via worker-api/scripts/build-core.mjs
// Do not edit by hand; edit worker-api/core/*Core.js and re-run build-core.mjs.

// === AuthCore.js ===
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



// === BillingCore.js ===
/**
 * File: worker-api/core/BillingCore.js
 * Purpose: Pure billing logic (pro-rating, unique paise, status, allocation, credit carry-over)
 * Owning phase: Phase 2 (v0.0.3)
 * Rule: Pure functions only, no Apps Script services, so Node can test it. All money math in integer paise.
 */

function toPaise(amount) {
  if (typeof amount === 'number') {
    if (!isFinite(amount) || Math.abs(amount) > 1000000000) throw new Error('Invalid amount');
    var p = Math.round(amount * 100);
    if (!Number.isSafeInteger(p)) throw new Error('Invalid amount');
    return p;
  }
  var s = String(amount === null || amount === undefined ? '' : amount).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) {
    throw new Error('Invalid amount format: ' + s);
  }
  var neg = s.charAt(0) === '-';
  if (neg) s = s.slice(1);
  var parts = s.split('.');
  var rupees = parseInt(parts[0], 10);
  var paiseStr = (parts[1] || '').padEnd ? (parts[1] || '').padEnd(2, '0') : ((parts[1] || '') + '00').slice(0, 2);
  var total = rupees * 100 + parseInt(paiseStr, 10);
  return neg ? -total : total;
}

function fromPaise(paise) {
  return Number((Math.round(paise) / 100).toFixed(2));
}

function daysInMonth(year, month) {
  if (month === 2) {
    var leap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
    return leap ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
}

function monthRange(monthStr) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!m) throw new Error('Invalid month format (expected YYYY-MM): ' + monthStr);
  var year = parseInt(m[1], 10);
  var month = parseInt(m[2], 10);
  if (month < 1 || month > 12) throw new Error('Invalid month: ' + monthStr);
  var dim = daysInMonth(year, month);
  var mm = String(month < 10 ? '0' + month : month);
  var dd = String(dim < 10 ? '0' + dim : dim);
  return {
    year: year,
    month: month,
    daysInMonth: dim,
    firstDay: year + '-' + mm + '-01',
    lastDay: year + '-' + mm + '-' + dd
  };
}

function activeDaysInMonth(startDate, endDate, monthStr) {
  var range = monthRange(monthStr);
  var start = String(startDate || '').trim() || range.firstDay;
  var end = String(endDate || '').trim() || range.lastDay;
  if (end < start) return 0;
  if (start > range.lastDay || end < range.firstDay) return 0;
  var effStart = start > range.firstDay ? start : range.firstDay;
  var effEnd = end < range.lastDay ? end : range.lastDay;
  var sDay = parseInt(effStart.slice(8, 10), 10);
  var eDay = parseInt(effEnd.slice(8, 10), 10);
  return Math.max(0, eDay - sDay + 1);
}

function roundToNearestTenHalfUp(rupees) {
  return Math.floor((rupees + 5) / 10) * 10;
}

function isEligible(customer, monthStr) {
  var active = String(customer.active || '').trim();
  var endDate = String(customer.end_date || '').trim();
  if (active === 'N' && !endDate) {
    return { eligible: false, flag: 'INACTIVE_NO_END_DATE' };
  }
  var days = activeDaysInMonth(customer.start_date, endDate, monthStr);
  if (days <= 0) {
    return { eligible: false, flag: null };
  }
  var range = monthRange(monthStr);
  return { eligible: true, activeDays: days, daysInMonth: range.daysInMonth };
}

function buildLines(customer, vehicles, plans, monthStr) {
  var range = monthRange(monthStr);
  var activeDays = activeDaysInMonth(customer.start_date, customer.end_date, monthStr);
  if (activeDays <= 0) {
    return { ok: true, lines: [], totalRupees: 0 };
  }
  var prorated = activeDays < range.daysInMonth;

  var planMap = {};
  for (var i = 0; i < plans.length; i++) {
    var p = plans[i];
    if (String(p.active) === 'Y' && p.price !== '' && p.price !== null && p.price !== undefined && Number(p.price) > 0) {
      planMap[String(p.plan_code)] = { plan_code: String(p.plan_code), label: String(p.label || p.plan_code), price: Number(p.price) };
    }
  }

  var custVehicles = [];
  for (var j = 0; j < vehicles.length; j++) {
    var v = vehicles[j];
    if (String(v.customer_id) === String(customer.customer_id) && String(v.active) === 'Y') {
      custVehicles.push(v);
    }
  }
  custVehicles.sort(function (a, b) {
    return String(a.vehicle_id).localeCompare(String(b.vehicle_id));
  });

  if (custVehicles.length === 0) {
    return { ok: true, lines: [], totalRupees: 0 };
  }

  var hasCustom = customer.custom_price !== '' && customer.custom_price !== null && customer.custom_price !== undefined && Number(customer.custom_price) > 0;
  var customPrice = hasCustom ? Number(customer.custom_price) : null;
  var planCode = String(customer.plan_code || '').trim();

  var rawGroups = [];
  if (planCode === 'CAR_BIKE') {
    var cars = custVehicles.filter(function (x) { return String(x.type) === 'car'; });
    var bikes = custVehicles.filter(function (x) { return String(x.type) === 'bike'; });
    var pairs = Math.min(cars.length, bikes.length);
    for (var k = 0; k < pairs; k++) {
      rawGroups.push({ vehicle_ids: [String(cars[k].vehicle_id), String(bikes[k].vehicle_id)], code: 'CAR_BIKE' });
    }
    for (var lc = pairs; lc < cars.length; lc++) {
      rawGroups.push({ vehicle_ids: [String(cars[lc].vehicle_id)], code: 'CAR' });
    }
    for (var lb = pairs; lb < bikes.length; lb++) {
      rawGroups.push({ vehicle_ids: [String(bikes[lb].vehicle_id)], code: 'BIKE' });
    }
  } else if (planCode === 'CAR' || planCode === 'BIKE') {
    for (var m = 0; m < custVehicles.length; m++) {
      var veh = custVehicles[m];
      var codeForVeh = String(veh.type) === 'bike' ? 'BIKE' : 'CAR';
      rawGroups.push({ vehicle_ids: [String(veh.vehicle_id)], code: codeForVeh });
    }
  } else {
    for (var n = 0; n < custVehicles.length; n++) {
      rawGroups.push({ vehicle_ids: [String(custVehicles[n].vehicle_id)], code: planCode });
    }
  }

  var lines = [];
  var totalRupees = 0;
  for (var g = 0; g < rawGroups.length; g++) {
    var grp = rawGroups[g];
    var plan = planMap[grp.code];
    if (!hasCustom && !plan) {
      return { ok: false, flag: 'NO_PRICE' };
    }
    var useCustomForGroup = hasCustom && (planCode !== 'CAR_BIKE' || grp.code === planCode || !plan);
    var unitPrice = useCustomForGroup ? customPrice : plan.price;
    var lineAmount = prorated ? Math.min(unitPrice, roundToNearestTenHalfUp((unitPrice * activeDays) / range.daysInMonth)) : unitPrice;
    totalRupees += lineAmount;
    lines.push({
      vehicle_ids: grp.vehicle_ids,
      label: plan ? plan.label : grp.code,
      plan_code: grp.code,
      unit_price: unitPrice,
      price_source: useCustomForGroup ? 'custom' : 'plan',
      active_days: activeDays,
      days_in_month: range.daysInMonth,
      prorated: prorated,
      amount: lineAmount
    });
  }

  return { ok: true, lines: lines, totalRupees: totalRupees };
}

function stableHashInt_(str) {
  var h = 2166136261;
  for (var i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h * 16777619) >>> 0;
  }
  return h;
}

function pickPaise(rupeeAmount, takenSet, seedKey) {
  var p0 = (stableHashInt_(String(seedKey)) % 99) + 1;
  for (var i = 0; i < 99; i++) {
    var p = ((p0 - 1 + i) % 99) + 1;
    if (!takenSet.has(p)) {
      takenSet.add(p);
      return { paise: p, reused: false };
    }
  }
  return { paise: p0, reused: true };
}

function makeInvoiceRef(prefix, customerId, monthStr) {
  var digits = String(customerId || '').replace(/\D/g, '');
  var mm = String(monthStr).slice(5, 7);
  var yy = String(monthStr).slice(2, 4);
  return String(prefix || 'CW') + digits + '-' + mm + yy;
}

function currentMonthIstFromNow_(nowStr) {
  // Expects ISO string with +05:30 or UTC ISO; convert to IST YYYY-MM
  var d = new Date(nowStr);
  var istMs = d.getTime() + (330 * 60 * 1000);
  var ist = new Date(istMs);
  var y = ist.getUTCFullYear();
  var m = ist.getUTCMonth() + 1;
  return y + '-' + (m < 10 ? '0' + m : String(m));
}

function generateInvoices(params) {
  var customers = params.customers || [];
  var vehicles = params.vehicles || [];
  var plans = params.plans || [];
  var existingInvoices = params.existingInvoices || [];
  var settings = params.settings || {};
  var month = String(params.month || '').trim();
  var now = String(params.now || '');
  var prefix = String(settings.invoice_prefix || 'CW');

  monthRange(month); // validates format
  var curMonth = currentMonthIstFromNow_(now);
  if (month >= curMonth) {
    throw new Error('BAD_REQUEST: Only the previous month or earlier can be billed.');
  }

  var existingRefs = {};
  var takenByRupee = {};
  for (var i = 0; i < existingInvoices.length; i++) {
    var inv = existingInvoices[i];
    existingRefs[String(inv.invoice_ref)] = true;
    var st = String(inv.status || '');
    if (st !== 'Paid' && st !== 'Overpaid') {
      var paiseTotal = toPaise(inv.amount_due);
      var rWhole = Math.floor(paiseTotal / 100);
      var pPart = paiseTotal % 100;
      if (pPart >= 1 && pPart <= 99) {
        if (!takenByRupee[rWhole]) takenByRupee[rWhole] = new Set();
        takenByRupee[rWhole].add(pPart);
      }
    }
  }

  var summary = {
    created: 0,
    skipped_existing: 0,
    skipped_not_eligible: 0,
    skipped_zero: 0,
    flagged: [],
    paise_reused: 0
  };
  var newInvoices = [];

  for (var c = 0; c < customers.length; c++) {
    var cust = customers[c];
    var ref = makeInvoiceRef(prefix, cust.customer_id, month);
    if (existingRefs[ref]) {
      summary.skipped_existing++;
      continue;
    }

    var elig = isEligible(cust, month);
    if (!elig.eligible) {
      summary.skipped_not_eligible++;
      if (elig.flag) {
        summary.flagged.push({ customer_id: String(cust.customer_id), flag: elig.flag });
      }
      continue;
    }

    var built = buildLines(cust, vehicles, plans, month);
    if (!built.ok) {
      summary.flagged.push({ customer_id: String(cust.customer_id), flag: built.flag });
      continue;
    }
    if (built.totalRupees <= 0) {
      summary.skipped_zero++;
      continue;
    }

    var wholeR = Math.round(built.totalRupees);
    if (!takenByRupee[wholeR]) takenByRupee[wholeR] = new Set();
    var picked = pickPaise(wholeR, takenByRupee[wholeR], String(cust.customer_id) + ':' + month);
    var flags = [];
    if (picked.reused) {
      flags.push('PAISE_REUSED');
      summary.paise_reused++;
    }

    var amountDue = fromPaise(wholeR * 100 + picked.paise);
    var snapshot = { version: 1, lines: built.lines, flags: flags };

    newInvoices.push({
      invoice_ref: ref,
      customer_id: String(cust.customer_id),
      month: month,
      line_items_json: JSON.stringify(snapshot),
      amount_due: amountDue,
      created_at: now,
      sent_at: '',
      status: 'Unpaid',
      amount_received: 0,
      balance: amountDue,
      days_overdue: 0
    });
    existingRefs[ref] = true;
    summary.created++;
  }

  return { newInvoices: newInvoices, summary: summary };
}

function diffDaysYmd_(fromYmd, toYmd) {
  var a = new Date(fromYmd + 'T00:00:00Z').getTime();
  var b = new Date(toYmd + 'T00:00:00Z').getTime();
  return Math.max(0, Math.floor((b - a) / 86400000));
}

function istDateFromTimestamp_(ts) {
  var s = String(ts || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var d = new Date(s);
  if (isNaN(d.getTime())) return s.slice(0, 10);
  var ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

function recomputeCustomerInternal_(invoices, payments, todayYmd) {
  var sortedInvs = (invoices || []).slice().sort(function (a, b) {
    var mCmp = String(a.month).localeCompare(String(b.month));
    return mCmp !== 0 ? mCmp : String(a.invoice_ref).localeCompare(String(b.invoice_ref));
  });

  // Drop reversed payments and their reversal rows
  var reversedIds = {};
  for (var i = 0; i < (payments || []).length; i++) {
    var revId = String(payments[i].reverses_payment_id || '').trim();
    if (revId) reversedIds[revId] = true;
  }

  var activePayments = [];
  for (var j = 0; j < (payments || []).length; j++) {
    var p = payments[j];
    if (String(p.reverses_payment_id || '').trim()) continue;
    if (reversedIds[String(p.payment_id)]) continue;
    activePayments.push(p);
  }

  activePayments.sort(function (a, b) {
    var tCmp = String(a.marked_at || '').localeCompare(String(b.marked_at || ''));
    return tCmp !== 0 ? tCmp : String(a.payment_id).localeCompare(String(b.payment_id));
  });

  var state = sortedInvs.map(function (inv) {
    return {
      invoice_ref: String(inv.invoice_ref),
      duePaise: toPaise(inv.amount_due),
      receivedPaise: 0,
      createdDate: istDateFromTimestamp_(inv.created_at)
    };
  });

  var byRef = {};
  var allocations = {};
  for (var s = 0; s < state.length; s++) {
    byRef[state[s].invoice_ref] = state[s];
    allocations[state[s].invoice_ref] = [];
  }

  var creditPaise = 0;
  for (var k = 0; k < activePayments.length; k++) {
    var pay = activePayments[k];
    var rem = toPaise(pay.amount);
    var paidOnStr = istDateFromTimestamp_(pay.paid_on);
    var targetRef = String(pay.invoice_ref || '').trim();
    if (targetRef && byRef[targetRef]) {
      var target = byRef[targetRef];
      var need = Math.max(0, target.duePaise - target.receivedPaise);
      var take = Math.min(rem, need);
      if (take > 0) {
        target.receivedPaise += take;
        rem -= take;
        allocations[target.invoice_ref].push({
          payment_id: String(pay.payment_id || ''),
          paid_on: paidOnStr,
          amount: fromPaise(take),
          mode: String(pay.mode || ''),
          utr: String(pay.utr || '')
        });
      }
    }
    for (var idx = 0; idx < state.length && rem > 0; idx++) {
      var st = state[idx];
      var open = Math.max(0, st.duePaise - st.receivedPaise);
      if (open > 0) {
        var alloc = Math.min(rem, open);
        st.receivedPaise += alloc;
        rem -= alloc;
        allocations[st.invoice_ref].push({
          payment_id: String(pay.payment_id || ''),
          paid_on: paidOnStr,
          amount: fromPaise(alloc),
          mode: String(pay.mode || ''),
          utr: String(pay.utr || '')
        });
      }
    }
    if (rem > 0) {
      creditPaise += rem;
    }
  }

  var paidOnByRef = {};
  var mappedInvoices = state.map(function (st, idx) {
    var isLatest = idx === state.length - 1;
    var received = st.receivedPaise;
    var balancePaise = st.duePaise - received;
    var status;

    if (isLatest && creditPaise > 0) {
      status = 'Overpaid';
      received = st.receivedPaise + creditPaise;
      balancePaise = -creditPaise;
    } else if (received === 0) {
      status = 'Unpaid';
    } else if (received < st.duePaise) {
      status = 'Partial';
    } else {
      status = 'Paid';
    }

    var latestPaidOn = null;
    var allocs = allocations[st.invoice_ref] || [];
    for (var a = 0; a < allocs.length; a++) {
      var d = allocs[a].paid_on;
      if (d && (!latestPaidOn || d > latestPaidOn)) {
        latestPaidOn = d;
      }
    }
    paidOnByRef[st.invoice_ref] = latestPaidOn;

    var overdue = (status === 'Unpaid' || status === 'Partial') ? diffDaysYmd_(st.createdDate, todayYmd) : 0;
    return {
      invoice_ref: st.invoice_ref,
      status: status,
      amount_received: fromPaise(received),
      balance: fromPaise(balancePaise),
      days_overdue: overdue
    };
  });

  return {
    invoices: mappedInvoices,
    allocations: allocations,
    paidOnByRef: paidOnByRef,
    creditPaise: creditPaise
  };
}

function recomputeCustomer(invoices, payments, todayYmd) {
  return recomputeCustomerInternal_(invoices, payments, todayYmd).invoices;
}

function recomputeCustomerWithTrace(invoices, payments, todayYmd) {
  return recomputeCustomerInternal_(invoices, payments, todayYmd);
}

function validatePayment(input, existingPayments, invoices, todayYmd) {
  var customerId = String(input.customerId || '').trim();
  if (!customerId) throw new Error('BAD_REQUEST: customerId is required.');

  var requestId = input.requestId ? String(input.requestId).trim() : '';
  if (requestId) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) {
      throw new Error('BAD_REQUEST: requestId must be 8-64 chars (A-Za-z0-9_-).');
    }
    for (var i = 0; i < (existingPayments || []).length; i++) {
      if (String(existingPayments[i].payment_id) === requestId) {
        return { duplicate: true, existing: existingPayments[i] };
      }
    }
  }

  var amtPaise;
  try {
    amtPaise = toPaise(input.amount);
  } catch (e) {
    throw new Error('BAD_REQUEST: Amount must have at most 2 decimals.');
  }
  if (amtPaise <= 0 || amtPaise > 100000000) {
    throw new Error('BAD_REQUEST: Amount must be > 0 and <= 1,000,000.');
  }

  var mode = String(input.mode || '').trim();
  if (mode !== 'UPI' && mode !== 'cash') {
    throw new Error('BAD_REQUEST: mode must be UPI or cash.');
  }

  var utr = String(input.utr || '').trim().toUpperCase();
  if (utr) {
    if (!/^[A-Z0-9]{6,30}$/.test(utr)) {
      throw new Error('BAD_REQUEST: UTR must be 6-30 alphanumeric characters.');
    }
    var reversedPayIds = {};
    for (var jr = 0; jr < (existingPayments || []).length; jr++) {
      var revId = String(existingPayments[jr].reverses_payment_id || '').trim();
      if (revId) reversedPayIds[revId] = true;
    }
    for (var j = 0; j < (existingPayments || []).length; j++) {
      var ep = existingPayments[j];
      var epId = String(ep.payment_id || '').trim();
      if (!String(ep.reverses_payment_id || '').trim() && !Object.prototype.hasOwnProperty.call(reversedPayIds, epId) && String(ep.utr || '').trim().toUpperCase() === utr) {
        throw new Error('BAD_REQUEST: This UTR is already recorded.');
      }
    }
  }

  var invoiceRef = String(input.invoiceRef || '').trim();
  if (invoiceRef) {
    var invMatch = null;
    for (var k = 0; k < (invoices || []).length; k++) {
      if (String(invoices[k].invoice_ref) === invoiceRef) {
        invMatch = invoices[k];
        break;
      }
    }
    if (!invMatch || String(invMatch.customer_id) !== customerId) {
      throw new Error('BAD_REQUEST: invoiceRef does not belong to this customer.');
    }
  }

  var paidOn = String(input.paidOn || todayYmd).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > todayYmd) {
    throw new Error('BAD_REQUEST: paidOn must be YYYY-MM-DD and not in the future.');
  }

  return {
    duplicate: false,
    payment: {
      payment_id: requestId || '',
      customer_id: customerId,
      invoice_ref: invoiceRef,
      amount: fromPaise(amtPaise),
      paid_on: paidOn,
      mode: mode,
      utr: utr,
      screenshot_file_id: String(input.screenshotFileId || '').trim(),
      reason: String(input.reason || '').trim()
    }
  };
}

function buildReversal(original, existingPayments, reason, todayYmd) {
  if (!original) throw new Error('NOT_FOUND: Payment not found.');
  if (String(original.reverses_payment_id || '').trim() || Number(original.amount) < 0) {
    throw new Error('BAD_REQUEST: A reversal row cannot be reversed.');
  }
  var cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error('BAD_REQUEST: Reversal reason must be at least 3 characters.');
  }
  for (var i = 0; i < (existingPayments || []).length; i++) {
    if (String(existingPayments[i].reverses_payment_id || '').trim() === String(original.payment_id)) {
      throw new Error('BAD_REQUEST: This payment has already been reversed.');
    }
  }
  return {
    customer_id: String(original.customer_id),
    invoice_ref: String(original.invoice_ref || ''),
    amount: fromPaise(-toPaise(original.amount)),
    paid_on: todayYmd,
    mode: String(original.mode),
    utr: '',
    screenshot_file_id: '',
    reason: cleanReason,
    reverses_payment_id: String(original.payment_id)
  };
}



// === ManageCore.js ===
/**
 * File: worker-api/core/ManageCore.js
 * Purpose: Pure management, validation, derived report-token, reminder, follow-up, and CSV export logic
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Pure functions only, no Apps Script services, time and HMAC/randomness passed in.
 */

var BASE62_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
var ALLOWED_REMINDER_PLACEHOLDERS = ['name', 'amount', 'ref', 'link', 'business', 'month'];
var DEFAULT_REMINDER_TEMPLATE = 'Hello {name}, your car wash bill of {amount} is due (ref {ref}). Pay by UPI or see your washes here: {link}';
var ALLOWED_WELCOME_PLACEHOLDERS = ['name', 'business', 'owner_name', 'link'];
var DEFAULT_WELCOME_TEMPLATE = 'Hello {name}, {business} now sends your daily wash record and monthly bill on this page: {link} — Your name, phone, address, vehicle number and wash photos are used only for the wash service and billing. Reply here if you want your data deleted.';

function normalisePhone(raw, countryCode) {
  var s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!s) return '';
  var cc = String(countryCode || '91').replace(/\D/g, '') || '91';
  var digits = s.replace(/\D/g, '');
  if (digits.length > 10 && digits.indexOf(cc) === 0 && digits.length === 10 + cc.length) {
    digits = digits.slice(cc.length);
  } else if (digits.length === 11 && digits.charAt(0) === '0') {
    digits = digits.slice(1);
  }
  if (!/^\d{10}$/.test(digits)) {
    throw new Error('BAD_REQUEST: Phone must be 10 digits (or blank).');
  }
  return digits;
}

function normalisePlate(raw) {
  var cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{6,12}$/.test(cleaned)) {
    throw new Error('BAD_REQUEST: Number plate must be 6-12 alphanumeric characters.');
  }
  return cleaned;
}

function nextId(prefix, existingIds, pad) {
  var p = String(prefix || '');
  var width = pad || 3;
  var maxNum = 0;
  for (var i = 0; i < (existingIds || []).length; i++) {
    var id = String(existingIds[i] || '');
    if (p && id.indexOf(p) !== 0) continue;
    var tail = id.slice(p.length);
    if (/^\d+$/.test(tail)) {
      var n = parseInt(tail, 10);
      if (n > maxNum) maxNum = n;
    }
  }
  var nextStr = String(maxNum + 1);
  while (nextStr.length < width) nextStr = '0' + nextStr;
  return p + nextStr;
}

function canEditStartDate(invoicesOfCustomer) {
  return !invoicesOfCustomer || invoicesOfCustomer.length === 0;
}

function validateMoneyOptional_(val, label) {
  if (val === '' || val === null || val === undefined) return '';
  var s = String(val).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) {
    throw new Error('BAD_REQUEST: ' + label + ' must have at most 2 decimals.');
  }
  var n = Number(s);
  if (!isFinite(n) || n < 0.01 || n > 100000) {
    throw new Error('BAD_REQUEST: ' + label + ' must be between 0.01 and 100000.');
  }
  return Number(n.toFixed(2));
}

function validateCustomerInput(fields, plans, countryCode) {
  var name = String((fields && fields.name) || '').trim();
  if (name.length < 2 || name.length > 80) {
    throw new Error('BAD_REQUEST: Name must be 2-80 characters.');
  }
  var phone = normalisePhone(fields.phone, countryCode);
  var address = String(fields.flat_or_address || '').trim();
  if (address.length > 120) throw new Error('BAD_REQUEST: Address max 120 characters.');
  var notes = String(fields.notes || '').trim();
  if (notes.length > 500) throw new Error('BAD_REQUEST: Notes max 500 characters.');

  var planCode = String(fields.plan_code || '').trim();
  var planOk = (plans || []).some(function (p) {
    return String(p.plan_code) === planCode && String(p.active) === 'Y';
  });
  if (!planOk) throw new Error('BAD_REQUEST: Plan must exist and be active.');

  var customPrice = validateMoneyOptional_(fields.custom_price, 'custom_price');
  var startDate = String(fields.start_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    throw new Error('BAD_REQUEST: start_date must be YYYY-MM-DD.');
  }
  var endDate = String(fields.end_date || '').trim();
  if (endDate && (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate)) {
    throw new Error('BAD_REQUEST: end_date must be >= start_date.');
  }
  var active = fields.active === undefined ? 'Y' : String(fields.active).trim();
  if (active !== 'Y' && active !== 'N') throw new Error('BAD_REQUEST: active must be Y or N.');
  if (active === 'N' && !endDate) {
    throw new Error('BAD_REQUEST: Inactive customer requires an end_date.');
  }

  return {
    name: name,
    phone: phone,
    flat_or_address: address,
    plan_code: planCode,
    custom_price: customPrice,
    start_date: startDate,
    end_date: endDate,
    active: active,
    notes: notes
  };
}

function validateVehicleInput(fields, existingVehicles, customers, ignoreVehicleId) {
  var type = String((fields && fields.type) || '').trim();
  if (type !== 'car' && type !== 'bike') {
    throw new Error('BAD_REQUEST: Vehicle type must be car or bike.');
  }
  var plate = normalisePlate(fields.number_plate);
  var model = String(fields.model || '').trim();
  var colour = String(fields.colour || '').trim();
  if (model.length > 40) throw new Error('BAD_REQUEST: Model max 40 characters.');
  if (colour.length > 20) throw new Error('BAD_REQUEST: Colour max 20 characters.');

  var custNameById = {};
  for (var c = 0; c < (customers || []).length; c++) {
    custNameById[String(customers[c].customer_id)] = String(customers[c].name || customers[c].customer_id);
  }
  for (var i = 0; i < (existingVehicles || []).length; i++) {
    var v = existingVehicles[i];
    if (ignoreVehicleId && String(v.vehicle_id) === String(ignoreVehicleId)) continue;
    if (String(v.number_plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === plate) {
      var ownerLabel = custNameById[String(v.customer_id)] || String(v.customer_id);
      throw new Error('BAD_REQUEST: Plate ' + plate + ' already belongs to ' + ownerLabel + '.');
    }
  }

  return { type: type, number_plate: plate, model: model, colour: colour };
}

function validatePlanInput(fields, existingPlans, isCreate) {
  var code = String((fields && fields.plan_code) || '').trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,20}$/.test(code)) {
    throw new Error('BAD_REQUEST: plan_code must be 2-20 chars (A-Z0-9_).');
  }
  if (isCreate && (existingPlans || []).some(function (p) { return String(p.plan_code) === code; })) {
    throw new Error('BAD_REQUEST: Plan code already exists.');
  }
  var label = String(fields.label || '').trim();
  if (!label || label.length > 40) throw new Error('BAD_REQUEST: Label must be 1-40 characters.');
  var active = fields.active === undefined ? 'Y' : String(fields.active).trim();
  if (active !== 'Y' && active !== 'N') throw new Error('BAD_REQUEST: active must be Y or N.');
  var price = validateMoneyOptional_(fields.price, 'price');
  if (active === 'Y' && price === '') {
    throw new Error('BAD_REQUEST: Active plan requires a price.');
  }
  return { plan_code: code, label: label, price: price, active: active };
}

function validateWorkerInput(fields, existingWorkers, countryCode) {
  var name = String((fields && fields.name) || '').trim();
  if (name.length < 2 || name.length > 60) {
    throw new Error('BAD_REQUEST: Worker name must be 2-60 characters.');
  }
  var dup = (existingWorkers || []).some(function (w) {
    return String(w.name || '').trim().toLowerCase() === name.toLowerCase();
  });
  if (dup) throw new Error('BAD_REQUEST: A worker with that name already exists.');
  var phone = normalisePhone(fields.phone, countryCode);
  var pin = fields.pin !== undefined && fields.pin !== '' ? String(fields.pin).trim() : '';
  if (pin && !/^\d{4}$/.test(pin)) {
    throw new Error('BAD_REQUEST: Worker PIN must be 4 digits.');
  }
  return { name: name, phone: phone, pin: pin };
}

function validateReminderTemplate(tpl) {
  var s = String(tpl || '');
  if (s.length > 600) {
    throw new Error('BAD_REQUEST: Reminder template max 600 characters.');
  }
  var matches = s.match(/\{([^}]*)\}/g) || [];
  for (var i = 0; i < matches.length; i++) {
    var key = matches[i].slice(1, -1);
    if (ALLOWED_REMINDER_PLACEHOLDERS.indexOf(key) === -1) {
      throw new Error('BAD_REQUEST: Unknown placeholder {' + key + '} in reminder template.');
    }
  }
  return s;
}

function validateWelcomeTemplate(tpl) {
  var s = String(tpl || '');
  if (s.length > 600) {
    throw new Error('BAD_REQUEST: Welcome template max 600 characters.');
  }
  var matches = s.match(/\{([^}]*)\}/g) || [];
  for (var i = 0; i < matches.length; i++) {
    var key = matches[i].slice(1, -1);
    if (ALLOWED_WELCOME_PLACEHOLDERS.indexOf(key) === -1) {
      throw new Error('BAD_REQUEST: Unknown placeholder {' + key + '} in welcome template.');
    }
  }
  return s;
}

function validateFirstBillingMonth(val, todayYmd) {
  var s = String(val === null || val === undefined ? '' : val).trim();
  if (!s) return '';
  if (!/^\d{4}-\d{2}$/.test(s)) {
    throw new Error('BAD_REQUEST: first_billing_month must be YYYY-MM or blank.');
  }
  var m = parseInt(s.slice(5, 7), 10);
  if (m < 1 || m > 12) {
    throw new Error('BAD_REQUEST: Invalid month in first_billing_month.');
  }
  if (todayYmd && /^\d{4}-\d{2}/.test(String(todayYmd))) {
    var curMonth = String(todayYmd).slice(0, 7);
    if (s > curMonth) {
      throw new Error('BAD_REQUEST: first_billing_month cannot be in the future.');
    }
  }
  return s;
}

function validateSettingsPatch(patch, hasInvoices, todayYmd, fallbackCountryCode) {
  var allowed = {
    business_name: true, owner_name: true, whatsapp_number: true, logo_url: true,
    billing_day: true, reminder_days: true, reminder_template: true,
    worker_language: true, photo_retention_days: true, default_country_code: true,
    invoice_prefix: true, welcome_template: true, first_billing_month: true, logging_started_on: true
  };
  var keys = Object.keys(patch || {});
  if (keys.length === 0) throw new Error('BAD_REQUEST: Empty settings patch.');

  var out = {};
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (/_hash$/i.test(k) || !Object.prototype.hasOwnProperty.call(allowed, k)) {
      throw new Error('BAD_REQUEST: Field "' + k + '" cannot be edited in settings.');
    }
    var val = patch[k];
    if (k === 'invoice_prefix') {
      if (hasInvoices) throw new Error('BAD_REQUEST: invoice_prefix cannot be changed after invoices exist.');
      var pfx = String(val || '').trim().toUpperCase();
      if (!/^[A-Z]{1,6}$/.test(pfx)) throw new Error('BAD_REQUEST: invoice_prefix must be 1-6 letters.');
      out[k] = pfx;
    } else if (k === 'logo_url') {
      var u = String(val || '').trim();
      if (u && !/^https:\/\//i.test(u)) throw new Error('BAD_REQUEST: logo_url must start with https:// or be blank.');
      out[k] = u;
    } else if (k === 'billing_day') {
      var bd = Number(val);
      if (!Number.isInteger(bd) || bd < 1 || bd > 28) throw new Error('BAD_REQUEST: billing_day must be 1-28.');
      out[k] = bd;
    } else if (k === 'photo_retention_days') {
      var pr = Number(val);
      if (!Number.isInteger(pr) || pr < 7 || pr > 365) throw new Error('BAD_REQUEST: photo_retention_days must be 7-365.');
      out[k] = pr;
    } else if (k === 'worker_language') {
      var wl = String(val || '').trim();
      if (wl !== 'te' && wl !== 'en') throw new Error('BAD_REQUEST: worker_language must be te or en.');
      out[k] = wl;
    } else if (k === 'default_country_code') {
      var cc = String(val || '').trim();
      if (!/^\d{1,4}$/.test(cc)) throw new Error('BAD_REQUEST: default_country_code must be 1-4 digits.');
      out[k] = cc;
    } else if (k === 'reminder_days') {
      var parts = String(val || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      if (parts.length === 0 || parts.some(function (x) { return !/^\d+$/.test(x) || Number(x) < 1 || Number(x) > 120; })) {
        throw new Error('BAD_REQUEST: reminder_days must be comma-separated whole numbers.');
      }
      out[k] = parts.join(',');
    } else if (k === 'reminder_template') {
      out[k] = validateReminderTemplate(val);
    } else if (k === 'welcome_template') {
      out[k] = validateWelcomeTemplate(val);
    } else if (k === 'first_billing_month') {
      out[k] = validateFirstBillingMonth(val, todayYmd);
    } else if (k === 'logging_started_on') {
      var ls = String(val === null || val === undefined ? '' : val).trim();
      if (!ls) {
        out[k] = '';
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ls)) {
          throw new Error('BAD_REQUEST: logging_started_on must be YYYY-MM-DD or blank.');
        }
        var lsParts = ls.split('-');
        var lsY = parseInt(lsParts[0], 10);
        var lsM = parseInt(lsParts[1], 10);
        var lsD = parseInt(lsParts[2], 10);
        var dtCheck = new Date(Date.UTC(lsY, lsM - 1, lsD));
        if (dtCheck.getUTCFullYear() !== lsY || (dtCheck.getUTCMonth() + 1) !== lsM || dtCheck.getUTCDate() !== lsD) {
          throw new Error('BAD_REQUEST: logging_started_on is not a valid calendar date.');
        }
        out[k] = ls;
      }
    } else if (k === 'whatsapp_number') {
      out[k] = normalisePhone(val, patch.default_country_code || fallbackCountryCode || '91');
    } else {
      out[k] = String(val || '').trim().slice(0, 120);
    }
  }
  return out;
}

function bytesToBase62_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    out += BASE62_ALPHABET.charAt((bytes[i] & 0xff) % 62);
  }
  return out;
}

function deriveReportToken(hmacBytesFn, customerId, version) {
  var msg = 'report:' + String(customerId) + ':' + String(Number(version || 0));
  var digest = hmacBytesFn(msg);
  return bytesToBase62_(digest).slice(0, 12);
}

function validateVpa(vpa) {
  var s = String(vpa || '').trim();
  if (!/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,30}$/.test(s)) {
    throw new Error('BAD_REQUEST: Invalid UPI ID format.');
  }
  return s;
}

function maskVpa(vpa) {
  var s = String(vpa || '').trim();
  var at = s.indexOf('@');
  if (at < 0) return '***';
  var user = s.slice(0, at);
  var handle = s.slice(at);
  return user.slice(0, 2) + '***' + handle;
}

function buildReminderMessage(params) {
  var tpl = String((params && params.template) || '').trim() || DEFAULT_REMINDER_TEMPLATE;
  validateReminderTemplate(tpl);
  var fields = (params && params.fields) || {};
  var body = tpl.replace(/\{([a-z]+)\}/g, function (m, k) {
    return Object.prototype.hasOwnProperty.call(fields, k) ? String(fields[k]) : m;
  });
  var ownerName = String((params && params.ownerName) || 'the owner').trim();
  var s2Line = 'Please check the name shown is ' + ownerName + ' before paying.';
  return body + '\n' + s2Line;
}

function deriveFollowups(rows, todayYmd) {
  var latestByCust = {};
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (r.kind !== 'note' && r.kind !== 'followup_done') continue;
    var cid = String(r.customer_id);
    var prev = latestByCust[cid];
    if (!prev || String(r.created_at) > String(prev.created_at) ||
      (String(r.created_at) === String(prev.created_at) && String(r.followup_id) > String(prev.followup_id))) {
      latestByCust[cid] = r;
    }
  }

  var active = [];
  var keys = Object.keys(latestByCust);
  for (var k = 0; k < keys.length; k++) {
    var item = latestByCust[keys[k]];
    var nextDate = String(item.next_followup_date || '').trim();
    if (item.kind === 'note' && /^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      active.push(Object.assign({}, item, {
        next_followup_date: nextDate,
        overdue: nextDate < todayYmd
      }));
    }
  }

  return active.sort(function (a, b) {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    return String(a.next_followup_date).localeCompare(String(b.next_followup_date));
  });
}

function latestReminder(rows, customerId) {
  var latest = null;
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (String(r.customer_id) === String(customerId) && r.kind === 'reminder') {
      if (!latest || String(r.created_at) > String(latest.created_at)) {
        latest = r;
      }
    }
  }
  return latest;
}

function addDaysYmd_(ymd, days) {
  var ms = Date.parse(ymd + 'T00:00:00Z') + Number(days) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

function manageIstDate_(ts) {
  var s = String(ts || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var ms = Date.parse(s);
  if (!isFinite(ms)) return s.slice(0, 10);
  var d = new Date(ms + 330 * 60 * 1000);
  var m = d.getUTCMonth() + 1;
  var day = d.getUTCDate();
  return d.getUTCFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
}

function reminderDue(params) {
  if (!params.hasPhone) return false;
  var open = (params.openInvoices || []).slice().sort(function (a, b) {
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
  if (open.length === 0) return false;

  var oldest = open[0];
  var daysOverdue = Number(oldest.days_overdue || 0);
  var invDate = manageIstDate_(oldest.created_at);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invDate)) return false;

  var reminders = params.reminders || [];
  var latestRemDate = '';
  for (var i = 0; i < reminders.length; i++) {
    var d = manageIstDate_(reminders[i].created_at);
    if (d > latestRemDate) latestRemDate = d;
  }

  var thresholds = (params.thresholds || [5, 10, 20]).map(Number).filter(function (n) { return n > 0; });
  for (var t = 0; t < thresholds.length; t++) {
    var thresh = thresholds[t];
    if (thresh <= daysOverdue) {
      var threshDate = addDaysYmd_(invDate, thresh);
      if (!latestRemDate || latestRemDate < threshDate) {
        return true;
      }
    }
  }
  return false;
}

function istDayFromIso_(ts) {
  var s = String(ts || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && s.indexOf('Z') === -1 && s.indexOf('GMT') === -1) {
    return s.slice(0, 10);
  }
  var ms = Date.parse(s);
  if (!isFinite(ms)) return s.slice(0, 10);
  return new Date(ms + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function rangeWashCounts(washes, workers, fromDay, toDay) {
  var workerNames = {};
  for (var i = 0; i < (workers || []).length; i++) {
    workerNames[String(workers[i].worker_id)] = String(workers[i].name || workers[i].worker_id);
  }

  var map = {};
  for (var j = 0; j < (washes || []).length; j++) {
    var w = washes[j];
    var day = istDayFromIso_(w.washed_at);
    if (!day || day < fromDay || day > toDay) continue;
    var wid = String(w.worker_id || '');
    var key = day + '|' + wid;
    if (!map[key]) {
      map[key] = {
        day: day,
        worker_id: wid,
        worker_name: workerNames[wid] || wid,
        app_count: 0,
        late_count: 0
      };
    }
    if (String(w.source) === 'late') {
      map[key].late_count++;
    } else {
      map[key].app_count++;
    }
  }

  return Object.keys(map).sort().reverse().map(function (k) { return map[k]; });
}

function csvEscape(val, isNumeric) {
  if (isNumeric) {
    var num = Number(val === '' || val === null || val === undefined ? 0 : val);
    return isFinite(num) ? num.toFixed(2) : '0.00';
  }
  var s = String(val === null || val === undefined ? '' : val);
  if (/^[=+\-@\t]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\r\n]/.test(s)) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function buildCsv(headers, rows, numericCols) {
  var numSet = numericCols || new Set();
  var lines = [headers.map(function (h) { return csvEscape(h, false); }).join(',')];
  for (var i = 0; i < (rows || []).length; i++) {
    var row = rows[i];
    var cells = headers.map(function (h) {
      var isNum = numSet instanceof Set ? numSet.has(h) : Boolean(numSet[h]);
      return csvEscape(row[h], isNum);
    });
    lines.push(cells.join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}


// === DashboardCore.js ===
/**
 * File: worker-api/core/DashboardCore.js
 * Purpose: Pure owner-dashboard aggregation logic (D-17 Home, D-18 Dues, D-19 Customer summary & photoState)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Pure functions only, no Apps Script services, so Node can test it. All money math in integer paise.
 */

var DASH_IST_OFFSET_MS = 330 * 60 * 1000;

function dashToPaise_(amount) {
  if (typeof amount === 'number') {
    return isFinite(amount) ? Math.round(amount * 100) : 0;
  }
  var s = String(amount === null || amount === undefined ? '0' : amount).trim();
  if (!s) return 0;
  var n = Number(s);
  return isFinite(n) ? Math.round(n * 100) : 0;
}

function dashFromPaise_(p) {
  return Number((Math.round(p) / 100).toFixed(2));
}

function dashIstDay_(nowMs) {
  var d = new Date(nowMs + DASH_IST_OFFSET_MS);
  var y = d.getUTCFullYear();
  var m = ('0' + (d.getUTCMonth() + 1)).slice(-2);
  var day = ('0' + d.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + day;
}

function dashIstMonth_(nowMs) {
  return dashIstDay_(nowMs).slice(0, 7);
}

function customerStatus(invoicesOfCustomer) {
  var invs = invoicesOfCustomer || [];
  if (invs.length === 0) return 'no_invoice';

  var hasOpen = false;
  var hasPartial = false;
  var hasCredit = false;
  for (var i = 0; i < invs.length; i++) {
    var inv = invs[i];
    var bal = dashToPaise_(inv.balance);
    if (bal > 0) {
      hasOpen = true;
      if (String(inv.status) === 'Partial') {
        hasPartial = true;
      }
    } else if (bal < 0 || String(inv.status) === 'Overpaid') {
      hasCredit = true;
    }
  }
  if (hasOpen) return hasPartial ? 'partial' : 'unpaid';
  if (hasCredit) return 'credit';
  return 'paid';
}

function computeHome(params) {
  var invoices = params.invoices || [];
  var payments = params.payments || [];
  var washesTodayCount = Number(params.washesTodayCount || 0);
  var nowMs = typeof params.now === 'number' ? params.now : Date.parse(params.now);
  var curMonth = dashIstMonth_(nowMs);

  var invsByCust = {};
  var totalDuePaise = 0;
  for (var i = 0; i < invoices.length; i++) {
    var inv = invoices[i];
    var cid = String(inv.customer_id);
    if (!invsByCust[cid]) invsByCust[cid] = [];
    invsByCust[cid].push(inv);

    var bal = dashToPaise_(inv.balance);
    if (bal > 0) {
      totalDuePaise += bal;
    }
  }

  var unpaidCustomers = 0;
  var partialCustomers = 0;
  var custIds = Object.keys(invsByCust);
  for (var c = 0; c < custIds.length; c++) {
    var st = customerStatus(invsByCust[custIds[c]]);
    if (st === 'partial') partialCustomers++;
    else if (st === 'unpaid') unpaidCustomers++;
  }

  var collectedPaise = 0;
  for (var p = 0; p < payments.length; p++) {
    var pay = payments[p];
    var paidOn = String(pay.paid_on || '').trim();
    if (paidOn.slice(0, 7) === curMonth) {
      collectedPaise += dashToPaise_(pay.amount);
    }
  }

  return {
    total_due_paise: totalDuePaise,
    total_due: dashFromPaise_(totalDuePaise),
    collected_this_month_paise: collectedPaise,
    collected_this_month: dashFromPaise_(collectedPaise),
    unpaid_customers: unpaidCustomers,
    partial_customers: partialCustomers,
    washes_today: washesTodayCount
  };
}

function buildDuesRows(params) {
  var customers = params.customers || [];
  var invoices = params.invoices || [];
  var plans = params.plans || [];

  var planLabels = {};
  for (var i = 0; i < plans.length; i++) {
    planLabels[String(plans[i].plan_code)] = String(plans[i].label || plans[i].plan_code);
  }

  var invsByCust = {};
  for (var j = 0; j < invoices.length; j++) {
    var inv = invoices[j];
    var cid = String(inv.customer_id);
    if (!invsByCust[cid]) invsByCust[cid] = [];
    invsByCust[cid].push(inv);
  }

  var rows = [];
  for (var c = 0; c < customers.length; c++) {
    var cust = customers[c];
    var custId = String(cust.customer_id);
    var custInvs = invsByCust[custId] || [];

    var totalDuePaise = 0;
    var creditPaise = 0;
    var openCount = 0;
    var maxOverdue = 0;
    var oldestOpenRef = '';
    var oldestOpenMonth = '9999-99';

    for (var k = 0; k < custInvs.length; k++) {
      var ci = custInvs[k];
      var bal = dashToPaise_(ci.balance);
      if (bal > 0) {
        totalDuePaise += bal;
        openCount++;
        var ov = Number(ci.days_overdue || 0);
        if (ov > maxOverdue) maxOverdue = ov;
        var m = String(ci.month || '');
        if (m < oldestOpenMonth) {
          oldestOpenMonth = m;
          oldestOpenRef = String(ci.invoice_ref);
        }
      } else if (bal < 0) {
        creditPaise += (-bal);
      }
    }

    // D-18: Inactive customers appear only if they have an open balance
    if (String(cust.active) !== 'Y' && totalDuePaise <= 0) {
      continue;
    }

    var status = customerStatus(custInvs);
    rows.push({
      customer_id: custId,
      name: String(cust.name || ''),
      plan_label: planLabels[String(cust.plan_code)] || String(cust.plan_code || ''),
      open_invoice_count: openCount,
      total_due_paise: totalDuePaise,
      total_due: dashFromPaise_(totalDuePaise),
      oldest_unpaid_invoice_ref: oldestOpenRef,
      days_overdue: openCount > 0 ? maxOverdue : 0,
      customer_status: status,
      credit_amount_paise: creditPaise,
      credit_amount: dashFromPaise_(creditPaise)
    });
  }

  return rows;
}

function filterAndSortDues(rows, filter) {
  var f = String(filter || 'all').toLowerCase();
  var filtered = (rows || []).filter(function (r) {
    if (f === 'unpaid') return r.customer_status === 'unpaid';
    if (f === 'partial') return r.customer_status === 'partial';
    if (f === 'paid') return (r.customer_status === 'paid' || r.customer_status === 'credit') && r.total_due_paise === 0;
    return true;
  });

  return filtered.slice().sort(function (a, b) {
    if (b.days_overdue !== a.days_overdue) return b.days_overdue - a.days_overdue;
    if (b.total_due_paise !== a.total_due_paise) return b.total_due_paise - a.total_due_paise;
    return String(a.name).localeCompare(String(b.name));
  });
}

function photoState(params) {
  var wash = params.wash || {};
  if (String(wash.photo_deleted) === 'Y' || !String(wash.photo_file_id || '').trim()) {
    if (String(wash.photo_deleted) === 'Y') return 'removed';
  }
  var retention = Number(params.retentionDays || 90);
  var todayYmd = String(params.today || '');
  var washedYmd = String(wash.washed_at || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(washedYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    return 'removed';
  }
  var ageDays = Math.floor((Date.parse(todayYmd + 'T00:00:00Z') - Date.parse(washedYmd + 'T00:00:00Z')) / 86400000);
  return ageDays > retention ? 'removed' : 'available';
}

function summariseCustomer(params) {
  var cust = params.customer;
  var vehicles = params.vehicles || [];
  var washes = params.washes || [];
  var invoices = params.invoices || [];
  var payments = params.payments || [];
  var retentionDays = Number(params.retentionDays || 90);
  var today = String(params.today || '');

  var cid = String(cust.customer_id);
  var custVehicles = vehicles.filter(function (v) { return String(v.customer_id) === cid; });
  var plateByVid = {};
  for (var i = 0; i < custVehicles.length; i++) {
    plateByVid[String(custVehicles[i].vehicle_id)] = String(custVehicles[i].number_plate || '');
  }

  var custWashes = washes
    .filter(function (w) { return String(w.customer_id) === cid; })
    .sort(function (a, b) { return String(b.washed_at || '').localeCompare(String(a.washed_at || '')); })
    .slice(0, 30)
    .map(function (w) {
      return {
        wash_id: String(w.wash_id),
        vehicle_id: String(w.vehicle_id),
        number_plate: plateByVid[String(w.vehicle_id)] || '',
        worker_id: String(w.worker_id || ''),
        washed_at: String(w.washed_at || ''),
        source: String(w.source || ''),
        photo_file_id: String(w.photo_file_id || ''),
        photo_state: photoState({ wash: w, retentionDays: retentionDays, today: today })
      };
    });

  var custInvoices = invoices
    .filter(function (inv) { return String(inv.customer_id) === cid; })
    .sort(function (a, b) { return String(b.month || '').localeCompare(String(a.month || '')); });

  var reversedIds = {};
  for (var p = 0; p < payments.length; p++) {
    var rid = String(payments[p].reverses_payment_id || '').trim();
    if (rid) reversedIds[rid] = true;
  }

  var custPayments = payments
    .filter(function (pay) { return String(pay.customer_id) === cid; })
    .sort(function (a, b) { return String(b.marked_at || '').localeCompare(String(a.marked_at || '')); })
    .map(function (pay) {
      var pid = String(pay.payment_id);
      return Object.assign({}, pay, {
        is_reversal: Boolean(String(pay.reverses_payment_id || '').trim()),
        is_reversed: Boolean(reversedIds[pid])
      });
    });

  return {
    vehicles: custVehicles,
    washes: custWashes,
    invoices: custInvoices,
    payments: custPayments
  };
}


// === ReportCore.js ===
/**
 * File: worker-api/core/ReportCore.js
 * Purpose: Pure customer report shaping, calendar, dues/paid_on, window scan, and stopped-customer access rules
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: Pure functions only, no Apps Script services, time passed in. Reuse BillingCore, DashboardCore.photoState, ManageCore.normalisePhone.
 * Money convention: All money values in shaped output are 2-decimal rupee numbers (computed via BillingCore toPaise/fromPaise).
 */

var REPORT_IST_OFFSET_MS = 330 * 60 * 1000;
var DEFAULT_WINDOW_MARGIN_MS = 3 * 24 * 60 * 60 * 1000;

function reportPad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

function reportParseTimestampMs_(val) {
  if (val === null || val === undefined || val === '') return NaN;
  if (val instanceof Date) return val.getTime();
  var s = String(val).trim();
  if (!s) return NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.parse(s + 'T00:00:00+05:30');
  }
  return Date.parse(s);
}

function reportIstParts_(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string') {
    var trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return { ymd: trimmed, hour: 0, minute: 0 };
    }
  }
  var ms = reportParseTimestampMs_(val);
  if (!isFinite(ms)) return null;
  var ist = new Date(ms + REPORT_IST_OFFSET_MS);
  var ymd = ist.getUTCFullYear() + '-' + reportPad2_(ist.getUTCMonth() + 1) + '-' + reportPad2_(ist.getUTCDate());
  return {
    ymd: ymd,
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes(),
    ms: ms
  };
}

function reportFormatTime12h_(hour, minute) {
  var ampm = hour >= 12 ? 'pm' : 'am';
  var h12 = hour % 12 || 12;
  return h12 + ':' + reportPad2_(minute) + ' ' + ampm;
}

function reportNormalizeYmd_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    var p = reportIstParts_(val);
    return p ? p.ymd : '';
  }
  var s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && s.indexOf('Z') === -1 && s.indexOf('GMT') === -1) {
    return s.slice(0, 10);
  }
  var parts = reportIstParts_(s);
  return parts ? parts.ymd : s.slice(0, 10);
}

function reportNormalizeMonth_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    var p = reportIstParts_(val);
    return p ? p.ymd.slice(0, 7) : '';
  }
  var s = String(val).trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  var ymd = reportNormalizeYmd_(s);
  return /^\d{4}-\d{2}/.test(ymd) ? ymd.slice(0, 7) : s;
}

function monthWindow(month, today) {
  var todayYmd = reportNormalizeYmd_(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    throw new Error('BAD_REQUEST: Invalid today date.');
  }
  var curMonth = todayYmd.slice(0, 7);
  var curY = parseInt(curMonth.slice(0, 4), 10);
  var curM = parseInt(curMonth.slice(5, 7), 10);
  var prevY = curM === 1 ? curY - 1 : curY;
  var prevM = curM === 1 ? 12 : curM - 1;
  var prevMonth = prevY + '-' + reportPad2_(prevM);

  var target = (month === undefined || month === null || String(month).trim() === '')
    ? curMonth
    : String(month).trim();

  if (!/^\d{4}-\d{2}$/.test(target)) {
    throw new Error('BAD_REQUEST: Month must be YYYY-MM.');
  }
  var tY = parseInt(target.slice(0, 4), 10);
  var tM = parseInt(target.slice(5, 7), 10);
  if (tM < 1 || tM > 12) {
    throw new Error('BAD_REQUEST: Invalid month.');
  }
  if (target !== curMonth && target !== prevMonth) {
    throw new Error('BAD_REQUEST: Only the current and previous month are available.');
  }

  var dim = daysInMonth(tY, tM);
  return {
    month: target,
    currentMonth: curMonth,
    prevMonth: prevMonth,
    isCurrentMonth: target === curMonth,
    daysInMonth: dim,
    startDate: target + '-01',
    endDate: target + '-' + reportPad2_(dim)
  };
}

function findWindowStartRow(washedAtColumn, windowStartIso, marginMs) {
  var col = washedAtColumn || [];
  var n = col.length;
  if (n === 0) {
    return { startIndex: 0, sheetRow: 2, rowCount: 0 };
  }
  var startMs = reportParseTimestampMs_(windowStartIso);
  var margin = typeof marginMs === 'number' ? marginMs : DEFAULT_WINDOW_MARGIN_MS;
  var cutoffMs = startMs - margin;

  var startIndex = n;
  var olderStreak = 0;
  for (var i = n - 1; i >= 0; i--) {
    var ms = reportParseTimestampMs_(col[i]);
    if (!isFinite(ms)) continue;
    if (ms >= cutoffMs) {
      startIndex = i;
      olderStreak = 0;
    } else {
      olderStreak++;
      if (olderStreak >= 50) {
        break;
      }
    }
  }
  return {
    startIndex: startIndex,
    sheetRow: startIndex + 2,
    rowCount: n - startIndex
  };
}

function buildCalendar(params) {
  var todayYmd = reportNormalizeYmd_(params.today);
  var win = monthWindow(params.month, todayYmd);
  var customer = params.customer || {};
  var cid = String(customer.customer_id || '');
  var startDate = reportNormalizeYmd_(customer.start_date);
  var endDate = reportNormalizeYmd_(customer.end_date);
  var loggingStartedOn = reportNormalizeYmd_(params.loggingStartedOn);
  var retentionDays = Number(params.retentionDays || 90);
  var washes = params.washes || [];

  var washesByVehDay = {};
  var vehHasWashInMonth = {};
  for (var i = 0; i < washes.length; i++) {
    var w = washes[i];
    if (!cid || String(w.customer_id) !== cid) continue;
    var parts = reportIstParts_(w.washed_at);
    if (!parts || parts.ymd.slice(0, 7) !== win.month) continue;
    var vid = String(w.vehicle_id || '');
    vehHasWashInMonth[vid] = true;
    var key = vid + '|' + parts.ymd;
    if (!washesByVehDay[key]) washesByVehDay[key] = [];
    var isLate = String(w.source || '').trim() === 'late';
    var pState = photoState({
      wash: {
        photo_deleted: w.photo_deleted,
        photo_file_id: w.photo_file_id,
        washed_at: parts.ymd
      },
      retentionDays: retentionDays,
      today: todayYmd
    });
    if (!String(w.photo_file_id || '').trim()) {
      pState = 'removed';
    }
    washesByVehDay[key].push({
      sortMs: isFinite(parts.ms) ? parts.ms : 0,
      wash_id: String(w.wash_id || ''),
      time_label: isLate ? null : reportFormatTime12h_(parts.hour, parts.minute),
      logged_late: isLate,
      photo: pState
    });
  }

  var custVehicles = (params.vehicles || []).filter(function (v) {
    if (!cid || String(v.customer_id) !== cid) return false;
    return String(v.active) === 'Y' || Boolean(vehHasWashInMonth[String(v.vehicle_id)]);
  });

  var calVehicles = custVehicles.map(function (v) {
    var vid = String(v.vehicle_id);
    var days = [];
    for (var d = 1; d <= win.daysInMonth; d++) {
      var ymd = win.month + '-' + reportPad2_(d);
      var rawWashes = washesByVehDay[vid + '|' + ymd] || [];
      var dayWashes = rawWashes.slice().sort(function (a, b) {
        return a.sortMs !== b.sortMs ? a.sortMs - b.sortMs : a.wash_id.localeCompare(b.wash_id);
      }).map(function (item) {
        return {
          wash_id: item.wash_id,
          time_label: item.time_label,
          logged_late: item.logged_late,
          photo: item.photo
        };
      });

      var state;
      if (dayWashes.length > 0) {
        state = 'washed';
      } else if ((startDate && ymd < startDate) || (endDate && ymd > endDate)) {
        state = 'not_active';
      } else if (ymd > todayYmd) {
        state = 'future';
      } else if (loggingStartedOn && ymd < loggingStartedOn) {
        state = 'not_recorded';
      } else {
        state = 'not_washed';
      }

      days.push({
        day: d,
        state: state,
        washes: dayWashes
      });
    }
    return {
      vehicle_id: vid,
      days: days
    };
  });

  return {
    month: win.month,
    days_in_month: win.daysInMonth,
    today_day: win.isCurrentMonth ? parseInt(todayYmd.slice(8, 10), 10) : null,
    vehicles: calVehicles
  };
}

function mapInvoiceLinesForCustomer_(lineItemsJson, plateByVid) {
  var parsed = null;
  try {
    parsed = typeof lineItemsJson === 'string' ? JSON.parse(lineItemsJson) : lineItemsJson;
  } catch (e) {
    parsed = null;
  }
  var rawLines = (parsed && Array.isArray(parsed.lines)) ? parsed.lines : [];
  return rawLines.map(function (ln) {
    var vids = Array.isArray(ln.vehicle_ids) ? ln.vehicle_ids : [];
    var plates = [];
    for (var i = 0; i < vids.length; i++) {
      var pl = plateByVid[String(vids[i])];
      if (pl) plates.push(pl);
    }
    var proratedNote = null;
    if (ln.prorated) {
      proratedNote = 'Pro-rated (' + Number(ln.active_days || 0) + ' of ' + Number(ln.days_in_month || 0) + ' days)';
    }
    return {
      label: String(ln.label || ln.plan_code || ''),
      plates: plates,
      amount: fromPaise(toPaise(ln.amount || 0)),
      prorated_note: proratedNote
    };
  });
}

function buildDues(params) {
  var customer = params.customer || {};
  var cid = String(customer.customer_id || '');
  var todayYmd = reportNormalizeYmd_(params.today);
  var vehicles = params.vehicles || [];

  var plateByVid = {};
  for (var v = 0; v < vehicles.length; v++) {
    if (cid && String(vehicles[v].customer_id) === cid) {
      plateByVid[String(vehicles[v].vehicle_id)] = String(vehicles[v].number_plate || '');
    }
  }

  var custInvoices = (params.invoices || [])
    .filter(function (inv) { return cid && String(inv.customer_id) === cid; })
    .map(function (inv) {
      return Object.assign({}, inv, { month: reportNormalizeMonth_(inv.month) });
    });

  var custPayments = (params.payments || [])
    .filter(function (p) { return cid && String(p.customer_id) === cid; });

  var trace = recomputeCustomerWithTrace(custInvoices, custPayments, todayYmd);
  var byRef = {};
  for (var i = 0; i < custInvoices.length; i++) {
    byRef[String(custInvoices[i].invoice_ref)] = custInvoices[i];
  }

  var totalBalancePaise = 0;
  var mapped = trace.invoices.map(function (rec) {
    var raw = byRef[rec.invoice_ref] || {};
    var balPaise = toPaise(rec.balance);
    if (balPaise > 0) totalBalancePaise += balPaise;
    var isPaidStatus = rec.status === 'Paid' || rec.status === 'Overpaid';
    return {
      invoice_ref: rec.invoice_ref,
      month: String(raw.month || ''),
      amount_due: fromPaise(toPaise(raw.amount_due || 0)),
      amount_received: rec.amount_received,
      balance: rec.balance,
      status: rec.status,
      days_overdue: rec.days_overdue,
      paid_on: isPaidStatus ? (trace.paidOnByRef[rec.invoice_ref] || null) : null,
      lines: mapInvoiceLinesForCustomer_(raw.line_items_json, plateByVid)
    };
  });

  var openInvoices = mapped
    .filter(function (inv) { return toPaise(inv.balance) > 0; })
    .sort(function (a, b) {
      var mCmp = String(a.month).localeCompare(String(b.month));
      return mCmp !== 0 ? mCmp : String(a.invoice_ref).localeCompare(String(b.invoice_ref));
    });

  var newestFirst = mapped
    .slice()
    .sort(function (a, b) {
      var mCmp = String(b.month).localeCompare(String(a.month));
      return mCmp !== 0 ? mCmp : String(b.invoice_ref).localeCompare(String(a.invoice_ref));
    });

  return {
    total_balance: fromPaise(totalBalancePaise),
    credit: fromPaise(trace.creditPaise),
    open_invoices: openInvoices,
    latest_invoice: newestFirst[0] || null,
    history: newestFirst.slice(0, 6)
  };
}

function safeReportPaise_(val) {
  if (val === null || val === undefined || val === '') return 0;
  try {
    return toPaise(val);
  } catch (e) {
    var n = Number(String(val).trim());
    return isFinite(n) ? Math.round(n * 100) : 0;
  }
}

function canViewReport(customer, invoices, today) {
  if (!customer) return false;
  var cid = String(customer.customer_id || '').trim();
  if (!cid) return false;
  if (String(customer.active) === 'Y') return true;

  var custInvs = (invoices || []).filter(function (inv) {
    return String(inv.customer_id) === cid;
  });
  for (var i = 0; i < custInvs.length; i++) {
    var balPaise = safeReportPaise_(custInvs[i].balance);
    if (balPaise > 0 || balPaise < 0 || String(custInvs[i].status) === 'Overpaid') {
      return true;
    }
  }

  var endYmd = reportNormalizeYmd_(customer.end_date);
  var todayYmd = reportNormalizeYmd_(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    return false;
  }
  var daysSinceEnd = Math.floor((Date.parse(todayYmd + 'T00:00:00Z') - Date.parse(endYmd + 'T00:00:00Z')) / 86400000);
  return daysSinceEnd <= 30;
}

function buildPayInfo(params) {
  var settings = params.settings || {};
  var totalBalance = Number(params.totalBalance || 0);
  var vpa = String(settings.owner_vpa || '').trim();
  var payeeName = String(settings.owner_name || settings.business_name || '').trim();
  if (totalBalance <= 0) {
    return null;
  }
  if (!vpa) {
    return {
      enabled: false,
      vpa: '',
      payee_name: payeeName
    };
  }
  return {
    enabled: true,
    vpa: vpa,
    payee_name: payeeName
  };
}

function buildWhatsappDigits(number, defaultCountryCode) {
  var cc = String(defaultCountryCode || '91').replace(/\D/g, '') || '91';
  var raw = String(number === null || number === undefined ? '' : number).trim();
  if (!raw) return '';
  try {
    var local10 = normalisePhone(raw, cc);
    return local10 ? (cc + local10) : '';
  } catch (e) {
    return '';
  }
}

function shapeReport(params) {
  var settings = params.settings || {};
  var customer = params.customer || {};
  var todayYmd = reportNormalizeYmd_(params.today);
  var retentionDays = Number(settings.photo_retention_days || 90);
  var billingDay = Number(settings.billing_day || 1);
  var loggingStartedOn = reportNormalizeYmd_(settings.logging_started_on);

  var calendar = buildCalendar({
    month: params.month,
    today: todayYmd,
    loggingStartedOn: loggingStartedOn,
    customer: customer,
    vehicles: params.vehicles || [],
    washes: params.washes || [],
    retentionDays: retentionDays
  });

  var shownIds = {};
  for (var i = 0; i < calendar.vehicles.length; i++) {
    shownIds[calendar.vehicles[i].vehicle_id] = true;
  }
  var cid = String(customer.customer_id || '').trim();
  var vehiclesOut = (params.vehicles || [])
    .filter(function (v) {
      return Boolean(cid) && String(v.customer_id) === cid && shownIds[String(v.vehicle_id)];
    })
    .map(function (v) {
      return {
        vehicle_id: String(v.vehicle_id),
        type: String(v.type || ''),
        number_plate: String(v.number_plate || ''),
        model: String(v.model || ''),
        colour: String(v.colour || '')
      };
    });

  var dues = buildDues({
    customer: customer,
    invoices: params.invoices || [],
    payments: params.payments || [],
    vehicles: params.vehicles || [],
    today: todayYmd
  });

  var pay = buildPayInfo({
    settings: settings,
    totalBalance: dues.total_balance
  });

  return {
    as_of: String(params.asOf || ''),
    business: {
      name: String(settings.business_name || ''),
      owner_name: String(settings.owner_name || '')
    },
    customer: {
      name: String(customer.name || '')
    },
    retention_days: retentionDays,
    billing_day: billingDay,
    logging_started_on: loggingStartedOn,
    vehicles: vehiclesOut,
    calendar: calendar,
    dues: dues,
    pay: pay,
    contact: {
      whatsapp_number_digits: buildWhatsappDigits(settings.whatsapp_number, settings.default_country_code)
    }
  };
}

/**
 * Pure formatter for read-only invoice preview from BillingCore.generateInvoices output (D-59).
 */
function buildInvoicePreviewFromRun(gen, customers, month) {
  var nameById = {};
  var custList = customers || [];
  for (var i = 0; i < custList.length; i++) {
    nameById[String(custList[i].customer_id)] = String(custList[i].name || '');
  }
  var totalPaise = 0;
  var rows = (gen && Array.isArray(gen.newInvoices) ? gen.newInvoices : []).map(function (inv) {
    var parsed = null;
    try {
      parsed = typeof inv.line_items_json === 'string' ? JSON.parse(inv.line_items_json) : inv.line_items_json;
    } catch (e) {
      parsed = null;
    }
    var lines = (parsed && Array.isArray(parsed.lines) ? parsed.lines : []).map(function (ln) {
      return {
        label: String(ln.label || ln.plan_code || ''),
        unit_price: Number(ln.unit_price || 0),
        amount: Number(ln.amount || 0),
        prorated: Boolean(ln.prorated)
      };
    });
    var flags = (parsed && Array.isArray(parsed.flags)) ? parsed.flags.slice() : [];
    var amt = Number(inv.amount_due || 0);
    totalPaise += toPaise(amt);
    return {
      customer_id: String(inv.customer_id || ''),
      name: nameById[String(inv.customer_id || '')] || String(inv.customer_id || ''),
      lines: lines,
      amount_due_indicative: fromPaise(toPaise(amt)),
      flags: flags
    };
  });
  return {
    month: String(month || ''),
    summary: gen && gen.summary ? gen.summary : {},
    totals: {
      expected_total: fromPaise(totalPaise),
      customer_count: rows.length
    },
    rows: rows,
    note: 'Preview only — nothing saved. Final unique paise are assigned when the invoice run happens.'
  };
}


// === WashCore.js ===
/**
 * File: worker-api/core/WashCore.js
 * Purpose: Pure wash-logging logic (IST day/yesterday, washId validation, D-15 washed_at, D-16 duplicate rules, today list)
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Pure functions only, no Apps Script services, so Node can test it. Time ("now") is always passed in.
 */

var IST_OFFSET_MS = 330 * 60 * 1000;
var MAX_FUTURE_MS = 5 * 60 * 1000;
var MAX_PAST_MS = 36 * 60 * 60 * 1000;

function toIstIso_(ms) {
  var d = new Date(ms + IST_OFFSET_MS);
  var y = d.getUTCFullYear();
  var m = String(d.getUTCMonth() + 1).padStart ? String(d.getUTCMonth() + 1).padStart(2, '0') : ('0' + (d.getUTCMonth() + 1)).slice(-2);
  var day = ('0' + d.getUTCDate()).slice(-2);
  var hh = ('0' + d.getUTCHours()).slice(-2);
  var mm = ('0' + d.getUTCMinutes()).slice(-2);
  var ss = ('0' + d.getUTCSeconds()).slice(-2);
  return y + '-' + m + '-' + day + 'T' + hh + ':' + mm + ':' + ss + '+05:30';
}

function istDay(dateMs) {
  return toIstIso_(dateMs).slice(0, 10);
}

function yesterdayIst(nowMs) {
  var today = istDay(nowMs);
  var utcMidnight = Date.parse(today + 'T00:00:00Z');
  var prev = new Date(utcMidnight - 86400000);
  return prev.toISOString().slice(0, 10);
}

function isValidWashId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id);
}

function resolveWashedAt(params) {
  var day = params.day === 'yesterday' ? 'yesterday' : 'today';
  var nowMs = typeof params.now === 'number' ? params.now : Date.parse(params.now);

  if (day === 'yesterday') {
    return {
      washedAt: yesterdayIst(nowMs) + 'T23:59:00+05:30',
      adjusted: false,
      source: 'late',
      dayIst: yesterdayIst(nowMs)
    };
  }

  var capMs = params.capturedAt ? Date.parse(String(params.capturedAt)) : NaN;
  if (!isFinite(capMs) || capMs > nowMs + MAX_FUTURE_MS || capMs < nowMs - MAX_PAST_MS) {
    return {
      washedAt: toIstIso_(nowMs),
      adjusted: true,
      source: 'app',
      dayIst: istDay(nowMs)
    };
  }

  return {
    washedAt: toIstIso_(capMs),
    adjusted: false,
    source: 'app',
    dayIst: istDay(capMs)
  };
}

function washRowIstDay_(washedAtVal) {
  var s = String(washedAtVal || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && s.indexOf('Z') === -1 && s.indexOf('GMT') === -1) {
    return s.slice(0, 10);
  }
  var ms = Date.parse(s);
  return isFinite(ms) ? istDay(ms) : s.slice(0, 10);
}

function decideDuplicate(params) {
  var existingWashes = params.existingWashes || [];
  var washId = String(params.washId || '');
  var vehicleId = String(params.vehicleId || '');
  var dayIstStr = String(params.dayIst || '');
  var confirmAgain = Boolean(params.confirmAgain);

  for (var i = 0; i < existingWashes.length; i++) {
    if (String(existingWashes[i].wash_id) === washId) {
      return { decision: 'DUPLICATE_ID', existing: existingWashes[i] };
    }
  }

  if (!confirmAgain) {
    for (var j = 0; j < existingWashes.length; j++) {
      var w = existingWashes[j];
      if (String(w.vehicle_id) === vehicleId && washRowIstDay_(w.washed_at) === dayIstStr) {
        return { decision: 'ALREADY_WASHED', existingWashedAt: String(w.washed_at) };
      }
    }
  }

  return { decision: 'NEW' };
}

function buildTodayList(params) {
  var vehicles = params.vehicles || [];
  var customers = params.customers || [];
  var washesToday = params.washesToday || [];
  var workerId = String(params.workerId || '');
  var dayIstStr = String(params.dayIst || '');

  var activeCustomerFirstName = {};
  for (var i = 0; i < customers.length; i++) {
    var c = customers[i];
    if (String(c.active) === 'Y') {
      var firstName = String(c.name || '').trim().split(/\s+/)[0] || '';
      activeCustomerFirstName[String(c.customer_id)] = firstName;
    }
  }

  var washedByVehicle = {};
  var myCount = 0;
  for (var j = 0; j < washesToday.length; j++) {
    var w = washesToday[j];
    if (washRowIstDay_(w.washed_at) !== dayIstStr) continue;
    var vid = String(w.vehicle_id);
    if (!washedByVehicle[vid] || String(w.washed_at) > washedByVehicle[vid]) {
      washedByVehicle[vid] = String(w.washed_at);
    }
    if (String(w.worker_id) === workerId) {
      myCount++;
    }
  }

  var unwashed = [];
  var washed = [];
  for (var k = 0; k < vehicles.length; k++) {
    var v = vehicles[k];
    var cid = String(v.customer_id);
    if (String(v.active) !== 'Y' || !Object.prototype.hasOwnProperty.call(activeCustomerFirstName, cid)) {
      continue;
    }
    var plate = String(v.number_plate || '');
    var isWashed = Object.prototype.hasOwnProperty.call(washedByVehicle, String(v.vehicle_id));
    var item = {
      vehicle_id: String(v.vehicle_id),
      type: String(v.type),
      plate_last4: plate.slice(-4),
      customer_display_name: activeCustomerFirstName[cid],
      washed: isWashed,
      washed_at: isWashed ? washedByVehicle[String(v.vehicle_id)] : ''
    };
    if (isWashed) {
      washed.push(item);
    } else {
      unwashed.push(item);
    }
  }

  return {
    vehicles: unwashed.concat(washed),
    my_count: myCount
  };
}

function validateLogWash(input) {
  if (!input || !isValidWashId(String(input.washId || ''))) {
    throw new Error('BAD_REQUEST: washId must be 16-64 chars (A-Za-z0-9_-).');
  }
  if (!String(input.vehicleId || '').trim()) {
    throw new Error('BAD_REQUEST: vehicleId is required.');
  }
  if (!String(input.photoBase64 || '').trim()) {
    throw new Error('BAD_REQUEST: photoBase64 is required.');
  }
  var day = input.day === undefined ? 'today' : String(input.day);
  if (day !== 'today' && day !== 'yesterday') {
    throw new Error('BAD_REQUEST: day must be "today" or "yesterday".');
  }
  return {
    washId: String(input.washId),
    vehicleId: String(input.vehicleId).trim(),
    photoBase64: String(input.photoBase64).trim(),
    capturedAt: input.capturedAt ? String(input.capturedAt) : '',
    day: day,
    confirmAgain: Boolean(input.confirmAgain)
  };
}


// === ImportCore.js ===
/**
 * File: worker-api/core/ImportCore.js
 * Purpose: Pure CSV import validation/grouping/keying, welcome template, and first_billing_month guard (D-43, D-44, D-45)
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Pure functions only, no Apps Script services, time passed in. Reuse ManageCore & AuthCore.
 */

var IMPORT_MAX_ROWS = 700;
var IMPORT_MAX_BYTES = 300 * 1024;
var IMPORT_MAX_VEHICLES_PER_CUST = 10;
var IMPORT_COLUMNS = [
  'customer_ref', 'name', 'phone', 'flat_or_address', 'plan_code',
  'custom_price', 'start_date', 'end_date', 'notes',
  'vehicle_type', 'number_plate', 'model', 'colour'
];
var IMPORT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function importPad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

function parseImportDate(raw) {
  var s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!s) throw new Error('BAD_REQUEST: Date is required.');

  var y, m, d;
  var isoM = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  var dmyM = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(s);
  if (isoM) {
    y = parseInt(isoM[1], 10);
    m = parseInt(isoM[2], 10);
    d = parseInt(isoM[3], 10);
  } else if (dmyM) {
    d = parseInt(dmyM[1], 10);
    m = parseInt(dmyM[2], 10);
    y = parseInt(dmyM[3], 10);
  } else {
    throw new Error('BAD_REQUEST: Invalid date "' + s + '" (expected YYYY-MM-DD, DD/MM/YYYY, or DD-MM-YYYY).');
  }

  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
    throw new Error('BAD_REQUEST: Impossible calendar date "' + s + '".');
  }
  return y + '-' + importPad2_(m) + '-' + importPad2_(d);
}

function formatImportDateLabel(ymd) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!m) return String(ymd || '');
  var d = parseInt(m[3], 10);
  var idx = parseInt(m[2], 10) - 1;
  return d + ' ' + (IMPORT_MONTH_NAMES[idx] || m[2]) + ' ' + m[1];
}

function isMonthBeforeFirstBilling(monthStr, firstBillingMonth) {
  var fb = String(firstBillingMonth || '').trim();
  if (!fb) return false;
  return String(monthStr || '').trim() < fb;
}

function buildWelcomeMessage(params) {
  var tpl = String((params && params.template) || '').trim() || DEFAULT_WELCOME_TEMPLATE;
  validateWelcomeTemplate(tpl);
  var fields = (params && params.fields) || {};
  return tpl.replace(/\{([a-z_]+)\}/g, function (m, k) {
    return Object.prototype.hasOwnProperty.call(fields, k) ? String(fields[k]) : m;
  });
}

function computeImportKey(canonicalData, sha256HexFn) {
  var json = JSON.stringify(canonicalData);
  if (typeof sha256HexFn === 'function') {
    return sha256HexFn(json);
  }
  return bytesToHex_(sha256Bytes_(utf8Bytes_(json)));
}

function buildImportAuditDetail(importKey, counts) {
  return JSON.stringify({
    importKey: String(importKey || ''),
    customers: Number((counts && counts.customers) || 0),
    vehicles: Number((counts && counts.vehicles) || 0)
  });
}

function normaliseImportFieldForConflict_(field, val, countryCode) {
  var s = String(val === null || val === undefined ? '' : val).trim();
  if (!s) return '';
  if (field === 'phone') {
    try { return normalisePhone(s, countryCode); } catch (e) { return s; }
  }
  if (field === 'plan_code') return s.toUpperCase();
  if (field === 'start_date' || field === 'end_date') {
    try { return parseImportDate(s); } catch (e2) { return s; }
  }
  return s;
}

function validateImportBatch(params) {
  var rows = params.rows || [];
  var plans = params.plans || [];
  var existingCustomers = params.existingCustomers || [];
  var existingVehicles = params.existingVehicles || [];
  var settings = params.settings || {};
  var cc = String(settings.default_country_code || '91');
  var todayYmd = String(params.today || '').trim();
  var defaultStartRaw = String(params.defaultStartDate || '').trim();

  var errors = [];
  var warnings = [];

  if (!Array.isArray(rows) || rows.length === 0) {
    errors.push({ row: 0, field: 'file', message: 'CSV has no rows to import.' });
    return { importKey: '', counts: { rows: 0, customers: 0, vehicles: 0 }, errors: errors, warnings: warnings, preview: [], groups: [] };
  }
  if (rows.length > IMPORT_MAX_ROWS) {
    errors.push({ row: 0, field: 'file', message: 'CSV has ' + rows.length + ' rows (max ' + IMPORT_MAX_ROWS + ').' });
    return { importKey: '', counts: { rows: rows.length, customers: 0, vehicles: 0 }, errors: errors, warnings: warnings, preview: [], groups: [] };
  }
  if (JSON.stringify(rows).length > IMPORT_MAX_BYTES) {
    errors.push({ row: 0, field: 'file', message: 'Import payload exceeds 300 KB limit.' });
    return { importKey: '', counts: { rows: rows.length, customers: 0, vehicles: 0 }, errors: errors, warnings: warnings, preview: [], groups: [] };
  }

  var defaultStartYmd = '';
  if (defaultStartRaw) {
    try {
      defaultStartYmd = parseImportDate(defaultStartRaw);
    } catch (eDef) {
      errors.push({ row: 0, field: 'defaultStartDate', message: eDef.message.replace(/^BAD_REQUEST:\s*/, '') });
    }
  }

  var existingNamePhone = {};
  for (var ec = 0; ec < existingCustomers.length; ec++) {
    var c0 = existingCustomers[ec];
    var npKey = String(c0.name || '').trim().toLowerCase() + '|' + String(c0.phone || '').trim();
    if (String(c0.phone || '').trim()) {
      existingNamePhone[npKey] = true;
    }
  }

  var planLabelByCode = {};
  for (var pl = 0; pl < plans.length; pl++) {
    planLabelByCode[String(plans[pl].plan_code)] = String(plans[pl].label || plans[pl].plan_code);
  }

  var custFields = ['name', 'phone', 'flat_or_address', 'plan_code', 'custom_price', 'start_date', 'end_date', 'notes'];
  var groups = [];
  var groupByRef = {};

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    var rowNum = r._rowNumber !== undefined ? Number(r._rowNumber) : (i + 2);
    var ref = String(r.customer_ref || '').trim();

    if (ref && groupByRef[ref]) {
      var grp = groupByRef[ref];
      grp.items.push({ rowNum: rowNum, raw: r });
      for (var f = 0; f < custFields.length; f++) {
        var fn = custFields[f];
        var vNew = normaliseImportFieldForConflict_(fn, r[fn], cc);
        var vFirst = normaliseImportFieldForConflict_(fn, grp.firstRaw[fn], cc);
        if (vNew && vNew !== vFirst) {
          errors.push({ row: rowNum, field: fn, message: 'Conflicting ' + fn + ' for customer_ref ' + ref + '.' });
        }
      }
    } else {
      var newGrp = { ref: ref, firstRowNum: rowNum, firstRaw: r, items: [{ rowNum: rowNum, raw: r }] };
      groups.push(newGrp);
      if (ref) groupByRef[ref] = newGrp;
    }
  }

  var allVehSoFar = existingVehicles.slice();
  var validatedGroups = [];
  var preview = [];
  var canonicalGroups = [];

  for (var g = 0; g < groups.length; g++) {
    var group = groups[g];
    if (group.items.length > IMPORT_MAX_VEHICLES_PER_CUST) {
      errors.push({
        row: group.items[IMPORT_MAX_VEHICLES_PER_CUST].rowNum,
        field: 'customer_ref',
        message: 'Customer exceeds max ' + IMPORT_MAX_VEHICLES_PER_CUST + ' vehicles.'
      });
    }

    var fr = group.firstRaw;
    var startYmd = '';
    if (String(fr.start_date || '').trim()) {
      try {
        startYmd = parseImportDate(fr.start_date);
      } catch (eStart) {
        errors.push({ row: group.firstRowNum, field: 'start_date', message: eStart.message.replace(/^BAD_REQUEST:\s*/, '') });
      }
    } else if (defaultStartYmd) {
      startYmd = defaultStartYmd;
    } else {
      errors.push({ row: group.firstRowNum, field: 'start_date', message: 'start_date is blank and no default start date was provided.' });
    }

    var endYmd = '';
    if (String(fr.end_date || '').trim()) {
      try {
        endYmd = parseImportDate(fr.end_date);
      } catch (eEnd) {
        errors.push({ row: group.firstRowNum, field: 'end_date', message: eEnd.message.replace(/^BAD_REQUEST:\s*/, '') });
      }
    }

    var validCust = null;
    if (startYmd) {
      try {
        validCust = validateCustomerInput({
          name: fr.name,
          phone: fr.phone,
          flat_or_address: fr.flat_or_address,
          plan_code: String(fr.plan_code || '').trim().toUpperCase(),
          custom_price: fr.custom_price,
          start_date: startYmd,
          end_date: endYmd,
          active: 'Y',
          notes: fr.notes
        }, plans, cc);
      } catch (eCust) {
        var cMsg = eCust.message.replace(/^BAD_REQUEST:\s*/, '');
        var cField = 'customer';
        if (/name/i.test(cMsg)) cField = 'name';
        else if (/phone/i.test(cMsg)) cField = 'phone';
        else if (/plan/i.test(cMsg)) cField = 'plan_code';
        else if (/custom_price/i.test(cMsg)) cField = 'custom_price';
        else if (/end_date/i.test(cMsg)) cField = 'end_date';
        else if (/start_date/i.test(cMsg)) cField = 'start_date';
        errors.push({ row: group.firstRowNum, field: cField, message: cMsg });
      }
    }

    if (validCust) {
      if (!validCust.phone) {
        warnings.push({ row: group.firstRowNum, field: 'phone', message: 'Missing phone number.' });
      } else if (existingNamePhone[validCust.name.toLowerCase() + '|' + validCust.phone]) {
        warnings.push({ row: group.firstRowNum, field: 'name', message: 'Existing customer has the same name and phone.' });
      }
      if (todayYmd && validCust.start_date > todayYmd) {
        warnings.push({ row: group.firstRowNum, field: 'start_date', message: 'Start date is in the future.' });
      }
    }

    var validVehs = [];
    for (var vi = 0; vi < group.items.length; vi++) {
      var item = group.items[vi];
      var vr = item.raw;
      try {
        var vv = validateVehicleInput({
          type: String(vr.vehicle_type || '').trim().toLowerCase(),
          number_plate: vr.number_plate,
          model: vr.model,
          colour: vr.colour
        }, allVehSoFar, existingCustomers);
        validVehs.push(vv);
        allVehSoFar.push({
          number_plate: vv.number_plate,
          customer_id: 'IMPORT:' + (validCust ? validCust.name : ('Row ' + group.firstRowNum))
        });
      } catch (eVeh) {
        var vMsg = eVeh.message.replace(/^BAD_REQUEST:\s*/, '');
        var vField = /plate/i.test(vMsg) ? 'number_plate' : (/type/i.test(vMsg) ? 'vehicle_type' : 'vehicle');
        errors.push({ row: item.rowNum, field: vField, message: vMsg });
      }
    }

    if (validCust) {
      validatedGroups.push({ customer: validCust, vehicles: validVehs });
      canonicalGroups.push({
        ref: group.ref,
        customer: validCust,
        vehicles: validVehs
      });
      preview.push({
        row: group.firstRowNum,
        customer: validCust.name,
        phone: validCust.phone,
        vehicles: validVehs.map(function (x) { return x.number_plate + ' (' + x.type + ')'; }),
        plan: planLabelByCode[validCust.plan_code] || validCust.plan_code,
        price_note: validCust.custom_price !== '' ? ('Custom ₹' + Number(validCust.custom_price).toFixed(2)) : 'Plan price',
        start_date: validCust.start_date,
        start_label: formatImportDateLabel(validCust.start_date)
      });
    }
  }

  var importKey = computeImportKey({
    defaultStartDate: defaultStartYmd,
    groups: canonicalGroups
  }, params.sha256HexFn);

  return {
    importKey: importKey,
    counts: {
      rows: rows.length,
      customers: validatedGroups.length,
      vehicles: validatedGroups.reduce(function (acc, grp) { return acc + grp.vehicles.length; }, 0)
    },
    errors: errors,
    warnings: warnings,
    preview: preview,
    groups: validatedGroups
  };
}


// === PilotCore.js ===
/**
 * File: worker-api/core/PilotCore.js
 * Purpose: Pure daily pilot wash summary (counts and IDs only, zero PII) (D-60)
 * Owning phase: Phase 7 (v0.0.8)
 * Rule: Pure functions only, no Apps Script services, time passed in via todayYmd.
 */

function pilotAddDaysYmd_(ymd, deltaDays) {
  var parts = String(ymd || '').split('-');
  var dt = new Date(Date.UTC(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10) + deltaDays));
  var m = dt.getUTCMonth() + 1;
  var d = dt.getUTCDate();
  return dt.getUTCFullYear() + '-' + (m < 10 ? '0' + m : String(m)) + '-' + (d < 10 ? '0' + d : String(d));
}

function clampPilotDays_(raw) {
  var n = parseInt(raw, 10);
  if (!isFinite(n) || n < 1) return 7;
  if (n > 31) return 31;
  return n;
}

function buildPilotSummary(params) {
  var p = params || {};
  var daysCount = clampPilotDays_(p.days === undefined || p.days === null || p.days === '' ? 7 : p.days);
  var todayYmd = reportNormalizeYmd_(p.todayYmd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) {
    throw new Error('BAD_REQUEST: Valid todayYmd is required.');
  }

  var customers = p.customers || [];
  var custById = {};
  for (var c = 0; c < customers.length; c++) {
    var cu = customers[c];
    var cid = String(cu.customer_id || '').trim();
    if (!cid) continue;
    custById[cid] = {
      start_date: reportNormalizeYmd_(cu.start_date),
      end_date: reportNormalizeYmd_(cu.end_date)
    };
  }

  var vehicles = (p.vehicles || []).map(function (v) {
    return {
      vehicle_id: String(v.vehicle_id || '').trim(),
      customer_id: String(v.customer_id || '').trim(),
      active: String(v.active || '').trim()
    };
  });

  var washesByDay = {};
  var washes = p.washes || [];
  for (var w = 0; w < washes.length; w++) {
    var wash = washes[w];
    var parts = reportIstParts_(wash.washed_at);
    if (!parts || !parts.ymd) continue;
    if (!washesByDay[parts.ymd]) washesByDay[parts.ymd] = [];
    washesByDay[parts.ymd].push({
      vehicle_id: String(wash.vehicle_id || '').trim(),
      worker_id: String(wash.worker_id || '').trim(),
      source: String(wash.source || '').trim(),
      photo_file_id: String(wash.photo_file_id || '').trim()
    });
  }

  var startYmd = pilotAddDaysYmd_(todayYmd, -(daysCount - 1));
  var dayRows = [];
  var lastCompleteDay = pilotAddDaysYmd_(todayYmd, -1);
  var missedIds = [];
  var missedTotal = 0;

  for (var offset = 0; offset < daysCount; offset++) {
    var day = pilotAddDaysYmd_(startYmd, offset);
    var eligibleIds = [];
    var eligibleSet = {};
    for (var vi = 0; vi < vehicles.length; vi++) {
      var veh = vehicles[vi];
      if (!veh.vehicle_id || veh.active !== 'Y') continue;
      var cust = custById[veh.customer_id];
      if (!cust) continue;
      if (cust.start_date && day < cust.start_date) continue;
      if (cust.end_date && day > cust.end_date) continue;
      eligibleIds.push(veh.vehicle_id);
      eligibleSet[veh.vehicle_id] = true;
    }

    var list = washesByDay[day] || [];
    var vehSeen = {};
    var activeWashed = {};
    var byWorker = {};
    var lateCount = 0;
    var washAgainCount = 0;
    var blankPhotoCount = 0;

    for (var wi = 0; wi < list.length; wi++) {
      var item = list[wi];
      if (item.vehicle_id) {
        if (Object.prototype.hasOwnProperty.call(vehSeen, item.vehicle_id)) {
          washAgainCount += 1;
        } else {
          vehSeen[item.vehicle_id] = true;
        }
        if (Object.prototype.hasOwnProperty.call(eligibleSet, item.vehicle_id)) {
          activeWashed[item.vehicle_id] = true;
        }
      }
      var wid = item.worker_id || 'UNKNOWN';
      byWorker[wid] = (byWorker[wid] || 0) + 1;
      if (item.source === 'late') lateCount += 1;
      if (!item.photo_file_id) blankPhotoCount += 1;
    }

    var activeCount = eligibleIds.length;
    var activeWashedCount = Object.keys(activeWashed).length;
    var coveragePct = activeCount > 0 ? Math.round((activeWashedCount / activeCount) * 1000) / 10 : 0;

    dayRows.push({
      day: day,
      total_washes: list.length,
      distinct_vehicles: Object.keys(vehSeen).length,
      active_vehicles: activeCount,
      coverage_percent: coveragePct,
      washes_by_worker: byWorker,
      late_log_count: lateCount,
      wash_again_count: washAgainCount,
      blank_photo_count: blankPhotoCount
    });

    if (day === lastCompleteDay) {
      for (var mi = 0; mi < eligibleIds.length; mi++) {
        var eid = eligibleIds[mi];
        if (!Object.prototype.hasOwnProperty.call(vehSeen, eid)) {
          missedTotal += 1;
          if (missedIds.length < 50) {
            missedIds.push(eid);
          }
        }
      }
    }
  }

  return {
    start_day: startYmd,
    today: todayYmd,
    days_requested: daysCount,
    days: dayRows,
    last_complete_day: lastCompleteDay,
    missed_vehicle_total: missedTotal,
    missed_vehicle_ids: missedIds
  };
}


// === RetentionCore.js ===
/**
 * File: worker-api/core/RetentionCore.js
 * Purpose: Pure photo retention candidate selection, cursor math, backup pruning, staleness, windowed schedule, and DPDP erasure planning
 * Owning phase: Phase 6a (v0.0.7-a)
 * Rule: Pure functions only, no Apps Script services, time passed in. Reuse photoState, BillingCore, ReportCore, ManageCore.
 */

var BACKUP_NAME_RE = /^CarWash-backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})$/;
var BACKUP_STALE_MS = 10 * 86400000;
var CLEANUP_STALE_MS = 3 * 86400000;

function widenWindowPlan() {
  return [45, 120, 400];
}

function isRowSettled(row) {
  if (!row) return true;
  return String(row.photo_deleted) === 'Y' || !String(row.photo_file_id || '').trim();
}

function advanceCursor(settledFlags, currentCursor) {
  var cursor = Number(currentCursor || 2);
  var flags = settledFlags || [];
  var advance = 0;
  for (var i = 0; i < flags.length; i++) {
    if (!flags[i]) break;
    advance++;
  }
  return cursor + advance;
}

function validateCursor(cursor, lastRow, prevRowSettled) {
  var c = parseInt(cursor, 10);
  var last = parseInt(lastRow, 10);
  if (!isFinite(c) || c < 2) return 2;
  if (!isFinite(last) || last < 2 || c > last + 1) return 2;
  if (c > 2 && !prevRowSettled) return 2;
  return c;
}

function selectCleanupCandidates(params) {
  var rows = params.rows || [];
  var cursor = Number(params.cursor || 2);
  var todayYmd = reportNormalizeYmd_(params.today);
  var retentionDays = Number(params.retentionDays || 90);
  var marginDays = params.marginDays !== undefined ? Number(params.marginDays) : 3;

  var stopAfterYmd = addDaysYmd_(todayYmd, -retentionDays + marginDays);
  var candidateRowNumbers = [];
  var candidates = [];
  var settledFlags = [];
  var scannedUpTo = cursor - 1;
  var stoppedEarly = false;

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var rowNum = r.rowNumber !== undefined ? Number(r.rowNumber) : (cursor + i);
    var washedYmd = reportNormalizeYmd_(r.washed_at);

    if (washedYmd && /^\d{4}-\d{2}-\d{2}$/.test(washedYmd) && washedYmd > stopAfterYmd) {
      stoppedEarly = true;
      break;
    }

    scannedUpTo = rowNum;
    settledFlags.push(isRowSettled(r));

    var fileId = String(r.photo_file_id || '').trim();
    if (String(r.photo_deleted) !== 'Y' && fileId) {
      var pState = photoState({
        wash: {
          washed_at: washedYmd,
          photo_file_id: fileId,
          photo_deleted: r.photo_deleted
        },
        retentionDays: retentionDays,
        today: todayYmd
      });
      if (pState === 'removed') {
        candidateRowNumbers.push(rowNum);
        candidates.push({
          rowNumber: rowNum,
          photo_file_id: fileId,
          washed_at: washedYmd
        });
      }
    }
  }

  return {
    candidateRowNumbers: candidateRowNumbers,
    candidates: candidates,
    newCursor: advanceCursor(settledFlags, cursor),
    scannedUpTo: scannedUpTo,
    stoppedEarly: stoppedEarly
  };
}

function parseBackupTimestamp_(name) {
  var m = BACKUP_NAME_RE.exec(String(name || '').trim());
  if (!m) return null;
  var y = parseInt(m[1], 10);
  var mo = parseInt(m[2], 10);
  var d = parseInt(m[3], 10);
  var hh = parseInt(m[4], 10);
  var mm = parseInt(m[5], 10);
  var ss = parseInt(m[6], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  if (hh > 23 || mm > 59 || ss > 59) return null;
  return m[1] + m[2] + m[3] + m[4] + m[5] + m[6];
}

function pruneBackups(files, keep) {
  var parsedKeep = parseInt(keep, 10);
  var keepCount = Math.max(1, isNaN(parsedKeep) ? 8 : parsedKeep);
  var matching = [];
  var ignored = [];
  for (var i = 0; i < (files || []).length; i++) {
    var f = files[i];
    var tsKey = parseBackupTimestamp_(f && f.name);
    if (tsKey) {
      matching.push({ file: f, tsKey: tsKey });
    } else {
      ignored.push(f);
    }
  }

  matching.sort(function (a, b) {
    if (b.tsKey !== a.tsKey) return b.tsKey.localeCompare(a.tsKey);
    return String(a.file.id || '').localeCompare(String(b.file.id || ''));
  });

  var toKeep = matching.slice(0, keepCount).map(function (x) { return x.file; });
  var toTrash = matching.slice(keepCount).map(function (x) { return x.file; });
  return {
    toKeep: toKeep,
    toTrash: toTrash,
    ignored: ignored
  };
}

function parseIsoOrIstMs_(ts) {
  if (!ts) return NaN;
  if (ts instanceof Date) return ts.getTime();
  var s = String(ts).trim();
  if (!s) return NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} IST$/.test(s)) {
    return Date.parse(s.slice(0, 10) + 'T' + s.slice(11, 19) + '+05:30');
  }
  return Date.parse(s);
}

function backupStale(lastBackupAt, nowMs) {
  var ms = parseIsoOrIstMs_(lastBackupAt);
  if (!isFinite(ms)) return true;
  var now = typeof nowMs === 'number' ? nowMs : Date.parse(nowMs);
  return (now - ms) > BACKUP_STALE_MS;
}

function cleanupStale(lastCleanupAt, nowMs) {
  var ms = parseIsoOrIstMs_(lastCleanupAt);
  if (!isFinite(ms)) return true;
  var now = typeof nowMs === 'number' ? nowMs : Date.parse(nowMs);
  return (now - ms) > CLEANUP_STALE_MS;
}

function confirmTextMatches(customerId, confirmStr) {
  var cid = String(customerId || '').trim();
  if (!cid) return false;
  return String(confirmStr || '').trim() === ('ERASE ' + cid);
}

function buildErasePlan(params) {
  var customer = params.customer || {};
  var cid = String(customer.customer_id || '').trim();
  var custName = String(customer.name || '').trim();
  var custVehicles = (params.vehicles || []).filter(function (v) { return String(v.customer_id) === cid; });
  var vehicleIds = custVehicles.map(function (v) { return String(v.vehicle_id); });
  var plates = custVehicles.map(function (v) { return String(v.number_plate || '').trim(); }).filter(Boolean);

  var custWashes = (params.washes || []).filter(function (w) { return String(w.customer_id) === cid; });
  var washIds = custWashes.map(function (w) { return String(w.wash_id); });
  var washPhotoFileIds = [];
  for (var i = 0; i < custWashes.length; i++) {
    var fid = String(custWashes[i].photo_file_id || '').trim();
    if (fid && String(custWashes[i].photo_deleted) !== 'Y') {
      washPhotoFileIds.push(fid);
    }
  }

  var custFollowups = (params.followups || []).filter(function (f) { return String(f.customer_id) === cid; });
  var targetSet = {};
  if (cid) targetSet[cid] = true;
  for (var v = 0; v < vehicleIds.length; v++) {
    targetSet[vehicleIds[v]] = true;
  }
  var custAuditCount = 0;
  var auditRows = params.auditRows || [];
  for (var a = 0; a < auditRows.length; a++) {
    if (targetSet[String(auditRows[a].target || '')]) {
      custAuditCount++;
    }
  }

  var custInvoices = (params.invoices || []).filter(function (inv) { return String(inv.customer_id) === cid; });
  var openBalancePaise = 0;
  var creditPaise = 0;
  var retainedInvPiiCount = 0;
  var piiTerms = (custName ? [custName.toLowerCase()] : []).concat(plates.map(function (p) { return p.toLowerCase(); }));

  function containsPii(text) {
    var lower = String(text || '').toLowerCase();
    for (var t = 0; t < piiTerms.length; t++) {
      if (piiTerms[t] && lower.indexOf(piiTerms[t]) !== -1) return true;
    }
    return false;
  }

  for (var j = 0; j < custInvoices.length; j++) {
    var balPaise = safeReportPaise_(custInvoices[j].balance);
    if (balPaise > 0) openBalancePaise += balPaise;
    else if (balPaise < 0) creditPaise += (-balPaise);
    if (containsPii(custInvoices[j].line_items_json)) {
      retainedInvPiiCount++;
    }
  }

  var custPayments = (params.payments || []).filter(function (p) { return String(p.customer_id) === cid; });
  var paymentScreenshotFileIds = [];
  var retainedPayPiiCount = 0;
  for (var k = 0; k < custPayments.length; k++) {
    var sfid = String(custPayments[k].screenshot_file_id || '').trim();
    if (sfid) paymentScreenshotFileIds.push(sfid);
    if (containsPii(custPayments[k].reason) || containsPii(custPayments[k].utr)) {
      retainedPayPiiCount++;
    }
  }

  return {
    customer_id: cid,
    active: String(customer.active || ''),
    open_balance_paise: openBalancePaise,
    credit_paise: creditPaise,
    vehicle_ids: vehicleIds,
    wash_ids: washIds,
    wash_photo_file_ids: washPhotoFileIds,
    payment_screenshot_file_ids: paymentScreenshotFileIds,
    counts: {
      vehicles: vehicleIds.length,
      washes_total: custWashes.length,
      washes_with_photo: washPhotoFileIds.length,
      payment_screenshots: paymentScreenshotFileIds.length,
      followups: custFollowups.length,
      audit_rows: custAuditCount,
      retained_invoices: custInvoices.length,
      retained_payments: custPayments.length,
      retained_invoices_with_pii: retainedInvPiiCount,
      retained_payments_with_pii: retainedPayPiiCount
    }
  };
}


export {
  isWeakPin,
  pickStrongWorkerPin,
  validateApiAction,
  sanitizePayloadObject,
  toPaise,
  fromPaise,
  daysInMonth,
  roundToNearestTenHalfUp,
  activeDaysInMonth,
  isEligible,
  buildLines,
  generateInvoices,
  recomputeCustomer,
  recomputeCustomerWithTrace,
  validatePayment,
  buildReversal,
  normalisePhone,
  normalisePlate,
  nextId,
  validateCustomerInput,
  validateVehicleInput,
  validatePlanInput,
  validateVpa,
  maskVpa,
  validateSettingsPatch,
  buildReminderMessage,
  deriveFollowups,
  reminderDue,
  rangeWashCounts,
  buildCsv,
  DEFAULT_REMINDER_TEMPLATE,
  DEFAULT_WELCOME_TEMPLATE,
  computeHome,
  buildDuesRows,
  filterAndSortDues,
  photoState,
  summariseCustomer,
  monthWindow,
  findWindowStartRow,
  buildCalendar,
  canViewReport,
  shapeReport,
  buildInvoicePreviewFromRun,
  istDay,
  yesterdayIst,
  isValidWashId,
  resolveWashedAt,
  decideDuplicate,
  buildTodayList,
  validateLogWash,
  parseImportDate,
  validateImportBatch,
  buildWelcomeMessage,
  isMonthBeforeFirstBilling,
  buildPilotSummary,
  ROLE_PERMISSIONS,
  isRoleAllowed,
  validateWorkerInput,
  canEditStartDate,
  latestReminder,
  backupStale,
  cleanupStale,
  buildImportAuditDetail,
  addDaysYmd_
};
