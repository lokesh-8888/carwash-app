/**
 * Authentication, durable D1 lockouts, and role authorization for Workers.
 */

import * as Core from './core.js';
import {
  TOKEN_TTL_MS,
  DEVICE_MAX_FAILURES,
  ACCOUNT_MAX_FAILURES,
  LOCKOUT_WINDOW_MS,
  canRoleAccess,
  ROLE_PERMISSIONS,
  hashSecret,
  constantTimeEqual,
  makeToken,
  verifyToken
} from './crypto.js';
import { ApiError, getSettings, logAudit, nowIstIso, nowIstIsoMs, todayIstYmd } from './db.js';

export function requireSecrets(env) {
  const salt = env.SALT;
  const signingSecret = env.SIGNING_SECRET;
  if (!salt || !signingSecret) {
    throw new ApiError('SERVER_ERROR', 'Auth secrets not configured on Worker.', false);
  }
  return { salt, signingSecret };
}

export async function checkLockout(db, slug, deviceId, accountKey) {
  const now = Date.now();
  const devKey = `${slug}:dev:${deviceId}`;
  const acctKey = `${slug}:acct:${accountKey}`;
  const rows = await db.prepare('SELECT * FROM auth_locks WHERE lock_key IN (?, ?)').bind(devKey, acctKey).all();
  for (const r of rows.results || []) {
    if (r.locked_until_ms && now < r.locked_until_ms) {
      throw new ApiError('LOCKED', 'Too many wrong attempts. Try again after 15 minutes.', false);
    }
  }
}

export async function recordFailure(db, slug, deviceId, accountKey) {
  const now = Date.now();
  const pairs = [
    [`${slug}:dev:${deviceId}`, DEVICE_MAX_FAILURES],
    [`${slug}:acct:${accountKey}`, ACCOUNT_MAX_FAILURES]
  ];
  for (const [key, limit] of pairs) {
    const cur = await db.prepare('SELECT * FROM auth_locks WHERE lock_key = ?').bind(key).first();
    let count = 1;
    let windowStart = now;
    let lockedUntil = null;
    if (cur && (now - cur.window_start_ms) < LOCKOUT_WINDOW_MS) {
      count = Number(cur.count || 0) + 1;
      windowStart = cur.window_start_ms;
      lockedUntil = cur.locked_until_ms;
    }
    if (count >= limit && (!lockedUntil || now >= lockedUntil)) {
      lockedUntil = now + LOCKOUT_WINDOW_MS;
    }
    await db.prepare(
      'INSERT INTO auth_locks (lock_key, count, window_start_ms, locked_until_ms) VALUES (?, ?, ?, ?) ON CONFLICT(lock_key) DO UPDATE SET count = excluded.count, window_start_ms = excluded.window_start_ms, locked_until_ms = excluded.locked_until_ms'
    ).bind(key, count, windowStart, lockedUntil).run();
  }
}

export async function clearDeviceLock(db, slug, deviceId) {
  await db.prepare('DELETE FROM auth_locks WHERE lock_key = ?').bind(`${slug}:dev:${deviceId}`).run();
}

export async function resolveCustomerForReport(db, env, slug, rawToken) {
  const tokenStr = String(rawToken === null || rawToken === undefined ? '' : rawToken).trim();
  if (!tokenStr || tokenStr.length > 128) {
    throw new ApiError('UNAUTHENTICATED', 'Link not valid.', false);
  }
  const { salt } = requireSecrets(env);
  const tokenHash = await hashSecret(salt, 'customer', tokenStr);
  // Indexed lookup (idx_customers_token); the hash is a SHA-256 of a secret so equality is safe.
  const found = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND report_token_hash = ?')
    .bind(slug, tokenHash).first();
  if (!found || !String(found.customer_id || '').trim() || !constantTimeEqual(found.report_token_hash, tokenHash)) {
    throw new ApiError('UNAUTHENTICATED', 'Link not valid.', false);
  }
  if (String(found.active) !== 'Y') {
    const invRes = await db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, found.customer_id).all();
    if (!Core.canViewReport(found, invRes.results || [], todayIstYmd())) {
      throw new ApiError('UNAUTHENTICATED', 'Link not valid.', false);
    }
  }
  return { role: 'customer', id: String(found.customer_id), customer: found, deviceId: '' };
}

export async function authenticateRequest(db, env, slug, payload, action) {
  const isPublic = canRoleAccess(action, 'public');
  if (isPublic) {
    return { role: 'public', id: 'public', deviceId: String(payload.deviceId || '') };
  }

  const allowed = ROLE_PERMISSIONS[action] || [];
  if (allowed.length === 1 && allowed[0] === 'customer') {
    return resolveCustomerForReport(db, env, slug, payload.customerToken);
  }
  if (payload.customerToken) {
    return resolveCustomerForReport(db, env, slug, payload.customerToken);
  }

  if (!payload.token) {
    throw new ApiError('UNAUTHENTICATED', 'Authentication required.', false);
  }

  const { signingSecret } = requireSecrets(env);
  const verified = await verifyToken(String(payload.token), signingSecret, Date.now());
  if (!verified.ok) {
    throw new ApiError('UNAUTHENTICATED', 'Session expired or invalid. Please sign in again.', false);
  }

  const claims = verified.payload;
  if (claims.slug && claims.slug !== slug) {
    throw new ApiError('UNAUTHENTICATED', 'Token does not match owner.', false);
  }

  if (claims.role === 'worker') {
    const w = await db.prepare(
      'SELECT * FROM workers WHERE owner_slug = ? AND worker_id = ? AND active = ?'
    ).bind(slug, String(claims.id), 'Y').first();
    if (!w) throw new ApiError('UNAUTHENTICATED', 'Worker account is inactive.', false);
    if (w.pin_changed_at) {
      const changedMs = Date.parse(w.pin_changed_at);
      const issuedMs = Number(claims.exp) - TOKEN_TTL_MS;
      if (isFinite(changedMs) && issuedMs < changedMs) {
        throw new ApiError('UNAUTHENTICATED', 'Worker PIN was reset. Please sign in again.', false);
      }
    }
  } else if (claims.role === 'owner') {
    const settings = await getSettings(db, slug);
    if (settings && settings.owner_pin_changed_at) {
      const changedMs = Date.parse(settings.owner_pin_changed_at);
      const issuedMs = Number(claims.exp) - TOKEN_TTL_MS;
      if (isFinite(changedMs) && issuedMs < changedMs) {
        throw new ApiError('UNAUTHENTICATED', 'Owner PIN was changed. Please sign in again.', false);
      }
    }
  }

  return {
    role: String(claims.role),
    id: String(claims.id),
    deviceId: String(claims.deviceId || '')
  };
}

export function workerPinScope(workerId) {
  return `worker:${workerId}`;
}

export async function loginWorker(db, env, slug, payload) {
  const name = String(payload.name || '').trim();
  const pin = String(payload.pin || '').trim();
  const deviceId = String(payload.deviceId || '').trim();
  if (!name || !pin || !deviceId) {
    throw new ApiError('BAD_REQUEST', 'Name, PIN, and deviceId are required.', false);
  }
  const accountKey = `worker_${name.toLowerCase()}`;
  await checkLockout(db, slug, deviceId, accountKey);

  const { salt, signingSecret } = requireSecrets(env);
  const w = await db.prepare('SELECT * FROM workers WHERE owner_slug = ? AND LOWER(TRIM(name)) = ? AND active = ?')
    .bind(slug, name.toLowerCase(), 'Y').first();
  let matched = null;
  if (w) {
    // Same scope as Apps Script (so PIN hashes migrated from Sheets keep working).
    if (constantTimeEqual(await hashSecret(salt, workerPinScope(w.worker_id), pin), w.pin_hash)) {
      matched = w;
    } else if (constantTimeEqual(await hashSecret(salt, 'worker', pin), w.pin_hash)) {
      // Legacy v2-alpha scope: accept once and upgrade the stored hash.
      matched = w;
      await db.prepare('UPDATE workers SET pin_hash = ? WHERE owner_slug = ? AND worker_id = ?')
        .bind(await hashSecret(salt, workerPinScope(w.worker_id), pin), slug, w.worker_id).run();
    }
  }
  if (!matched) {
    await recordFailure(db, slug, deviceId, accountKey);
    await logAudit(db, slug, 'worker', name, 'login.worker.fail', name, 'Invalid credentials', deviceId);
    throw new ApiError('UNAUTHENTICATED', 'Invalid credentials.', false);
  }

  await clearDeviceLock(db, slug, deviceId);
  const exp = Date.now() + TOKEN_TTL_MS;
  const token = await makeToken({ role: 'worker', id: String(matched.worker_id), slug, deviceId, exp }, signingSecret);
  await logAudit(db, slug, 'worker', matched.worker_id, 'login.worker', matched.worker_id, 'Success', deviceId);
  return { token, worker: { worker_id: matched.worker_id, name: matched.name } };
}

export async function clearWorkerLockouts(db, slug, workerName) {
  if (!workerName) return;
  await db.prepare('DELETE FROM auth_locks WHERE lock_key = ?')
    .bind(`${slug}:acct:worker_${String(workerName).trim().toLowerCase()}`).run();
}

export async function loginOwner(db, env, slug, payload) {
  const pin = String(payload.pin || '').trim();
  const deviceId = String(payload.deviceId || '').trim();
  if (!pin || !deviceId) {
    throw new ApiError('BAD_REQUEST', 'PIN and deviceId are required.', false);
  }
  await checkLockout(db, slug, deviceId, 'owner');

  const { salt, signingSecret } = requireSecrets(env);
  const settings = await getSettings(db, slug);
  const pinHash = await hashSecret(salt, 'owner', pin);
  if (!settings || !settings.owner_pin_hash || !constantTimeEqual(pinHash, settings.owner_pin_hash)) {
    await recordFailure(db, slug, deviceId, 'owner');
    await logAudit(db, slug, 'public', 'OWNER', 'login.owner.fail', 'Settings', 'Invalid PIN', deviceId);
    throw new ApiError('UNAUTHENTICATED', 'Invalid credentials.', false);
  }

  await clearDeviceLock(db, slug, deviceId);
  const exp = Date.now() + TOKEN_TTL_MS;
  const token = await makeToken({ role: 'owner', id: 'OWNER', slug, deviceId, exp }, signingSecret);
  await logAudit(db, slug, 'owner', 'OWNER', 'login.owner', 'OWNER', 'Success', deviceId);
  return { token };
}

export async function ownerChangePin(db, env, slug, actor, payload) {
  const oldPin = String(payload.oldPin || '').trim();
  const newPin = String(payload.newPin || '').trim();
  if (!/^\d{6}$/.test(newPin)) throw new ApiError('BAD_REQUEST', 'New PIN must be 6 digits.', false);
  if (Core.isWeakPin(newPin)) throw new ApiError('BAD_REQUEST', 'New PIN is too weak. Choose a less predictable 6-digit PIN.', false);

  const deviceId = String(actor.deviceId || 'owner_session').trim();
  await checkLockout(db, slug, deviceId, 'owner');

  const { salt } = requireSecrets(env);
  const settings = await getSettings(db, slug);
  if (!settings) throw new ApiError('SERVER_ERROR', 'Settings row missing.', false);

  const oldHash = await hashSecret(salt, 'owner', oldPin);
  if (!constantTimeEqual(oldHash, settings.owner_pin_hash)) {
    await recordFailure(db, slug, deviceId, 'owner');
    await logAudit(db, slug, actor.role, actor.id, 'owner.changePin.fail', 'OWNER', 'Wrong current PIN', deviceId);
    throw new ApiError('UNAUTHENTICATED', 'Invalid credentials.', false);
  }
  await clearDeviceLock(db, slug, deviceId);

  const newHash = await hashSecret(salt, 'owner', newPin);
  await db.prepare('UPDATE settings SET owner_pin_hash = ?, owner_pin_changed_at = ? WHERE owner_slug = ?')
    .bind(newHash, nowIstIsoMs(), slug).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.changePin', 'OWNER', 'Owner PIN changed', deviceId);
  return { changed: true };
}
