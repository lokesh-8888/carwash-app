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
  throw new ApiError('BAD_REQUEST', msg, false);
}

export function nowIstIso(nowMs = Date.now()) {
  const d = new Date(nowMs + 330 * 60 * 1000);
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+05:30`;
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
  let bin;
  try {
    bin = atob(clean);
  } catch {
    throw new ApiError('BAD_REQUEST', 'Invalid base64 photo data.', false);
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes) {
  const u8 = new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}
