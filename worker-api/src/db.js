/**
 * D1 database helpers, IST clock helpers, and shared recompute/audit utilities.
 */

import * as Core from './core.js';
import { generateId } from './crypto.js';

export const VERSION = '2.0.0-alpha.1';
export const PHOTO_MAX_BYTES = 300 * 1024;

export class ApiError extends Error {
  constructor(code, message, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

export function rethrowCoreError(err) {
  const msg = String((err && err.message) || err || 'Unknown error');
  const m = msg.match(/^(BAD_REQUEST|NOT_FOUND|NOT_ALLOWED|UNAUTHENTICATED|ALREADY_WASHED|BUSY|LOCKED|SERVER_ERROR):\s*(.*)$/);
  if (m) throw new ApiError(m[1], m[2], m[1] === 'BUSY');
  throw err;
}

export function nowIstIso(nowMs = Date.now()) {
  const d = new Date(nowMs + 330 * 60 * 1000);
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+05:30`;
}

/** Like nowIstIso but with milliseconds: used for pin_changed_at so token revocation is exact. */
export function nowIstIsoMs(nowMs = Date.now()) {
  const base = nowIstIso(nowMs);
  return `${base.slice(0, 19)}.${String(nowMs % 1000).padStart(3, '0')}${base.slice(19)}`;
}

export function todayIstYmd(nowMs = Date.now()) {
  return Core.istDay(nowMs);
}

export function previousIstMonth(nowMs = Date.now()) {
  const today = todayIstYmd(nowMs);
  const y = parseInt(today.slice(0, 4), 10);
  const m = parseInt(today.slice(5, 7), 10);
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  return `${prevY}-${prevM < 10 ? '0' + prevM : prevM}`;
}

export function stripHashFields(row) {
  if (!row) return row;
  const out = {};
  for (const k of Object.keys(row)) {
    if (!/_hash$/i.test(k)) out[k] = row[k];
  }
  return out;
}

export async function readAll(db, table, slug) {
  const res = await db.prepare(`SELECT * FROM ${table} WHERE owner_slug = ?`).bind(slug).all();
  return res.results || [];
}

export async function getSettings(db, slug) {
  const row = await db.prepare('SELECT * FROM settings WHERE owner_slug = ?').bind(slug).first();
  return row || null;
}

export async function logAudit(db, slug, actorRole, actorId, action, target, detail, deviceId = '') {
  try {
    await db.prepare(
      'INSERT INTO audit (owner_slug, audit_id, ts, actor_role, actor_id, action, target, detail, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      slug,
      generateId('AUD'),
      nowIstIso(),
      String(actorRole),
      String(actorId),
      String(action),
      String(target || ''),
      String(detail || '').slice(0, 2000),
      String(deviceId || '')
    ).run();
  } catch (e) {
    console.error(JSON.stringify({ event: 'audit_write_failed', error: String(e) }));
  }
}

export async function recomputeAndPersistCustomers(db, slug, customerIds) {
  if (!customerIds || customerIds.length === 0) return {};
  const todayYmd = todayIstYmd();
  const placeholders = customerIds.map(() => '?').join(',');
  const invRes = await db.prepare(
    `SELECT * FROM invoices WHERE owner_slug = ? AND customer_id IN (${placeholders})`
  ).bind(slug, ...customerIds).all();
  const payRes = await db.prepare(
    `SELECT * FROM payments WHERE owner_slug = ? AND customer_id IN (${placeholders})`
  ).bind(slug, ...customerIds).all();

  const allInvoices = invRes.results || [];
  const allPayments = payRes.results || [];
  const stmts = [];
  const resultByCust = {};

  for (const cid of customerIds) {
    const custInvs = allInvoices.filter((i) => i.customer_id === cid);
    const custPays = allPayments.filter((p) => p.customer_id === cid);
    const recomputed = Core.recomputeCustomer(custInvs, custPays, todayYmd);
    resultByCust[cid] = recomputed;
    for (const r of recomputed) {
      stmts.push(
        db.prepare(
          'UPDATE invoices SET status = ?, amount_received = ?, balance = ?, days_overdue = ? WHERE owner_slug = ? AND invoice_ref = ?'
        ).bind(r.status, r.amount_received, r.balance, r.days_overdue, slug, r.invoice_ref)
      );
    }
  }
  if (stmts.length > 0) {
    await db.batch(stmts);
  }
  return resultByCust;
}

export function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes) {
  const u8 = new Uint8Array(bytes);
  // Chunked to stay well inside the Workers CPU budget for ~300 KB photos.
  const parts = [];
  for (let i = 0; i < u8.length; i += 0x8000) {
    parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)));
  }
  return btoa(parts.join(''));
}

/** Washes with washed_at >= sinceIso (IST ISO strings sort lexically). */
export async function readWashesSince(db, slug, sinceIso) {
  const res = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND washed_at >= ?').bind(slug, sinceIso).all();
  return res.results || [];
}

export function checkRequestIdFormat(requestId) {
  const rid = requestId ? String(requestId).trim() : '';
  if (rid && !/^[A-Za-z0-9_-]{8,64}$/.test(rid)) {
    throw new ApiError('BAD_REQUEST', 'requestId must be 8-64 chars (A-Za-z0-9_-).', false);
  }
  return rid;
}

/** requestId idempotency (Apps Script used CacheService with a 10-minute TTL; D1 rows are pruned daily). */
export async function getIdempotent(db, slug, action, rid) {
  if (!rid) return null;
  const row = await db.prepare('SELECT response_json FROM idempotency WHERE owner_slug = ? AND idem_key = ?')
    .bind(slug, `${action}:${rid}`).first();
  if (!row) return null;
  try { return JSON.parse(row.response_json); } catch { return null; }
}

export async function putIdempotent(db, slug, action, rid, obj) {
  if (!rid) return;
  try {
    await db.prepare('INSERT OR REPLACE INTO idempotency (owner_slug, idem_key, response_json, created_at_ms) VALUES (?, ?, ?, ?)')
      .bind(slug, `${action}:${rid}`, JSON.stringify(obj), Date.now()).run();
  } catch (e) {
    console.error(JSON.stringify({ event: 'idempotency_write_failed', error: String(e) }));
  }
}

export function isUniqueConstraintError(err) {
  return /UNIQUE constraint failed|PRIMARY KEY/i.test(String((err && err.message) || err));
}

/** Build a parameterised single-row UPDATE from a {column: value} patch. Columns must come from validated code paths. */
export async function updateRow(db, table, slug, keyCol, keyVal, patch) {
  const cols = Object.keys(patch || {});
  if (cols.length === 0) return 0;
  for (const c of cols) {
    if (!/^[a-z_]+$/.test(c)) throw new ApiError('BAD_REQUEST', 'Invalid field.', false);
  }
  const sets = cols.map((c) => `${c} = ?`).join(', ');
  const vals = cols.map((c) => (patch[c] === undefined || patch[c] === null ? '' : patch[c]));
  const res = await db.prepare(`UPDATE ${table} SET ${sets} WHERE owner_slug = ? AND ${keyCol} = ?`)
    .bind(...vals, slug, keyVal).run();
  return (res.meta && res.meta.changes) || 0;
}
