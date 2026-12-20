/**
 * Protected admin handlers for zero-touch multi-owner onboarding.
 * Requires Worker secret ADMIN_SECRET (never stored in code or Git).
 */

import * as Core from '../core.js';
import { constantTimeEqual, hashSecret } from '../crypto.js';
import { requireSecrets } from '../auth.js';
import { ApiError, nowIstIso } from '../db.js';

const SLUG_RE = /^[a-z0-9-]{2,40}$/;
const RESERVED_SLUGS = new Set(['worker', 'owner', 'admin', 'r', 'shared', 'vendor', 'icons', 'api']);

function requireAdminSecret(env, payload) {
  const configured = String((env && env.ADMIN_SECRET) || '').trim();
  if (!configured) {
    throw new ApiError('SERVER_ERROR', 'ADMIN_SECRET is not configured on the Worker.', false);
  }
  const provided = String((payload && payload.adminSecret) || '').trim();
  if (!provided || !constantTimeEqual(provided, configured)) {
    throw new ApiError('UNAUTHENTICATED', 'Invalid admin secret.', false);
  }
}

export async function adminListOwners(db, env, payload) {
  requireAdminSecret(env, payload);
  const res = await db.prepare(
    'SELECT owner_slug, business_name, owner_name, owner_vpa, whatsapp_number, invoice_prefix, billing_day, first_billing_month, worker_language, env FROM settings ORDER BY owner_slug'
  ).all();
  return { owners: res.results || [] };
}

export async function adminCreateOwner(db, env, payload) {
  requireAdminSecret(env, payload);
  const slug = String((payload && payload.ownerSlug) || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) {
    throw new ApiError('BAD_REQUEST', 'Slug must be 2-40 lowercase letters, numbers, or hyphens.', false);
  }

  const businessName = String((payload && payload.businessName) || '').trim();
  const ownerName = String((payload && payload.ownerName) || '').trim();
  if (!businessName || !ownerName) {
    throw new ApiError('BAD_REQUEST', 'Business name and owner name are required.', false);
  }

  const pin = String((payload && payload.pin) || '').trim();
  if (!/^\d{6}$/.test(pin) || Core.isWeakPin(pin)) {
    throw new ApiError('BAD_REQUEST', 'Owner PIN must be a strong 6-digit PIN.', false);
  }

  const invoicePrefix = String((payload && payload.invoicePrefix) || 'CW').trim().toUpperCase();
  if (!/^[A-Z]{2,4}$/.test(invoicePrefix)) {
    throw new ApiError('BAD_REQUEST', 'Invoice prefix must be 2-4 uppercase letters.', false);
  }

  const firstBillingMonth = String((payload && payload.firstBillingMonth) || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(firstBillingMonth)) {
    throw new ApiError('BAD_REQUEST', 'First billing month must be YYYY-MM.', false);
  }

  const ownerVpaRaw = String((payload && payload.ownerVpa) || '').trim();
  let ownerVpa = '';
  if (ownerVpaRaw) {
    try { ownerVpa = Core.validateVpa(ownerVpaRaw); } catch {
      throw new ApiError('BAD_REQUEST', 'Invalid UPI ID format.', false);
    }
  }

  const waRaw = String((payload && payload.whatsappNumber) || '').trim();
  let whatsappNumber = '';
  if (waRaw) {
    try { whatsappNumber = Core.normalisePhone(waRaw, '91'); } catch {
      throw new ApiError('BAD_REQUEST', 'Invalid 10-digit WhatsApp number.', false);
    }
  }

  const workerLanguage = payload && payload.workerLanguage === 'en' ? 'en' : 'te';
  const ownerEnv = payload && payload.env === 'test' ? 'test' : 'prod';

  const existing = await db.prepare('SELECT owner_slug FROM settings WHERE owner_slug = ?').bind(slug).first();
  if (existing) {
    throw new ApiError('BAD_REQUEST', 'An owner with this slug already exists.', false);
  }

  const { salt } = requireSecrets(env);
  const pinHash = await hashSecret(salt, 'owner', pin);

  const carPrice = Number((payload && payload.carPrice) || 400);
  const bikePrice = Number((payload && payload.bikePrice) || 150);
  const comboPrice = Number((payload && payload.comboPrice) || 500);
  if (!(carPrice > 0) || !(bikePrice > 0) || !(comboPrice > 0)) {
    throw new ApiError('BAD_REQUEST', 'Starter plan prices must be positive numbers.', false);
  }

  await db.batch([
    db.prepare(
      'INSERT INTO settings (owner_slug, business_name, owner_name, owner_pin_hash, owner_vpa, whatsapp_number, invoice_prefix, billing_day, first_billing_month, worker_language, default_country_code, photo_retention_days, env) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(slug, businessName, ownerName, pinHash, ownerVpa, whatsappNumber, invoicePrefix, 1, firstBillingMonth, workerLanguage, '91', 90, ownerEnv),
    db.prepare('INSERT INTO plans (owner_slug, plan_code, label, price, active) VALUES (?, ?, ?, ?, ?)')
      .bind(slug, 'CAR', 'Car Only', carPrice, 'Y'),
    db.prepare('INSERT INTO plans (owner_slug, plan_code, label, price, active) VALUES (?, ?, ?, ?, ?)')
      .bind(slug, 'BIKE', 'Bike Only', bikePrice, 'Y'),
    db.prepare('INSERT INTO plans (owner_slug, plan_code, label, price, active) VALUES (?, ?, ?, ?, ?)')
      .bind(slug, 'CAR_BIKE', 'Car + Bike', comboPrice, 'Y')
  ]);

  return {
    owner: {
      owner_slug: slug,
      business_name: businessName,
      owner_name: ownerName,
      owner_vpa: ownerVpa,
      whatsapp_number: whatsappNumber,
      invoice_prefix: invoicePrefix,
      first_billing_month: firstBillingMonth,
      worker_language: workerLanguage,
      env: ownerEnv
    }
  };
}

export async function adminExportBackup(db, env, payload) {
  requireAdminSecret(env, payload);
  const tables = ['settings', 'plans', 'customers', 'vehicles', 'workers', 'washes', 'invoices', 'payments', 'followups', 'audit'];
  const data = {};
  for (const t of tables) {
    const res = await db.prepare(`SELECT * FROM ${t}`).all();
    data[t] = res.results || [];
  }
  const exportedAt = nowIstIso();
  await db.prepare('UPDATE settings SET last_backup_at = ?').bind(exportedAt).run();
  return {
    exported_at: exportedAt,
    tables: data,
    counts: Object.fromEntries(tables.map((t) => [t, data[t].length]))
  };
}
