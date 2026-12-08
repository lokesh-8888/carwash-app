/**
 * File: apps-script/Auth.gs
 * Purpose: Login, session verification, lockout enforcement, and credential management using AuthCore
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Enforce S-10, S-12, S-14, S-15, N-8; never reveal whether a username exists.
 */

var CACHE_LOCK_TTL_SEC = 900;

function uuidRandomBytes_(n) {
  var bytes = [];
  while (bytes.length < n) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    for (var i = 0; i < hex.length && bytes.length < n; i += 2) {
      bytes.push(parseInt(hex.slice(i, i + 2), 16));
    }
  }
  return bytes;
}

function getLockState_(key) {
  var raw = CacheService.getScriptCache().get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function putLockState_(key, state) {
  CacheService.getScriptCache().put(key, JSON.stringify(state), CACHE_LOCK_TTL_SEC);
}

function checkLoginLockout_(deviceId, accountKey) {
  var now = Date.now();
  var devState = getLockState_('lock_dev_' + deviceId);
  var acctState = getLockState_('lock_acct_' + accountKey);
  if (isLockedOut(devState, now) || isLockedOut(acctState, now)) {
    throw new AppError_('LOCKED', 'Too many wrong attempts. Try again after 15 minutes.', false);
  }
}

function recordLoginFailure_(deviceId, accountKey) {
  var now = Date.now();
  var devKey = 'lock_dev_' + deviceId;
  var acctKey = 'lock_acct_' + accountKey;
  var nextDev = recordAuthFailure(getLockState_(devKey), now, DEVICE_MAX_FAILURES, LOCKOUT_WINDOW_MS);
  var nextAcct = recordAuthFailure(getLockState_(acctKey), now, ACCOUNT_MAX_FAILURES, LOCKOUT_WINDOW_MS);
  putLockState_(devKey, nextDev);
  putLockState_(acctKey, nextAcct);
}

function clearDeviceLock_(deviceId) {
  CacheService.getScriptCache().remove('lock_dev_' + deviceId);
}

function requireSecrets_() {
  var salt = getScriptProp('SALT');
  var signingSecret = getScriptProp('SIGNING_SECRET');
  if (!salt || !signingSecret) {
    throw new AppError_('SERVER_ERROR', 'Auth secrets not initialized. Run setup() first.', false);
  }
  return { salt: salt, signingSecret: signingSecret };
}

function loginWorker(payload) {
  var name = String(payload.name || '').trim();
  var pin = String(payload.pin || '').trim();
  var deviceId = String(payload.deviceId || '').trim();
  if (!name || !pin || !deviceId) {
    throw new AppError_('BAD_REQUEST', 'Name, PIN, and deviceId are required.', false);
  }

  var accountKey = 'worker_' + name.toLowerCase();
  checkLoginLockout_(deviceId, accountKey);

  var secrets = requireSecrets_();
  var workers = readTable('Workers');
  var matched = null;
  for (var i = 0; i < workers.length; i++) {
    var w = workers[i];
    if (String(w.name).trim().toLowerCase() === name.toLowerCase() && String(w.active) === 'Y') {
      var expectedHash = hashSecret(secrets.salt, 'worker:' + w.worker_id, pin);
      if (constantTimeEqual_(expectedHash, String(w.pin_hash))) {
        matched = w;
      }
      break;
    }
  }

  if (!matched) {
    recordLoginFailure_(deviceId, accountKey);
    logAudit('worker', name, 'login.worker.fail', name, 'Invalid credentials', deviceId);
    throw new AppError_('UNAUTHENTICATED', 'Invalid credentials.', false);
  }

  clearDeviceLock_(deviceId);
  var token = makeToken({
    role: 'worker',
    id: String(matched.worker_id),
    deviceId: deviceId,
    exp: Date.now() + TOKEN_TTL_MS
  }, secrets.signingSecret);

  logAudit('worker', matched.worker_id, 'login.worker', matched.worker_id, 'Success', deviceId);
  return {
    token: token,
    worker: {
      worker_id: matched.worker_id,
      name: matched.name
    }
  };
}

function loginOwner(payload) {
  var pin = String(payload.pin || '').trim();
  var deviceId = String(payload.deviceId || '').trim();
  if (!pin || !deviceId) {
    throw new AppError_('BAD_REQUEST', 'PIN and deviceId are required.', false);
  }

  var accountKey = 'owner';
  checkLoginLockout_(deviceId, accountKey);

  var secrets = requireSecrets_();
  var settingsRows = readTable('Settings');
  var settings = settingsRows[0];
  var valid = false;
  if (settings && settings.owner_pin_hash) {
    valid = constantTimeEqual_(hashSecret(secrets.salt, 'owner', pin), String(settings.owner_pin_hash));
  }

  if (!valid) {
    recordLoginFailure_(deviceId, accountKey);
    logAudit('owner', 'OWNER', 'login.owner.fail', 'OWNER', 'Invalid credentials', deviceId);
    throw new AppError_('UNAUTHENTICATED', 'Invalid credentials.', false);
  }

  clearDeviceLock_(deviceId);
  var token = makeToken({
    role: 'owner',
    id: 'OWNER',
    deviceId: deviceId,
    exp: Date.now() + TOKEN_TTL_MS
  }, secrets.signingSecret);

  logAudit('owner', 'OWNER', 'login.owner', 'OWNER', 'Success', deviceId);
  return { token: token };
}

var INVALID_CUST_WINDOW_MS = 10 * 60 * 1000;
var INVALID_CUST_AUDIT_THRESHOLD = 20;

function recordInvalidCustomerTokenAttempt_() {
  var cache = CacheService.getScriptCache();
  var key = 'cust_invalid_10m';
  var now = Date.now();
  var state = null;
  try {
    var raw = cache.get(key);
    if (raw) state = JSON.parse(raw);
  } catch (e) {
    state = null;
  }
  if (!state || typeof state.windowStartMs !== 'number' || (now - state.windowStartMs) >= INVALID_CUST_WINDOW_MS) {
    state = { windowStartMs: now, count: 1, audited: false };
  } else {
    state.count = Number(state.count || 0) + 1;
  }
  if (state.count > INVALID_CUST_AUDIT_THRESHOLD && !state.audited) {
    state.audited = true;
    try {
      logAudit('public', 'ANON', 'customer.invalidTokenSpike', 'Customers', 'Over 20 invalid customer token attempts in 10 minutes', '');
    } catch (auditErr) {
      // Do not fail auth flow if audit write fails
    }
  }
  try {
    cache.put(key, JSON.stringify(state), 600);
  } catch (putErr) {}
}

function resolveCustomerForReport(token, today) {
  var tokenStr = String(token === null || token === undefined ? '' : token).trim();
  if (!tokenStr || tokenStr.length > 128) {
    recordInvalidCustomerTokenAttempt_();
    throw new AppError_('UNAUTHENTICATED', 'Link not valid.', false);
  }
  var secrets = requireSecrets_();
  var tokenHash = hashSecret(secrets.salt, 'customer', tokenStr);
  var customers = readTable('Customers');
  var found = null;
  for (var i = 0; i < customers.length; i++) {
    if (constantTimeEqual_(String(customers[i].report_token_hash), tokenHash)) {
      found = customers[i];
      break;
    }
  }
  if (!found || !String(found.customer_id || '').trim()) {
    recordInvalidCustomerTokenAttempt_();
    throw new AppError_('UNAUTHENTICATED', 'Link not valid.', false);
  }

  if (String(found.active) !== 'Y') {
    var cid = String(found.customer_id);
    var custInvoices = readTable('Invoices', { useCache: false }).filter(function (inv) {
      return String(inv.customer_id) === cid;
    });
    var normCust = Object.assign({}, found, { end_date: normalizeYmd_(found.end_date) });
    if (!canViewReport(normCust, custInvoices, today)) {
      recordInvalidCustomerTokenAttempt_();
      throw new AppError_('UNAUTHENTICATED', 'Link not valid.', false);
    }
  }

  return { role: 'customer', id: String(found.customer_id), customer: found, deviceId: '' };
}

function authenticateRequest(payload, allowedRoles) {
  if (allowedRoles.indexOf('public') !== -1) {
    return { role: 'public', id: 'public', deviceId: String(payload.deviceId || '') };
  }

  if (allowedRoles.length === 1 && allowedRoles[0] === 'customer') {
    return resolveCustomerForReport(payload && payload.customerToken, todayIstYmd_());
  }

  var secrets = requireSecrets_();

  if (payload.customerToken) {
    var tokenStr = String(payload.customerToken).trim();
    var tokenHash = hashSecret(secrets.salt, 'customer', tokenStr);
    var customers = readTable('Customers');
    var found = null;
    for (var i = 0; i < customers.length; i++) {
      var c = customers[i];
      if (String(c.active) === 'Y' && constantTimeEqual_(String(c.report_token_hash), tokenHash)) {
        found = c;
        break;
      }
    }
    if (!found) {
      throw new AppError_('UNAUTHENTICATED', 'Link not valid.', false);
    }
    return { role: 'customer', id: String(found.customer_id), customer: found, deviceId: '' };
  }

  if (!payload.token) {
    throw new AppError_('UNAUTHENTICATED', 'Authentication required.', false);
  }

  var verified = verifyToken(String(payload.token), secrets.signingSecret, Date.now());
  if (!verified.ok) {
    throw new AppError_('UNAUTHENTICATED', 'Session expired or invalid. Please sign in again.', false);
  }

  var claims = verified.payload;
  if (claims.role === 'worker') {
    var workers = readTable('Workers');
    var matchedWorker = null;
    for (var j = 0; j < workers.length; j++) {
      if (String(workers[j].worker_id) === String(claims.id) && String(workers[j].active) === 'Y') {
        matchedWorker = workers[j];
        break;
      }
    }
    if (!matchedWorker) {
      throw new AppError_('UNAUTHENTICATED', 'Worker account is inactive.', false);
    }
    // D-24: reject worker token issued before pin_changed_at
    var pinChangedAt = String(matchedWorker.pin_changed_at || '').trim();
    if (pinChangedAt) {
      var changedMs = Date.parse(pinChangedAt);
      var issuedMs = Number(claims.exp) - TOKEN_TTL_MS;
      if (isFinite(changedMs) && issuedMs < changedMs) {
        throw new AppError_('UNAUTHENTICATED', 'Worker PIN was reset. Please sign in again.', false);
      }
    }
  } else if (claims.role === 'owner') {
    var ownerPinChangedAt = String(getScriptProp('OWNER_PIN_CHANGED_AT') || '').trim();
    if (ownerPinChangedAt) {
      var ownerChangedMs = Date.parse(ownerPinChangedAt);
      var ownerIssuedMs = Number(claims.exp) - TOKEN_TTL_MS;
      if (isFinite(ownerChangedMs) && ownerIssuedMs < ownerChangedMs) {
        throw new AppError_('UNAUTHENTICATED', 'Owner PIN was changed. Please sign in again.', false);
      }
    }
  }

  return {
    role: String(claims.role),
    id: String(claims.id),
    deviceId: String(claims.deviceId || '')
  };
}

function ownerChangePin(actor, payload) {
  var oldPin = String(payload.oldPin || '').trim();
  var newPin = String(payload.newPin || '').trim();
  if (!/^\d{6}$/.test(newPin)) {
    throw new AppError_('BAD_REQUEST', 'New PIN must be 6 digits.', false);
  }
  if (isWeakPin(newPin)) {
    throw new AppError_('BAD_REQUEST', 'New PIN is too weak. Choose a less predictable 6-digit PIN.', false);
  }
  var secrets = requireSecrets_();
  var settingsRows = readTable('Settings', { useCache: false });
  if (!settingsRows.length) {
    throw new AppError_('SERVER_ERROR', 'Settings row missing.', false);
  }
  var settings = settingsRows[0];
  if (!constantTimeEqual_(hashSecret(secrets.salt, 'owner', oldPin), String(settings.owner_pin_hash))) {
    logAudit(actor.role, actor.id, 'owner.changePin.fail', 'OWNER', 'Wrong current PIN', actor.deviceId);
    throw new AppError_('UNAUTHENTICATED', 'Invalid credentials.', false);
  }

  var newHash = hashSecret(secrets.salt, 'owner', newPin);
  updateRowByKey('Settings', 'owner_slug', settings.owner_slug, { owner_pin_hash: newHash });
  setScriptProp('OWNER_PIN_CHANGED_AT', nowIsoString());
  logAudit(actor.role, actor.id, 'owner.changePin', 'OWNER', 'Owner PIN changed', actor.deviceId);
  return { changed: true };
}

function clearWorkerLockouts_(workerName) {
  if (!workerName) return;
  CacheService.getScriptCache().remove('lock_acct_worker_' + String(workerName).trim().toLowerCase());
}

function hmacBytesForReport_(signingSecret, msg) {
  return hmacSha256Bytes_(utf8Bytes_(String(signingSecret)), utf8Bytes_(String(msg)));
}

function ownerRegenerateCustomerToken(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) {
    throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  }
  var secrets = requireSecrets_();
  var customers = readTable('Customers', { useCache: false });
  var cust = null;
  for (var i = 0; i < customers.length; i++) {
    if (String(customers[i].customer_id) === customerId) {
      cust = customers[i];
      break;
    }
  }
  if (!cust) {
    throw new AppError_('NOT_FOUND', 'Customer not found.', false);
  }

  var nextVer = Number(cust.token_version || 0) + 1;
  var plainToken = deriveReportToken(function (msg) {
    return hmacBytesForReport_(secrets.signingSecret, msg);
  }, customerId, nextVer);
  var tokenHash = hashSecret(secrets.salt, 'customer', plainToken);

  updateRow('Customers', 'customer_id', customerId, {
    token_version: nextVer,
    report_token_hash: tokenHash
  });
  logAudit(actor.role, actor.id, 'owner.regenerateCustomerToken', customerId, 'token_version=' + nextVer, actor.deviceId);
  return { customerId: customerId, customerToken: plainToken, token_version: nextVer };
}

function ownerGetReportLink(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) {
    throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  }
  var secrets = requireSecrets_();
  var customers = readTable('Customers', { useCache: false });
  var cust = null;
  for (var i = 0; i < customers.length; i++) {
    if (String(customers[i].customer_id) === customerId) {
      cust = customers[i];
      break;
    }
  }
  if (!cust) {
    throw new AppError_('NOT_FOUND', 'Customer not found.', false);
  }

  var ver = Number(cust.token_version || 0);
  if (ver <= 0 || !cust.report_token_hash) {
    return { customerId: customerId, matches: false, needs_regenerate: true };
  }

  var derived = deriveReportToken(function (msg) {
    return hmacBytesForReport_(secrets.signingSecret, msg);
  }, customerId, ver);
  var derivedHash = hashSecret(secrets.salt, 'customer', derived);

  if (constantTimeEqual_(derivedHash, String(cust.report_token_hash))) {
    return { customerId: customerId, token: derived, matches: true, token_version: ver };
  }
  return { customerId: customerId, matches: false, needs_regenerate: true };
}

function ownerDeactivateWorker(actor, payload) {
  var workerId = String(payload.workerId || '').trim();
  if (!workerId) {
    throw new AppError_('BAD_REQUEST', 'workerId is required.', false);
  }
  var updated = updateRowByKey('Workers', 'worker_id', workerId, { active: 'N' });
  if (!updated) {
    throw new AppError_('NOT_FOUND', 'Worker not found.', false);
  }
  logAudit(actor.role, actor.id, 'owner.deactivateWorker', workerId, 'Worker deactivated', actor.deviceId);
  return { workerId: workerId, active: 'N' };
}
