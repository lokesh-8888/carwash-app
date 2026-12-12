/**
 * Web Crypto helpers for Cloudflare Workers (token/hash formats match worker-api/core/AuthCore.js).
 */

import * as Core from './core.js';

const enc = new TextEncoder();
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DEVICE_MAX_FAILURES = 5;
export const ACCOUNT_MAX_FAILURES = 20;
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

// Single source of truth for permissions: worker-api/core/AuthCore.js ROLE_PERMISSIONS (bundled into core.js).
export const ROLE_PERMISSIONS = Core.ROLE_PERMISSIONS;

export function canRoleAccess(action, role) {
  if (!Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, action)) return false;
  const allowed = ROLE_PERMISSIONS[action];
  return allowed.includes('public') || allowed.includes(role);
}

function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const b64 = String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function hashSecret(salt, scope, value) {
  const input = `${salt}:${scope}:${value}`;
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(input));
  return toHex(digest);
}

export async function hmacBytes(secret, msg) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(msg)));
  return new Uint8Array(sig);
}

export async function deriveReportToken(secret, customerId, version) {
  const bytes = await hmacBytes(secret, `report:${customerId}:${Number(version || 0)}`);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += BASE62.charAt(bytes[i] % 62);
  }
  return out;
}

export function constantTimeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  let diff = sa.length ^ sb.length;
  const len = Math.max(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export async function makeToken(claims, signingSecret) {
  const body = toBase64Url(enc.encode(JSON.stringify(claims)));
  const sig = toBase64Url(await hmacBytes(signingSecret, body));
  return `${body}.${sig}`;
}

export async function verifyToken(token, signingSecret, nowMs = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return { ok: false };
  const expectedSig = toBase64Url(await hmacBytes(signingSecret, parts[0]));
  if (!constantTimeEqual(parts[1], expectedSig)) return { ok: false };
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    if (!payload || typeof payload.exp !== 'number' || nowMs >= payload.exp) {
      return { ok: false };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false };
  }
}

export function generateId(prefix) {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return `${prefix}_${hex}`;
}
