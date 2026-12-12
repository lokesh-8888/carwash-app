/**
 * Owner handlers for Cloudflare Workers + D1.
 * Owner API (dashboard, billing, payments, customers, workers, follow-ups, export, import). It keeps the v1
 * payload fields and response shapes, so web/owner/* works unchanged.
 */

import * as Core from '../core.js';
import { constantTimeEqual, deriveReportToken, generateId, hashSecret } from '../crypto.js';
import { driveUsage } from '../drive.js';
import { checkLockout, clearDeviceLock, clearWorkerLockouts, recordFailure, requireSecrets, workerPinScope } from '../auth.js';
import {
  ApiError,
  checkRequestIdFormat,
  getIdempotent,
  getSettings,
  logAudit,
  nowIstIso,
  nowIstIsoMs,
  previousIstMonth,
  putIdempotent,
  readAll,
  readWashesSince,
  recomputeAndPersistCustomers,
  rethrowCoreError,
  stripHashFields,
  todayIstYmd,
  updateRow
} from '../db.js';

const req = (payload, key, label) => {
  const v = String((payload && payload[key]) || '').trim();
  if (!v) throw new ApiError('BAD_REQUEST', `${label || key} is required.`, false);
  return v;
};

function parseLineItems(inv) {
  try { return inv.line_items_json ? JSON.parse(String(inv.line_items_json)) : null; } catch { return null; }
}

async function getRow(db, table, slug, keyCol, keyVal) {
  return db.prepare(`SELECT * FROM ${table} WHERE owner_slug = ? AND ${keyCol} = ?`).bind(slug, keyVal).first();
}

/* ------------------------------------------------------------------ Dashboard */

export async function ownerGetSettings(db, slug) {
  const s = await getSettings(db, slug);
  return { settings: s ? stripHashFields(s) : null };
}

export async function ownerGetHome(db, env, slug) {
  const nowMs = Date.now();
  const todayYmd = todayIstYmd(nowMs);
  const [customers, invoices, payments, settings, washCount, overduePhoto, drive] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'invoices', slug),
    readAll(db, 'payments', slug),
    getSettings(db, slug),
    db.prepare('SELECT COUNT(*) AS n FROM washes WHERE owner_slug = ? AND washed_at >= ? AND washed_at < ?')
      .bind(slug, `${todayYmd}T00:00:00+05:30`, `${todayYmd}T99`).first(),
    // Any photo still stored 3+ days past its retention date means the nightly cleanup is not running.
    db.prepare("SELECT 1 AS x FROM washes w JOIN settings s ON s.owner_slug = w.owner_slug WHERE w.owner_slug = ? AND w.photo_deleted = 'N' AND w.photo_file_id != '' AND substr(w.washed_at, 1, 10) < date(?, '-' || (COALESCE(s.photo_retention_days, 90) + 3) || ' days') LIMIT 1")
      .bind(slug, todayYmd).first(),
    driveUsage(env)
  ]);
  const home = Core.computeHome({
    customers,
    invoices,
    payments,
    washesTodayCount: Number((washCount && washCount.n) || 0),
    now: nowMs
  });
  const s = settings || {};
  const lastCleanupAt = s.last_cleanup_at || '';
  return Object.assign(home, {
    as_of: nowIstIso(nowMs),
    drive,
    ops: {
      // D1 keeps continuous point-in-time backups (Time Travel, 30 days), so there is no backup job to go stale.
      last_backup_at: nowIstIso(nowMs),
      backup_stale: false,
      last_cleanup_at: lastCleanupAt,
      cleanup_stale: lastCleanupAt ? Core.cleanupStale(lastCleanupAt, nowMs) : Boolean(overduePhoto),
      first_billing_month: s.first_billing_month || '',
      first_billing_month_missing: !s.first_billing_month
    }
  });
}

export async function ownerBootstrap(db, env, slug) {
  const [settings, home, followups] = await Promise.all([
    ownerGetSettings(db, slug),
    ownerGetHome(db, env, slug),
    ownerListFollowups(db, slug)
  ]);
  return { settings: settings.settings, home, followups };
}

export async function ownerListDues(db, slug, payload) {
  const [customers, invoices, plans] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'invoices', slug),
    readAll(db, 'plans', slug)
  ]);
  const filter = payload && payload.filter ? String(payload.filter) : 'all';
  const rows = Core.filterAndSortDues(Core.buildDuesRows({ customers, invoices, plans }), filter);
  return { filter, as_of: nowIstIso(), rows };
}

export async function ownerGetCustomer(db, slug, payload) {
  const cid = req(payload, 'customerId');
  const cust = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [vehicles, invoices, payments, washes, plans, settings] = await Promise.all([
    db.prepare('SELECT * FROM vehicles WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    db.prepare('SELECT * FROM payments WHERE owner_slug = ?').bind(slug).all(),
    db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND customer_id = ? ORDER BY washed_at DESC LIMIT 30').bind(slug, cid).all(),
    readAll(db, 'plans', slug),
    getSettings(db, slug)
  ]);
  const retentionDays = Number((settings && settings.photo_retention_days) || 90);
  const summary = Core.summariseCustomer({
    customer: cust,
    vehicles: vehicles.results || [],
    washes: washes.results || [],
    invoices: (invoices.results || []).map((inv) => ({ ...inv, line_items: parseLineItems(inv) })),
    payments: payments.results || [],
    plans,
    retentionDays,
    today: todayIstYmd()
  });
  const plan = plans.find((p) => String(p.plan_code) === String(cust.plan_code));
  return {
    as_of: nowIstIso(),
    customer: stripHashFields(cust),
    plan_label: plan ? String(plan.label || cust.plan_code) : String(cust.plan_code || ''),
    photo_retention_days: retentionDays,
    vehicles: summary.vehicles,
    washes: summary.washes,
    invoices: summary.invoices,
    payments: summary.payments
  };
}

export async function ownerGetCustomerBundle(db, env, slug, payload) {
  const [customer, notes, link] = await Promise.all([
    ownerGetCustomer(db, slug, payload),
    ownerCustomerNotes(db, slug, payload),
    ownerGetReportLink(db, env, slug, payload)
  ]);
  return { customer, notes: notes.notes || [], link };
}

/* ------------------------------------------------------------------ Report links */

export async function ownerGetReportLink(db, env, slug, payload) {
  const cid = req(payload, 'customerId');
  const cust = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const { salt, signingSecret } = requireSecrets(env);
  const ver = Number(cust.token_version || 0);
  if (ver <= 0 || !cust.report_token_hash) {
    return { customerId: cid, matches: false, needs_regenerate: true };
  }
  const derived = await deriveReportToken(signingSecret, cid, ver);
  if (constantTimeEqual(await hashSecret(salt, 'customer', derived), cust.report_token_hash)) {
    return { customerId: cid, token: derived, matches: true, token_version: ver };
  }
  return { customerId: cid, matches: false, needs_regenerate: true };
}

export async function ownerRegenerateCustomerToken(db, env, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const cust = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const { salt, signingSecret } = requireSecrets(env);
  const nextVer = Number(cust.token_version || 0) + 1;
  const token = await deriveReportToken(signingSecret, cid, nextVer);
  await updateRow(db, 'customers', slug, 'customer_id', cid, {
    token_version: nextVer,
    report_token_hash: await hashSecret(salt, 'customer', token)
  });
  await logAudit(db, slug, actor.role, actor.id, 'owner.regenerateCustomerToken', cid, `token_version=${nextVer}`, actor.deviceId);
  return { customerId: cid, customerToken: token, token_version: nextVer };
}

function buildClientLink(link, slug, payload) {
  const token = link.matches ? link.token : '';
  if (!token) return { token: '', url: '' };
  if (payload && payload.reportUrlBase) {
    return { token, url: String(payload.reportUrlBase).replace('{token}', token) };
  }
  const origin = String((payload && payload.origin) || '').replace(/\/+$/, '');
  return { token, url: `${origin}/r/?t=${encodeURIComponent(token)}&o=${encodeURIComponent(slug)}` };
}

/* ------------------------------------------------------------------ Invoices */

export async function ownerListInvoices(db, slug, payload) {
  const month = payload && payload.month ? String(payload.month).trim() : '';
  const status = payload && payload.status ? String(payload.status).trim() : '';
  const custFilter = payload && payload.customerId ? String(payload.customerId).trim() : '';
  const rows = await readAll(db, 'invoices', slug);
  const invoices = rows
    .filter((inv) => (!month || inv.month === month) && (!status || inv.status === status) && (!custFilter || inv.customer_id === custFilter))
    .map((inv) => ({ ...inv, line_items: parseLineItems(inv) }));
  return { invoices };
}

export async function ownerGetInvoice(db, slug, payload) {
  const ref = req(payload, 'invoiceRef');
  const inv = await getRow(db, 'invoices', slug, 'invoice_ref', ref);
  if (!inv) throw new ApiError('NOT_FOUND', 'Invoice not found.', false);
  const pays = await db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND customer_id = ?').bind(slug, inv.customer_id).all();
  return { invoice: { ...inv, line_items: parseLineItems(inv) }, payments: pays.results || [] };
}

async function prepareInvoiceGeneration(db, slug, monthOpt) {
  const month = monthOpt ? String(monthOpt).trim() : previousIstMonth();
  const [customers, vehicles, plans, existingInvoices, settings] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'vehicles', slug),
    readAll(db, 'plans', slug),
    readAll(db, 'invoices', slug),
    getSettings(db, slug)
  ]);
  const s = settings || { invoice_prefix: 'CW' };
  if (Core.isMonthBeforeFirstBilling(month, s.first_billing_month || '')) {
    throw new ApiError('BAD_REQUEST', `Billing starts from ${s.first_billing_month}.`, false);
  }
  let gen;
  try {
    gen = Core.generateInvoices({ customers, vehicles, plans, existingInvoices, settings: s, month, now: nowIstIso() });
  } catch (err) {
    rethrowCoreError(err);
  }
  return { month, customers, gen };
}

export async function ownerPreviewInvoices(db, slug, payload) {
  const prep = await prepareInvoiceGeneration(db, slug, payload && payload.month);
  return Core.buildInvoicePreviewFromRun(prep.gen, prep.customers, prep.month);
}

export async function ownerRunInvoices(db, slug, actor, payload) {
  const { month, gen } = await prepareInvoiceGeneration(db, slug, payload && payload.month);
  if (gen.newInvoices.length > 0) {
    await db.batch(gen.newInvoices.map((inv) =>
      db.prepare(
        'INSERT OR IGNORE INTO invoices (owner_slug, invoice_ref, customer_id, month, line_items_json, amount_due, status, amount_received, balance, days_overdue, created_at, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(slug, inv.invoice_ref, inv.customer_id, inv.month, inv.line_items_json, inv.amount_due, inv.status,
        inv.amount_received, inv.balance, inv.days_overdue, inv.created_at, inv.sent_at || '')
    ));
    await recomputeAndPersistCustomers(db, slug, Array.from(new Set(gen.newInvoices.map((i) => i.customer_id))));
  }
  await logAudit(db, slug, actor.role, actor.id, 'owner.runInvoices', month, JSON.stringify(gen.summary), actor.deviceId);
  return { month, summary: gen.summary };
}

export async function ownerUpdateInvoiceAmount(db, slug, actor, payload) {
  const ref = req(payload, 'invoiceRef');
  const reason = String((payload && payload.reason) || '').trim();
  if (reason.length < 3) throw new ApiError('BAD_REQUEST', 'Reason (min 3 chars) is required.', false);
  let amtPaise;
  try { amtPaise = Core.toPaise(payload.amount); } catch { throw new ApiError('BAD_REQUEST', 'Amount must have at most 2 decimals.', false); }
  if (!(amtPaise > 0) || amtPaise > 100000000) throw new ApiError('BAD_REQUEST', 'Amount must be > 0 and <= 1,000,000.', false);
  const newAmount = Core.fromPaise(amtPaise);

  const invoices = await readAll(db, 'invoices', slug);
  const target = invoices.find((i) => i.invoice_ref === ref);
  if (!target) throw new ApiError('NOT_FOUND', 'Invoice not found.', false);
  if (String(target.sent_at || '').trim() !== '') throw new ApiError('BAD_REQUEST', 'Cannot edit a sent invoice.', false);
  if (Core.toPaise(target.amount_received || 0) > 0) throw new ApiError('BAD_REQUEST', 'Cannot edit an invoice that already has payments.', false);

  // Flag a paise collision with another open invoice (the paise suffix identifies UPI payments).
  const collision = invoices.some((o) => o.invoice_ref !== ref && o.status !== 'Paid' && o.status !== 'Overpaid' && Core.toPaise(o.amount_due) === amtPaise);
  let snap = parseLineItems(target) || { version: 1, lines: [], flags: [] };
  if (!Array.isArray(snap.flags)) snap.flags = [];
  if (collision && !snap.flags.includes('PAISE_REUSED')) snap.flags.push('PAISE_REUSED');

  await updateRow(db, 'invoices', slug, 'invoice_ref', ref, { amount_due: newAmount, line_items_json: JSON.stringify(snap) });
  const rec = await recomputeAndPersistCustomers(db, slug, [target.customer_id]);
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateInvoiceAmount', ref, `old=${target.amount_due}, new=${newAmount}, reason=${reason}`, actor.deviceId);
  return { invoice_ref: ref, amount_due: newAmount, invoices: rec[target.customer_id] || [] };
}

export async function ownerMarkInvoiceSent(db, slug, actor, payload) {
  const ref = req(payload, 'invoiceRef');
  const inv = await getRow(db, 'invoices', slug, 'invoice_ref', ref);
  if (!inv) throw new ApiError('NOT_FOUND', 'Invoice not found.', false);
  if (inv.sent_at) return { invoice_ref: ref, sent_at: inv.sent_at, alreadySent: true };
  const sentAt = nowIstIso();
  await updateRow(db, 'invoices', slug, 'invoice_ref', ref, { sent_at: sentAt });
  await logAudit(db, slug, actor.role, actor.id, 'owner.markInvoiceSent', ref, 'Marked sent', actor.deviceId);
  return { invoice_ref: ref, sent_at: sentAt, alreadySent: false };
}

/* ------------------------------------------------------------------ Payments */

const PAYMENT_INSERT = 'INSERT INTO payments (owner_slug, payment_id, customer_id, invoice_ref, amount, paid_on, mode, utr, screenshot_file_id, marked_by, marked_at, reason, reverses_payment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

export async function ownerRecordPayment(db, slug, actor, payload) {
  const [payRes, invoices] = await Promise.all([
    readAll(db, 'payments', slug),
    readAll(db, 'invoices', slug)
  ]);
  let validated;
  try {
    validated = Core.validatePayment(payload, payRes, invoices, todayIstYmd());
  } catch (err) {
    rethrowCoreError(err);
  }
  if (validated.duplicate) {
    const cid = validated.existing.customer_id;
    const rec = await recomputeAndPersistCustomers(db, slug, [cid]);
    return { duplicate: true, payment: validated.existing, invoices: rec[cid] || [] };
  }
  const p = validated.payment;
  const row = {
    payment_id: p.payment_id || generateId('PAY'),
    customer_id: p.customer_id,
    invoice_ref: p.invoice_ref || '',
    amount: p.amount,
    paid_on: p.paid_on,
    mode: p.mode,
    utr: p.utr || '',
    screenshot_file_id: p.screenshot_file_id || '',
    reason: p.reason || '',
    marked_by: actor.id,
    marked_at: nowIstIso(),
    reverses_payment_id: ''
  };
  try {
    await db.prepare(PAYMENT_INSERT).bind(slug, row.payment_id, row.customer_id, row.invoice_ref, row.amount, row.paid_on, row.mode,
      row.utr, row.screenshot_file_id, row.marked_by, row.marked_at, row.reason, '').run();
  } catch (err) {
    // Same requestId submitted twice concurrently: return the stored payment.
    const existing = await getRow(db, 'payments', slug, 'payment_id', row.payment_id);
    if (!existing) throw err;
    const rec = await recomputeAndPersistCustomers(db, slug, [existing.customer_id]);
    return { duplicate: true, payment: existing, invoices: rec[existing.customer_id] || [] };
  }
  const rec = await recomputeAndPersistCustomers(db, slug, [row.customer_id]);
  await logAudit(db, slug, actor.role, actor.id, 'owner.recordPayment', row.payment_id, `customer=${row.customer_id}, amount=${row.amount}, mode=${row.mode}`, actor.deviceId);
  return { duplicate: false, payment: row, invoices: rec[row.customer_id] || [] };
}

export async function ownerReversePayment(db, slug, actor, payload) {
  const pid = req(payload, 'paymentId');
  const reason = String((payload && payload.reason) || '').trim();
  const payments = await readAll(db, 'payments', slug);
  const original = payments.find((p) => p.payment_id === pid) || null;
  let built;
  try {
    built = Core.buildReversal(original, payments, reason, todayIstYmd());
  } catch (err) {
    rethrowCoreError(err);
  }
  const rev = { ...built, payment_id: generateId('REV'), marked_by: actor.id, marked_at: nowIstIso() };
  await db.prepare(PAYMENT_INSERT).bind(slug, rev.payment_id, rev.customer_id, rev.invoice_ref || '', rev.amount, rev.paid_on, rev.mode,
    rev.utr || '', rev.screenshot_file_id || '', rev.marked_by, rev.marked_at, rev.reason || '', rev.reverses_payment_id).run();
  const rec = await recomputeAndPersistCustomers(db, slug, [rev.customer_id]);
  await logAudit(db, slug, actor.role, actor.id, 'owner.reversePayment', rev.payment_id, `reverses=${pid}, reason=${reason}`, actor.deviceId);
  return { reversal: rev, invoices: rec[rev.customer_id] || [] };
}

export async function ownerListPayments(db, slug, payload) {
  const cid = payload && payload.customerId ? String(payload.customerId).trim() : '';
  const ref = payload && payload.invoiceRef ? String(payload.invoiceRef).trim() : '';
  const rows = await readAll(db, 'payments', slug);
  return { payments: rows.filter((p) => (!cid || p.customer_id === cid) && (!ref || p.invoice_ref === ref)) };
}

/* ------------------------------------------------------------------ Customers & vehicles */

export async function ownerListCustomers(db, slug) {
  return { customers: (await readAll(db, 'customers', slug)).map(stripHashFields) };
}

export async function ownerListCustomerDirectory(db, slug) {
  const [customers, vehicles] = await Promise.all([readAll(db, 'customers', slug), readAll(db, 'vehicles', slug)]);
  const byCust = {};
  for (const v of vehicles) {
    (byCust[v.customer_id] = byCust[v.customer_id] || []).push({
      vehicle_id: String(v.vehicle_id), type: String(v.type), number_plate: String(v.number_plate), active: String(v.active)
    });
  }
  return {
    customers: customers.map((c) => {
      const vs = byCust[c.customer_id] || [];
      return { ...stripHashFields(c), vehicles: vs, vehicle_count: vs.filter((x) => x.active === 'Y').length };
    }),
    as_of: nowIstIso()
  };
}

async function newCustomerStatements(db, env, slug, validCust, cid) {
  const { salt, signingSecret } = requireSecrets(env);
  const token = await deriveReportToken(signingSecret, cid, 1);
  const row = { ...validCust, customer_id: cid, report_token_hash: await hashSecret(salt, 'customer', token), token_version: 1 };
  const stmt = db.prepare(
    'INSERT INTO customers (owner_slug, customer_id, name, phone, flat_or_address, plan_code, custom_price, active, start_date, end_date, report_token_hash, token_version, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(slug, cid, row.name, row.phone || '', row.flat_or_address || '', row.plan_code, String(row.custom_price ?? ''),
    row.active || 'Y', row.start_date, row.end_date || '', row.report_token_hash, 1, row.notes || '');
  return { row, stmt };
}

function vehicleInsert(db, slug, v) {
  return db.prepare('INSERT INTO vehicles (owner_slug, vehicle_id, customer_id, number_plate, type, model, colour, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(slug, v.vehicle_id, v.customer_id, v.number_plate, v.type, v.model || '', v.colour || '', 'Y');
}

export async function ownerCreateCustomer(db, env, slug, actor, payload) {
  const rid = checkRequestIdFormat(payload.requestId);
  const cached = await getIdempotent(db, slug, 'createCustomer', rid);
  if (cached) return { ...cached, duplicate: true };

  const [customers, vehicles, plans, invoices, settings] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'vehicles', slug),
    readAll(db, 'plans', slug),
    readAll(db, 'invoices', slug),
    getSettings(db, slug)
  ]);
  const s = settings || {};
  let validCust;
  try { validCust = Core.validateCustomerInput(payload.fields || {}, plans, String(s.default_country_code || '91')); } catch (err) { rethrowCoreError(err); }

  const vehInputs = Array.isArray(payload.vehicles) ? payload.vehicles : [];
  const soFar = vehicles.slice();
  const validVehs = [];
  for (const vi of vehInputs) {
    let vv;
    try { vv = Core.validateVehicleInput(vi, soFar, customers); } catch (err) { rethrowCoreError(err); }
    validVehs.push(vv);
    soFar.push({ number_plate: vv.number_plate, customer_id: 'NEW' });
  }

  const cid = Core.nextId(String(s.invoice_prefix || 'CW'), customers.map((c) => c.customer_id), 3);
  const { row, stmt } = await newCustomerStatements(db, env, slug, validCust, cid);
  const vehIds = vehicles.map((v) => v.vehicle_id);
  const vehRows = validVehs.map((vv) => {
    const vid = Core.nextId('V', vehIds, 3);
    vehIds.push(vid);
    return { vehicle_id: vid, customer_id: cid, type: vv.type, number_plate: vv.number_plate, model: vv.model, colour: vv.colour, active: 'Y' };
  });
  await db.batch([stmt, ...vehRows.map((v) => vehicleInsert(db, slug, v))]);

  const startMonth = validCust.start_date.slice(0, 7);
  const out = {
    duplicate: false,
    customer: stripHashFields(row),
    vehicles: vehRows,
    invoicesAlreadyRan: invoices.some((inv) => inv.month === startMonth),
    startMonth
  };
  await putIdempotent(db, slug, 'createCustomer', rid, out);
  await logAudit(db, slug, actor.role, actor.id, 'owner.createCustomer', cid, `vehicles=${vehRows.length}`, actor.deviceId);
  return out;
}

export async function ownerUpdateCustomer(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const cur = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [plans, invs, settings] = await Promise.all([
    readAll(db, 'plans', slug),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    getSettings(db, slug)
  ]);
  const patch = payload.patch || {};
  const has = (k) => patch[k] !== undefined;
  if (has('start_date') && String(patch.start_date).trim() !== String(cur.start_date) && !Core.canEditStartDate(invs.results || [])) {
    throw new ApiError('BAD_REQUEST', 'start_date cannot be edited after invoices exist.', false);
  }
  const merged = {};
  for (const k of ['name', 'phone', 'flat_or_address', 'notes', 'plan_code', 'custom_price', 'start_date', 'end_date']) {
    merged[k] = has(k) ? patch[k] : cur[k];
  }
  merged.active = cur.active;
  let valid;
  try { valid = Core.validateCustomerInput(merged, plans, String((settings && settings.default_country_code) || '91')); } catch (err) { rethrowCoreError(err); }
  const changes = {};
  for (const k of Object.keys(valid)) {
    if (String(valid[k] ?? '') !== String(cur[k] ?? '')) changes[k] = valid[k];
  }
  await updateRow(db, 'customers', slug, 'customer_id', cid, valid);
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateCustomer', cid, JSON.stringify(changes), actor.deviceId);
  return { customer: stripHashFields({ ...cur, ...valid }) };
}

export async function ownerStopCustomer(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const endDate = String((payload && payload.endDate) || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new ApiError('BAD_REQUEST', 'endDate (YYYY-MM-DD) is required to stop a customer.', false);
  }
  const cur = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  if (endDate < String(cur.start_date)) throw new ApiError('BAD_REQUEST', 'endDate must be >= start_date.', false);
  await updateRow(db, 'customers', slug, 'customer_id', cid, { active: 'N', end_date: endDate });
  await logAudit(db, slug, actor.role, actor.id, 'owner.stopCustomer', cid, JSON.stringify({ active: 'N', end_date: endDate }), actor.deviceId);
  return { customer: stripHashFields({ ...cur, active: 'N', end_date: endDate }) };
}

export async function ownerReactivateCustomer(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const reason = String((payload && payload.reason) || '').trim();
  if (reason.length < 3) throw new ApiError('BAD_REQUEST', 'Reason (min 3 chars) is required to reactivate.', false);
  const cur = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  await updateRow(db, 'customers', slug, 'customer_id', cid, { active: 'Y', end_date: '' });
  await logAudit(db, slug, actor.role, actor.id, 'owner.reactivateCustomer', cid, `reason=${reason}`, actor.deviceId);
  return { customer: stripHashFields({ ...cur, active: 'Y', end_date: '' }) };
}

export async function ownerAddVehicle(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const rid = checkRequestIdFormat(payload.requestId);
  const cached = await getIdempotent(db, slug, 'addVehicle', rid);
  if (cached) return { ...cached, duplicate: true };
  const [customers, vehicles] = await Promise.all([readAll(db, 'customers', slug), readAll(db, 'vehicles', slug)]);
  if (!customers.some((c) => c.customer_id === cid)) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  let valid;
  try { valid = Core.validateVehicleInput(payload.fields || {}, vehicles, customers); } catch (err) { rethrowCoreError(err); }
  const row = { ...valid, vehicle_id: Core.nextId('V', vehicles.map((v) => v.vehicle_id), 3), customer_id: cid, active: 'Y' };
  await vehicleInsert(db, slug, row).run();
  const out = { duplicate: false, vehicle: row };
  await putIdempotent(db, slug, 'addVehicle', rid, out);
  await logAudit(db, slug, actor.role, actor.id, 'owner.addVehicle', row.vehicle_id, `customer=${cid}, plate=${row.number_plate}`, actor.deviceId);
  return out;
}

export async function ownerUpdateVehicle(db, slug, actor, payload) {
  const vid = req(payload, 'vehicleId');
  const [customers, vehicles] = await Promise.all([readAll(db, 'customers', slug), readAll(db, 'vehicles', slug)]);
  const cur = vehicles.find((v) => v.vehicle_id === vid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Vehicle not found.', false);
  const patch = payload.patch || {};
  const merged = {};
  for (const k of ['type', 'number_plate', 'model', 'colour']) merged[k] = patch[k] !== undefined ? patch[k] : cur[k];
  let valid;
  try { valid = Core.validateVehicleInput(merged, vehicles, customers, vid); } catch (err) { rethrowCoreError(err); }
  await updateRow(db, 'vehicles', slug, 'vehicle_id', vid, valid);
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateVehicle', vid, JSON.stringify(valid), actor.deviceId);
  return { vehicle: stripHashFields({ ...cur, ...valid }) };
}

export async function ownerSetVehicleActive(db, slug, actor, payload, active) {
  const vid = req(payload, 'vehicleId');
  const cur = await getRow(db, 'vehicles', slug, 'vehicle_id', vid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Vehicle not found.', false);
  await updateRow(db, 'vehicles', slug, 'vehicle_id', vid, { active });
  await logAudit(db, slug, actor.role, actor.id, active === 'Y' ? 'owner.reactivateVehicle' : 'owner.deactivateVehicle', vid, JSON.stringify({ active }), actor.deviceId);
  return { vehicle: stripHashFields({ ...cur, active }) };
}

/* ------------------------------------------------------------------ Plans */

export async function ownerListPlans(db, slug) {
  const [plans, customers] = await Promise.all([readAll(db, 'plans', slug), readAll(db, 'customers', slug)]);
  const counts = {};
  for (const c of customers) {
    if (String(c.active) === 'Y') counts[c.plan_code] = (counts[c.plan_code] || 0) + 1;
  }
  return { plans: plans.map((p) => ({ ...p, active_customers: counts[p.plan_code] || 0 })) };
}

export async function ownerCreatePlan(db, slug, actor, payload) {
  const rid = checkRequestIdFormat(payload.requestId);
  const cached = await getIdempotent(db, slug, 'createPlan', rid);
  if (cached) return { ...cached, duplicate: true };
  const plans = await readAll(db, 'plans', slug);
  let valid;
  try { valid = Core.validatePlanInput(payload.fields || payload, plans, true); } catch (err) { rethrowCoreError(err); }
  await db.prepare('INSERT INTO plans (owner_slug, plan_code, label, price, active) VALUES (?, ?, ?, ?, ?)')
    .bind(slug, valid.plan_code, valid.label, valid.price, valid.active).run();
  const out = { duplicate: false, plan: valid };
  await putIdempotent(db, slug, 'createPlan', rid, out);
  await logAudit(db, slug, actor.role, actor.id, 'owner.createPlan', valid.plan_code, JSON.stringify(valid), actor.deviceId);
  return out;
}

export async function ownerUpdatePlan(db, slug, actor, payload) {
  const code = req(payload, 'planCode').toUpperCase();
  const plans = await readAll(db, 'plans', slug);
  const cur = plans.find((p) => p.plan_code === code);
  if (!cur) throw new ApiError('NOT_FOUND', 'Plan not found.', false);
  const patch = payload.patch || {};
  const merged = { plan_code: code };
  for (const k of ['label', 'price', 'active']) merged[k] = patch[k] !== undefined ? patch[k] : cur[k];
  let valid;
  try { valid = Core.validatePlanInput(merged, plans, false); } catch (err) { rethrowCoreError(err); }
  await updateRow(db, 'plans', slug, 'plan_code', code, { label: valid.label, price: valid.price, active: valid.active });
  await logAudit(db, slug, actor.role, actor.id, 'owner.updatePlan', code, JSON.stringify(valid), actor.deviceId);
  return { plan: { ...cur, ...valid } };
}

/* ------------------------------------------------------------------ Workers */

function randomStrongPin() {
  return Core.pickStrongWorkerPin(() => {
    const b = crypto.getRandomValues(new Uint16Array(1))[0] % 10000;
    return String(b).padStart(4, '0');
  });
}

export async function ownerListWorkers(db, slug) {
  return { workers: (await readAll(db, 'workers', slug)).map(stripHashFields) };
}

export async function ownerCreateWorker(db, env, slug, actor, payload) {
  const rid = checkRequestIdFormat(payload.requestId);
  const cached = await getIdempotent(db, slug, 'createWorker', rid);
  if (cached) return { ...cached, duplicate: true };
  const [workers, settings] = await Promise.all([readAll(db, 'workers', slug), getSettings(db, slug)]);
  let valid;
  try { valid = Core.validateWorkerInput(payload.fields || payload, workers, (settings && settings.default_country_code) || '91'); } catch (err) { rethrowCoreError(err); }
  if (valid.pin && Core.isWeakPin(valid.pin)) {
    throw new ApiError('BAD_REQUEST', 'Choose a stronger 4-digit PIN (avoid repeated or sequential digits).', false);
  }
  const pin = valid.pin || randomStrongPin();
  const wid = Core.nextId('W', workers.map((w) => w.worker_id), 1);
  const { salt } = requireSecrets(env);
  const row = {
    worker_id: wid, name: valid.name, phone: valid.phone || '',
    pin_hash: await hashSecret(salt, workerPinScope(wid), pin), active: 'Y', pin_changed_at: nowIstIso()
  };
  await db.prepare('INSERT INTO workers (owner_slug, worker_id, name, phone, pin_hash, active, pin_changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(slug, wid, row.name, row.phone, row.pin_hash, 'Y', row.pin_changed_at).run();
  // Never cache the plain PIN.
  await putIdempotent(db, slug, 'createWorker', rid, { duplicate: false, worker: stripHashFields(row), weak_pin: false });
  await logAudit(db, slug, actor.role, actor.id, 'owner.createWorker', wid, `name=${row.name}`, actor.deviceId);
  return { duplicate: false, worker: stripHashFields(row), pin, weak_pin: false };
}

export async function ownerResetWorkerPin(db, env, slug, actor, payload) {
  const wid = req(payload, 'workerId');
  const customPin = payload.pin !== undefined && payload.pin !== '' ? String(payload.pin).trim() : '';
  if (customPin && !/^\d{4}$/.test(customPin)) throw new ApiError('BAD_REQUEST', 'PIN must be 4 digits.', false);
  if (customPin && Core.isWeakPin(customPin)) {
    throw new ApiError('BAD_REQUEST', 'Choose a stronger 4-digit PIN (avoid repeated or sequential digits).', false);
  }
  const cur = await getRow(db, 'workers', slug, 'worker_id', wid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Worker not found.', false);
  const pin = customPin || randomStrongPin();
  const { salt } = requireSecrets(env);
  const changedAt = nowIstIsoMs();
  await updateRow(db, 'workers', slug, 'worker_id', wid, { pin_hash: await hashSecret(salt, workerPinScope(wid), pin), pin_changed_at: changedAt });
  await clearWorkerLockouts(db, slug, cur.name);
  await logAudit(db, slug, actor.role, actor.id, 'owner.resetWorkerPin', wid, 'PIN reset', actor.deviceId);
  return { worker_id: wid, pin, pin_changed_at: changedAt, weak_pin: false };
}

export async function ownerDeactivateWorker(db, slug, actor, payload) {
  const wid = req(payload, 'workerId');
  if (!(await updateRow(db, 'workers', slug, 'worker_id', wid, { active: 'N' }))) throw new ApiError('NOT_FOUND', 'Worker not found.', false);
  await logAudit(db, slug, actor.role, actor.id, 'owner.deactivateWorker', wid, 'Worker deactivated', actor.deviceId);
  return { workerId: wid, active: 'N' };
}

export async function ownerReactivateWorker(db, slug, actor, payload) {
  const wid = req(payload, 'workerId');
  const cur = await getRow(db, 'workers', slug, 'worker_id', wid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Worker not found.', false);
  await updateRow(db, 'workers', slug, 'worker_id', wid, { active: 'Y' });
  await logAudit(db, slug, actor.role, actor.id, 'owner.reactivateWorker', wid, JSON.stringify({ active: 'Y' }), actor.deviceId);
  return { worker: stripHashFields({ ...cur, active: 'Y' }) };
}

export async function ownerWorkerWashCounts(db, slug, payload) {
  const today = todayIstYmd();
  const toDay = payload && payload.to ? String(payload.to).trim() : today;
  const fromDay = payload && payload.from ? String(payload.from).trim() : Core.addDaysYmd_(today, -13);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(toDay) || fromDay > toDay) {
    throw new ApiError('BAD_REQUEST', 'Invalid from/to date range.', false);
  }
  const span = Math.floor((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86400000) + 1;
  if (span > 62) throw new ApiError('BAD_REQUEST', 'Date range cannot exceed 62 days.', false);
  const [washes, workers] = await Promise.all([
    readWashesSince(db, slug, `${fromDay}T00:00:00+05:30`),
    readAll(db, 'workers', slug)
  ]);
  return { from: fromDay, to: toDay, rows: Core.rangeWashCounts(washes, workers, fromDay, toDay) };
}

/* ------------------------------------------------------------------ Settings */

export async function ownerUpdateSettings(db, slug, actor, payload) {
  const cur = await getSettings(db, slug);
  if (!cur) throw new ApiError('SERVER_ERROR', 'Settings row missing.', false);
  const inv = await db.prepare('SELECT 1 FROM invoices WHERE owner_slug = ? LIMIT 1').bind(slug).first();
  let validPatch;
  try { validPatch = Core.validateSettingsPatch((payload && payload.patch) || {}, Boolean(inv), todayIstYmd(), cur.default_country_code); } catch (err) { rethrowCoreError(err); }
  await updateRow(db, 'settings', slug, 'owner_slug', slug, validPatch);
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateSettings', slug, JSON.stringify(validPatch), actor.deviceId);
  return { settings: stripHashFields({ ...cur, ...validPatch }) };
}

export async function ownerChangeVpa(db, env, slug, actor, payload) {
  const pin = String((payload && payload.pin) || '').trim();
  const deviceId = String(actor.deviceId || 'owner_session').trim();
  if (!pin) throw new ApiError('BAD_REQUEST', 'pin is required.', false);
  await checkLockout(db, slug, deviceId, 'owner');
  const { salt } = requireSecrets(env);
  const cur = await getSettings(db, slug);
  if (!cur) throw new ApiError('SERVER_ERROR', 'Settings row missing.', false);
  if (!cur.owner_pin_hash || !constantTimeEqual(await hashSecret(salt, 'owner', pin), cur.owner_pin_hash)) {
    await recordFailure(db, slug, deviceId, 'owner');
    await logAudit(db, slug, actor.role, actor.id, 'owner.changeVpa.fail', 'OWNER', 'Invalid PIN', deviceId);
    throw new ApiError('UNAUTHENTICATED', 'Invalid credentials.', false);
  }
  await clearDeviceLock(db, slug, deviceId);
  let newVpa;
  try { newVpa = Core.validateVpa(payload.newVpa); } catch (err) { rethrowCoreError(err); }
  const waNum = String(cur.whatsapp_number || '').trim();
  if (!waNum) throw new ApiError('BAD_REQUEST', 'Add your WhatsApp number in Settings first.', false);
  const oldVpa = String(cur.owner_vpa || '').trim();
  await updateRow(db, 'settings', slug, 'owner_slug', slug, { owner_vpa: newVpa });
  await logAudit(db, slug, actor.role, actor.id, 'owner.changeVpa', slug, `old=${oldVpa}, new=${newVpa}`, deviceId);
  const oldMasked = oldVpa ? Core.maskVpa(oldVpa) : '(not set)';
  const newMasked = Core.maskVpa(newVpa);
  return {
    oldMasked,
    newMasked,
    whatsapp_number: waNum,
    default_country_code: String(cur.default_country_code || '91'),
    alertMessage: `Security alert (${cur.business_name || 'Car Wash'}): UPI ID changed from ${oldMasked} to ${newMasked} at ${nowIstIso()}.`
  };
}

/* ------------------------------------------------------------------ Follow-ups, reminders, welcome */

export async function ownerAddFollowup(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const note = String((payload && payload.note) || '').trim();
  const nextDate = String((payload && payload.nextDate) || '').trim();
  if (note.length < 1 || note.length > 500) throw new ApiError('BAD_REQUEST', 'Note must be 1-500 characters.', false);
  if (nextDate && (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || nextDate < todayIstYmd())) {
    throw new ApiError('BAD_REQUEST', 'nextDate must be YYYY-MM-DD and >= today.', false);
  }
  if (!(await getRow(db, 'customers', slug, 'customer_id', cid))) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const row = await insertFollowup(db, slug, {
    followup_id: generateId('FOL'), customer_id: cid, kind: 'note', note,
    invoice_ref: String(payload.invoiceRef || '').trim(), next_followup_date: nextDate, created_by: actor.id
  });
  await logAudit(db, slug, actor.role, actor.id, 'owner.addFollowup', cid, row.followup_id, actor.deviceId);
  return { followup: row };
}

export async function ownerCompleteFollowup(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const row = await insertFollowup(db, slug, {
    followup_id: generateId('FOL'), customer_id: cid, kind: 'followup_done',
    note: String(payload.note || 'Done').trim().slice(0, 500), invoice_ref: '', next_followup_date: '', created_by: actor.id
  });
  await logAudit(db, slug, actor.role, actor.id, 'owner.completeFollowup', cid, row.followup_id, actor.deviceId);
  return { followup: row };
}

async function insertFollowup(db, slug, f) {
  // Millisecond precision so a note and its 'done' row created in the same second order correctly.
  const row = { ...f, created_at: nowIstIsoMs() };
  await db.prepare(
    'INSERT INTO followups (owner_slug, followup_id, customer_id, kind, note, invoice_ref, next_followup_date, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(slug, row.followup_id, row.customer_id, row.kind, row.note || '', row.invoice_ref || '', row.next_followup_date || '', row.created_by, row.created_at).run();
  return row;
}

export async function ownerListFollowups(db, slug) {
  const today = todayIstYmd();
  const [rows, customers] = await Promise.all([readAll(db, 'followups', slug), readAll(db, 'customers', slug)]);
  const names = {};
  for (const c of customers) names[c.customer_id] = String(c.name || '');
  return { followups: Core.deriveFollowups(rows, today).map((f) => ({ ...f, customer_name: names[f.customer_id] || '' })), today };
}

export async function ownerCustomerNotes(db, slug, payload) {
  const cid = req(payload, 'customerId');
  const res = await db.prepare('SELECT * FROM followups WHERE owner_slug = ? AND customer_id = ? ORDER BY created_at DESC').bind(slug, cid).all();
  return { notes: res.results || [] };
}

export async function ownerGetReminderQueue(db, slug) {
  const today = todayIstYmd();
  const [customers, invoices, followups, settings] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'invoices', slug),
    readAll(db, 'followups', slug),
    getSettings(db, slug)
  ]);
  const s = settings || {};
  const thresholds = String(s.reminder_days || '5,10,20').split(',').map(Number);
  const activeFollowup = {};
  for (const f of Core.deriveFollowups(followups, today)) activeFollowup[f.customer_id] = f;
  const openByCust = {};
  for (const inv of invoices) {
    if (Core.toPaise(inv.balance) > 0) (openByCust[inv.customer_id] = openByCust[inv.customer_id] || []).push(inv);
  }
  const queue = [];
  for (const c of customers) {
    const open = (openByCust[c.customer_id] || []).sort((a, b) => String(a.month).localeCompare(String(b.month)));
    if (open.length === 0) continue;
    let totalPaise = 0;
    let maxOverdue = 0;
    for (const inv of open) {
      totalPaise += Core.toPaise(inv.balance);
      maxOverdue = Math.max(maxOverdue, Number(inv.days_overdue || 0));
    }
    const hasPhone = Boolean(String(c.phone || '').trim());
    const reminders = followups.filter((f) => f.customer_id === c.customer_id && f.kind === 'reminder');
    const last = Core.latestReminder(followups, c.customer_id);
    queue.push({
      customer_id: c.customer_id,
      name: String(c.name || ''),
      flat_or_address: String(c.flat_or_address || ''),
      has_phone: hasPhone,
      phone: String(c.phone || ''),
      total_due_paise: totalPaise,
      total_due: Core.fromPaise(totalPaise),
      oldest_invoice_ref: String(open[0].invoice_ref),
      days_overdue: maxOverdue,
      due: Core.reminderDue({ openInvoices: open, reminders, thresholds, today, hasPhone }),
      last_reminded_at: last ? last.created_at : '',
      active_followup: activeFollowup[c.customer_id] || null
    });
  }
  queue.sort((a, b) => (b.days_overdue - a.days_overdue) || (b.total_due_paise - a.total_due_paise));
  return { queue, default_country_code: String(s.default_country_code || '91'), as_of: nowIstIso() };
}

export async function ownerBuildReminder(db, env, slug, payload) {
  const cid = req(payload, 'customerId');
  const cust = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [settings, invs, link] = await Promise.all([
    getSettings(db, slug),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    ownerGetReportLink(db, env, slug, { customerId: cid })
  ]);
  const s = settings || {};
  const open = (invs.results || []).filter((i) => Core.toPaise(i.balance) > 0).sort((a, b) => String(a.month).localeCompare(String(b.month)));
  const totalPaise = open.reduce((sum, i) => sum + Core.toPaise(i.balance), 0);
  const oldest = open[0] || { invoice_ref: '', month: '' };
  const { token, url } = buildClientLink(link, slug, payload);
  let message;
  try {
    message = Core.buildReminderMessage({
      template: s.reminder_template || Core.DEFAULT_REMINDER_TEMPLATE,
      fields: {
        name: cust.name || '',
        amount: `₹${Core.fromPaise(totalPaise).toFixed(2)}`,
        ref: oldest.invoice_ref || '',
        link: url,
        business: s.business_name || '',
        month: oldest.month || ''
      },
      ownerName: s.owner_name || s.business_name || 'the owner'
    });
  } catch (err) {
    rethrowCoreError(err);
  }
  return {
    customerId: cid,
    phone: String(cust.phone || ''),
    default_country_code: String(s.default_country_code || '91'),
    hasReportLink: Boolean(token),
    token,
    needs_regenerate: Boolean(link.needs_regenerate),
    message
  };
}

export async function ownerLogReminder(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const nowMin = nowIstIso().slice(0, 16);
  const existing = await db.prepare(
    "SELECT * FROM followups WHERE owner_slug = ? AND customer_id = ? AND kind = 'reminder' AND substr(created_at, 1, 16) = ? LIMIT 1"
  ).bind(slug, cid, nowMin).first();
  if (existing) return { duplicate: true, followup: existing };
  const row = await insertFollowup(db, slug, {
    followup_id: generateId('REM'), customer_id: cid, kind: 'reminder', note: 'WhatsApp reminder tapped',
    invoice_ref: String(payload.invoiceRef || '').trim(), next_followup_date: '', created_by: actor.id
  });
  return { duplicate: false, followup: row };
}

export async function ownerGetWelcomeQueue(db, slug) {
  const [customers, followups, settings] = await Promise.all([
    readAll(db, 'customers', slug),
    db.prepare("SELECT * FROM followups WHERE owner_slug = ? AND kind = 'welcome'").bind(slug).all(),
    getSettings(db, slug)
  ]);
  const welcomed = {};
  for (const f of followups.results || []) welcomed[f.customer_id] = f;
  const toSend = [];
  const sent = [];
  const noPhone = [];
  for (const c of customers) {
    if (String(c.active) !== 'Y') continue;
    const phone = String(c.phone || '').trim();
    const wel = welcomed[c.customer_id] || null;
    const item = {
      customer_id: c.customer_id, name: String(c.name || ''), flat_or_address: String(c.flat_or_address || ''),
      phone, has_phone: Boolean(phone), welcomed_at: wel ? wel.created_at : ''
    };
    if (wel) sent.push(item);
    else if (phone) toSend.push(item);
    else noPhone.push(item);
  }
  return {
    to_send: toSend, sent, no_phone: noPhone,
    default_country_code: String((settings && settings.default_country_code) || '91'),
    as_of: nowIstIso()
  };
}

export async function ownerBuildWelcome(db, env, slug, payload) {
  const cid = req(payload, 'customerId');
  const cust = await getRow(db, 'customers', slug, 'customer_id', cid);
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [settings, link] = await Promise.all([getSettings(db, slug), ownerGetReportLink(db, env, slug, { customerId: cid })]);
  const s = settings || {};
  const { token, url } = buildClientLink(link, slug, payload);
  let message;
  try {
    message = Core.buildWelcomeMessage({
      template: s.welcome_template || Core.DEFAULT_WELCOME_TEMPLATE,
      fields: { name: cust.name || '', business: s.business_name || '', owner_name: s.owner_name || s.business_name || 'the owner', link: url }
    });
  } catch (err) {
    rethrowCoreError(err);
  }
  return {
    customerId: cid, name: String(cust.name || ''), phone: String(cust.phone || ''),
    default_country_code: String(s.default_country_code || '91'),
    hasReportLink: Boolean(token), token, needs_regenerate: Boolean(link.needs_regenerate), message
  };
}

export async function ownerLogWelcome(db, slug, actor, payload) {
  const cid = req(payload, 'customerId');
  const existing = await db.prepare("SELECT * FROM followups WHERE owner_slug = ? AND customer_id = ? AND kind = 'welcome' LIMIT 1").bind(slug, cid).first();
  if (existing) return { duplicate: true, followup: existing };
  const row = await insertFollowup(db, slug, {
    followup_id: generateId('WEL'), customer_id: cid, kind: 'welcome', note: 'Welcome link tapped',
    invoice_ref: '', next_followup_date: '', created_by: actor.id
  });
  return { duplicate: false, followup: row };
}

/* ------------------------------------------------------------------ Export & import */

export async function ownerExportMonth(db, slug, payload) {
  const month = String((payload && payload.month) || '').trim();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError('BAD_REQUEST', 'month must be YYYY-MM.', false);
  if (month > todayIstYmd().slice(0, 7)) throw new ApiError('BAD_REQUEST', 'Cannot export a future month.', false);
  const [customers, invoices, payments] = await Promise.all([
    readAll(db, 'customers', slug),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND month = ?').bind(slug, month).all(),
    db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND substr(paid_on, 1, 7) = ?').bind(slug, month).all()
  ]);
  const names = {};
  for (const c of customers) names[c.customer_id] = String(c.name || '');
  const withName = (r) => ({ ...r, customer_name: names[r.customer_id] || '' });
  const invHeaders = ['invoice_ref', 'customer_id', 'customer_name', 'month', 'amount_due', 'status', 'amount_received', 'balance', 'created_at', 'sent_at', 'days_overdue'];
  const payHeaders = ['payment_id', 'customer_id', 'customer_name', 'invoice_ref', 'amount', 'paid_on', 'mode', 'utr', 'reason', 'marked_by', 'marked_at', 'reverses_payment_id'];
  return {
    month,
    filenameBase: `carwash-${month}`,
    invoicesCsv: Core.buildCsv(invHeaders, (invoices.results || []).map(withName), new Set(['amount_due', 'amount_received', 'balance'])),
    paymentsCsv: Core.buildCsv(payHeaders, (payments.results || []).map(withName), new Set(['amount']))
  };
}

async function importInputs(db, slug, payload) {
  const [plans, customers, vehicles, settings] = await Promise.all([
    readAll(db, 'plans', slug),
    readAll(db, 'customers', slug),
    readAll(db, 'vehicles', slug),
    getSettings(db, slug)
  ]);
  return {
    rows: Array.isArray(payload && payload.rows) ? payload.rows : [],
    defaultStartDate: payload && payload.defaultStartDate ? String(payload.defaultStartDate).trim() : '',
    plans, customers, vehicles, settings: settings || {}, today: todayIstYmd()
  };
}

function runImportValidation(inp, existingCustomers, existingVehicles) {
  return Core.validateImportBatch({
    rows: inp.rows, defaultStartDate: inp.defaultStartDate, plans: inp.plans,
    existingCustomers, existingVehicles, settings: inp.settings, today: inp.today
  });
}

export async function ownerImportDryRun(db, slug, payload) {
  const inp = await importInputs(db, slug, payload);
  const res = runImportValidation(inp, inp.customers, inp.vehicles);
  return { importKey: res.importKey, counts: res.counts, errors: res.errors, warnings: res.warnings, preview: res.preview };
}

export async function ownerImportCommit(db, env, slug, actor, payload) {
  const expectedKey = String((payload && payload.importKey) || '').trim();
  const inp = await importInputs(db, slug, payload);
  // Canonical key ignores live data so retries match idempotently.
  const pure = runImportValidation(inp, [], []);
  if (!expectedKey || expectedKey !== pure.importKey) throw new ApiError('BAD_REQUEST', 'File changed since preview.', false);
  const done = await db.prepare("SELECT 1 FROM audit WHERE owner_slug = ? AND action = 'owner.importCommit' AND target = ? LIMIT 1").bind(slug, expectedKey).first();
  if (done) return { duplicate: true, importKey: expectedKey, counts: pure.counts };

  const res = runImportValidation(inp, inp.customers, inp.vehicles);
  if (res.errors.length > 0) throw new ApiError('BAD_REQUEST', `Import failed validation: ${res.errors[0].message}`, false);

  const prefix = String(inp.settings.invoice_prefix || 'CW');
  const custIds = inp.customers.map((c) => c.customer_id);
  const vehIds = inp.vehicles.map((v) => v.vehicle_id);
  const stmts = [];
  for (const grp of res.groups) {
    const cid = Core.nextId(prefix, custIds, 3);
    custIds.push(cid);
    stmts.push((await newCustomerStatements(db, env, slug, grp.customer, cid)).stmt);
    for (const v of grp.vehicles) {
      const vid = Core.nextId('V', vehIds, 3);
      vehIds.push(vid);
      stmts.push(vehicleInsert(db, slug, { ...v, vehicle_id: vid, customer_id: cid }));
    }
  }
  if (stmts.length > 0) await db.batch(stmts);
  await logAudit(db, slug, actor.role, actor.id, 'owner.importCommit', res.importKey, Core.buildImportAuditDetail(res.importKey, res.counts), actor.deviceId);
  return { duplicate: false, importKey: res.importKey, counts: res.counts };
}
