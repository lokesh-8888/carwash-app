/**
 * Owner dashboard, billing, payments, CRM, import, and export handlers for Cloudflare Workers (D1 + R2).
 */

import * as Core from '../core.js';
import { constantTimeEqual, deriveReportToken, generateId, hashSecret } from '../crypto.js';
import { checkLockout, clearDeviceLock, recordFailure, requireSecrets } from '../auth.js';
import {
  ApiError,
  getSettings,
  logAudit,
  nowIstIso,
  previousIstMonth,
  readAll,
  recomputeAndPersistCustomers,
  rethrowCoreError,
  stripHashFields,
  todayIstYmd
} from '../db.js';

function isTimestampStale(ts, maxAgeDays) {
  if (!ts) return true;
  const parsed = Date.parse(ts);
  if (!isFinite(parsed)) return true;
  return (Date.now() - parsed) > (maxAgeDays * 86400000);
}

export async function ownerGetHome(db, slug) {
  const todayYmd = todayIstYmd();
  const [invoices, payments, settings, washCountRow] = await Promise.all([
    readAll(db, 'invoices', slug),
    readAll(db, 'payments', slug),
    getSettings(db, slug),
    db.prepare('SELECT COUNT(*) AS cnt FROM washes WHERE owner_slug = ? AND washed_at >= ?')
      .bind(slug, `${todayYmd}T00:00:00+05:30`).first()
  ]);

  const nowIso = nowIstIso();
  const home = Core.computeHome({
    invoices,
    payments,
    washesTodayCount: Number((washCountRow && washCountRow.cnt) || 0),
    now: nowIso
  });
  home.as_of = nowIso;

  const lastBackupAt = (settings && settings.last_backup_at) || '';
  const lastCleanupAt = (settings && settings.last_cleanup_at) || '';
  home.ops = {
    last_backup_at: lastBackupAt,
    backup_stale: isTimestampStale(lastBackupAt, 10),
    last_cleanup_at: lastCleanupAt,
    cleanup_stale: isTimestampStale(lastCleanupAt, 3),
    first_billing_month: (settings && settings.first_billing_month) || '',
    first_billing_month_missing: !(settings && settings.first_billing_month),
    logging_started_on: (settings && settings.logging_started_on) || ''
  };
  home.drive = { available: false };
  return home;
}

export async function ownerListFollowups(db, slug) {
  const [followups, customers] = await Promise.all([
    readAll(db, 'followups', slug),
    readAll(db, 'customers', slug)
  ]);
  const nameById = {};
  for (const c of customers) nameById[c.customer_id] = c.name;
  const today = todayIstYmd();
  const list = Core.deriveFollowups(followups, today).map((f) => ({
    ...f,
    customer_name: nameById[f.customer_id] || f.customer_id
  }));
  return { today, followups: list, as_of: nowIstIso() };
}

export async function ownerBootstrap(db, slug) {
  const [settings, home, followups] = await Promise.all([
    getSettings(db, slug),
    ownerGetHome(db, slug),
    ownerListFollowups(db, slug)
  ]);
  return {
    settings: settings ? stripHashFields(settings) : null,
    home,
    followups
  };
}

export async function ownerListDues(db, slug, payload) {
  const todayYmd = todayIstYmd();
  const [customers, rawInvoices, payments, plans] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'invoices', slug),
    readAll(db, 'payments', slug),
    readAll(db, 'plans', slug)
  ]);
  const invoices = rawInvoices.map((inv) => {
    if (Core.toPaise(inv.balance) > 0 && inv.created_at) {
      const createdYmd = Core.istDay(Date.parse(inv.created_at));
      const days = Math.max(0, Math.floor((Date.parse(todayYmd + 'T00:00:00Z') - Date.parse(createdYmd + 'T00:00:00Z')) / 86400000));
      return { ...inv, days_overdue: days };
    }
    return inv;
  });
  const rows = Core.buildDuesRows({ customers, invoices, plans });
  const filter = (payload && payload.filter) || 'all';
  const search = String((payload && payload.search) || '').trim().toLowerCase();
  let filtered = Core.filterAndSortDues(rows, filter);
  if (search) {
    filtered = filtered.filter((r) =>
      String(r.name || '').toLowerCase().includes(search) ||
      String(r.customer_id || '').toLowerCase().includes(search)
    );
  }
  return { rows: filtered, as_of: nowIstIso() };
}

export async function ownerGetCustomer(db, slug, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  if (!cid) throw new ApiError('BAD_REQUEST', 'customerId is required.', false);
  const cust = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).first();
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);

  const [vehiclesRes, invoicesRes, paymentsRes, washesRes, plans, settings] = await Promise.all([
    db.prepare('SELECT * FROM vehicles WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND customer_id = ? ORDER BY washed_at DESC LIMIT 30').bind(slug, cid).all(),
    readAll(db, 'plans', slug),
    getSettings(db, slug)
  ]);

  const todayYmd = todayIstYmd();
  const rawInvs = invoicesRes.results || [];
  const rawPays = paymentsRes.results || [];
  const rec = Core.recomputeCustomer(rawInvs, rawPays, todayYmd);
  const recByRef = {};
  for (const r of rec) recByRef[r.invoice_ref] = r;
  const freshInvs = rawInvs.map((inv) => {
    const r = recByRef[inv.invoice_ref];
    return r ? { ...inv, status: r.status, amount_received: r.amount_received, balance: r.balance, days_overdue: r.days_overdue } : inv;
  });

  const cleanCust = stripHashFields(cust);
  const planObj = plans.find((p) => p.plan_code === cleanCust.plan_code);
  const planLabel = planObj ? planObj.label : cleanCust.plan_code;
  const summary = Core.summariseCustomer({
    customer: cleanCust,
    vehicles: vehiclesRes.results || [],
    washes: washesRes.results || [],
    invoices: freshInvs,
    payments: rawPays,
    plans,
    retentionDays: Number((settings && settings.photo_retention_days) || 90),
    today: todayYmd,
    asOf: nowIstIso()
  });
  return {
    ...summary,
    customer: cleanCust,
    plan_label: planLabel,
    as_of: nowIstIso()
  };
}

export async function ownerGetReportLink(db, env, slug, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const cust = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).first();
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const { signingSecret } = requireSecrets(env);
  const ver = Number(cust.token_version || 0);
  if (ver < 1) {
    return { token: '', needs_regenerate: true };
  }
  const token = await deriveReportToken(signingSecret, cid, ver);
  return { token, needs_regenerate: false };
}

export async function ownerRegenerateReportLink(db, env, slug, actor, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const cust = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).first();
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const { salt, signingSecret } = requireSecrets(env);
  const nextVer = Number(cust.token_version || 0) + 1;
  const token = await deriveReportToken(signingSecret, cid, nextVer);
  const tokenHash = await hashSecret(salt, 'customer', token);
  await db.prepare('UPDATE customers SET report_token_hash = ?, token_version = ? WHERE owner_slug = ? AND customer_id = ?')
    .bind(tokenHash, nextVer, slug, cid).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.regenerateReportLink', cid, `v${nextVer}`, actor.deviceId);
  return { token, token_version: nextVer };
}

export async function ownerCustomerNotes(db, slug, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const res = await db.prepare('SELECT * FROM followups WHERE owner_slug = ? AND customer_id = ? ORDER BY created_at DESC').bind(slug, cid).all();
  return { notes: res.results || [] };
}

export async function ownerGetCustomerBundle(db, env, slug, payload) {
  const [customer, link, notes] = await Promise.all([
    ownerGetCustomer(db, slug, payload),
    ownerGetReportLink(db, env, slug, payload),
    ownerCustomerNotes(db, slug, payload)
  ]);
  return { customer, link, notes: Array.isArray(notes && notes.notes) ? notes.notes : [] };
}

export async function ownerListInvoices(db, slug, payload) {
  const month = (payload && payload.month) ? String(payload.month).trim() : '';
  const sql = month
    ? 'SELECT * FROM invoices WHERE owner_slug = ? AND month = ? ORDER BY invoice_ref'
    : 'SELECT * FROM invoices WHERE owner_slug = ? ORDER BY month DESC, invoice_ref';
  const res = month
    ? await db.prepare(sql).bind(slug, month).all()
    : await db.prepare(sql).bind(slug).all();
  const customers = await readAll(db, 'customers', slug);
  const nameById = {};
  for (const c of customers) nameById[c.customer_id] = c.name;
  const todayYmd = todayIstYmd();
  const invoices = (res.results || []).map((i) => {
    let line_items = null;
    try { line_items = i.line_items_json ? JSON.parse(i.line_items_json) : null; } catch {}
    let days_overdue = i.days_overdue;
    if (Core.toPaise(i.balance) > 0 && i.created_at) {
      const createdYmd = Core.istDay(Date.parse(i.created_at));
      days_overdue = Math.max(0, Math.floor((Date.parse(todayYmd + 'T00:00:00Z') - Date.parse(createdYmd + 'T00:00:00Z')) / 86400000));
    }
    return { ...i, line_items, days_overdue, customer_name: nameById[i.customer_id] || i.customer_id };
  });
  return { invoices, as_of: nowIstIso() };
}

export async function ownerGetInvoice(db, slug, payload) {
  const ref = String((payload && payload.invoiceRef) || '').trim();
  const inv = await db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND invoice_ref = ?').bind(slug, ref).first();
  if (!inv) throw new ApiError('NOT_FOUND', 'Invoice not found.', false);
  const payRes = await db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND customer_id = ?').bind(slug, inv.customer_id).all();
  let lineItems = null;
  try { lineItems = inv.line_items_json ? JSON.parse(inv.line_items_json) : null; } catch {}
  return { invoice: inv, line_items: lineItems, payments: payRes.results || [] };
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
    gen = Core.generateInvoices({
      customers,
      vehicles,
      plans,
      existingInvoices,
      settings: s,
      month,
      now: nowIstIso()
    });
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
  const prep = await prepareInvoiceGeneration(db, slug, payload && payload.month);
  const { month, gen } = prep;
  if (gen.newInvoices.length > 0) {
    const stmts = gen.newInvoices.map((inv) =>
      db.prepare(
        'INSERT OR IGNORE INTO invoices (owner_slug, invoice_ref, customer_id, month, line_items_json, amount_due, status, amount_received, balance, days_overdue, created_at, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(
        slug, inv.invoice_ref, inv.customer_id, inv.month, inv.line_items_json,
        inv.amount_due, inv.status, inv.amount_received, inv.balance, inv.days_overdue, inv.created_at, inv.sent_at || ''
      )
    );
    await db.batch(stmts);
    const affected = Array.from(new Set(gen.newInvoices.map((i) => i.customer_id)));
    await recomputeAndPersistCustomers(db, slug, affected);
  }
  await logAudit(db, slug, actor.role, actor.id, 'owner.runInvoices', month, JSON.stringify(gen.summary), actor.deviceId);
  return { month, summary: gen.summary };
}

export async function ownerUpdateInvoiceAmount(db, slug, actor, payload) {
  const ref = String((payload && payload.invoiceRef) || '').trim();
  const reason = String((payload && payload.reason) || '').trim();
  if (!ref || reason.length < 3) throw new ApiError('BAD_REQUEST', 'invoiceRef and reason (>= 3 chars) required.', false);
  const inv = await db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND invoice_ref = ?').bind(slug, ref).first();
  if (!inv) throw new ApiError('NOT_FOUND', 'Invoice not found.', false);
  if (inv.status !== 'Unpaid' || Core.toPaise(inv.amount_received) > 0) {
    throw new ApiError('BAD_REQUEST', 'Only Unpaid invoices with 0 received can be edited.', false);
  }
  let newAmtPaise;
  const rawNewAmount = payload.newAmount !== undefined ? payload.newAmount : payload.amount;
  try { newAmtPaise = Core.toPaise(rawNewAmount); } catch { throw new ApiError('BAD_REQUEST', 'Invalid amount.', false); }
  if (newAmtPaise <= 0 || newAmtPaise > 100000000) throw new ApiError('BAD_REQUEST', 'Amount out of range.', false);
  const newDue = Core.fromPaise(newAmtPaise);
  await db.prepare('UPDATE invoices SET amount_due = ?, balance = ? WHERE owner_slug = ? AND invoice_ref = ?')
    .bind(newDue, newDue, slug, ref).run();
  await recomputeAndPersistCustomers(db, slug, [inv.customer_id]);
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateInvoiceAmount', ref, `${inv.amount_due} -> ${newDue} (${reason})`, actor.deviceId);
  return { invoice_ref: ref, amount_due: newDue };
}

export async function ownerMarkInvoiceSent(db, slug, actor, payload) {
  const ref = String((payload && payload.invoiceRef) || '').trim();
  const ts = nowIstIso();
  const res = await db.prepare('UPDATE invoices SET sent_at = ? WHERE owner_slug = ? AND invoice_ref = ?').bind(ts, slug, ref).run();
  if (!res.meta || res.meta.changes === 0) throw new ApiError('NOT_FOUND', 'Invoice not found.', false);
  await logAudit(db, slug, actor.role, actor.id, 'owner.markInvoiceSent', ref, ts, actor.deviceId);
  return { invoice_ref: ref, sent_at: ts };
}

export async function ownerRecordPayment(db, slug, actor, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const cust = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).first();
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [payRes, invRes] = await Promise.all([
    db.prepare('SELECT * FROM payments WHERE owner_slug = ?').bind(slug).all(),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all()
  ]);
  let validated;
  try {
    validated = Core.validatePayment(payload, payRes.results || [], invRes.results || [], todayIstYmd());
  } catch (err) {
    rethrowCoreError(err);
  }
  if (validated.duplicate) {
    const rec = await recomputeAndPersistCustomers(db, slug, [cid]);
    return { duplicate: true, payment: validated.existing, invoices: rec[cid] || [] };
  }
  const p = validated.payment;
  const pid = p.payment_id || generateId('PAY');
  const markedAt = nowIstIso();
  try {
    if (p.utr) {
      const ins = await db.prepare(
        'INSERT INTO payments (owner_slug, payment_id, customer_id, invoice_ref, amount, paid_on, mode, utr, screenshot_file_id, marked_by, marked_at, reason, reverses_payment_id) ' +
        'SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? ' +
        'WHERE NOT EXISTS (' +
        '  SELECT 1 FROM payments p2 WHERE p2.owner_slug = ? AND p2.utr = ? AND p2.utr != \'\' ' +
        '  AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.owner_slug = p2.owner_slug AND r.reverses_payment_id = p2.payment_id)' +
        ')'
      ).bind(
        slug, pid, cid, p.invoice_ref, p.amount, p.paid_on, p.mode, p.utr, p.screenshot_file_id, actor.id, markedAt, p.reason, '',
        slug, p.utr
      ).run();
      if (!ins.meta || ins.meta.changes === 0) {
        throw new ApiError('BAD_REQUEST', 'A payment with this UTR already exists.', false);
      }
    } else {
      await db.prepare(
        'INSERT INTO payments (owner_slug, payment_id, customer_id, invoice_ref, amount, paid_on, mode, utr, screenshot_file_id, marked_by, marked_at, reason, reverses_payment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(slug, pid, cid, p.invoice_ref, p.amount, p.paid_on, p.mode, p.utr, p.screenshot_file_id, actor.id, markedAt, p.reason, '').run();
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (/UNIQUE constraint/i.test(String(err && err.message))) {
      const existing = await db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND payment_id = ?').bind(slug, pid).first();
      if (existing) {
        const recDup = await recomputeAndPersistCustomers(db, slug, [cid]);
        return { duplicate: true, payment: existing, invoices: recDup[cid] || [] };
      }
    }
    throw err;
  }
  const rec = await recomputeAndPersistCustomers(db, slug, [cid]);
  await logAudit(db, slug, actor.role, actor.id, 'owner.recordPayment', pid, `${cid} ${p.amount} ${p.mode}`, actor.deviceId);
  return { duplicate: false, payment: { ...p, payment_id: pid, marked_by: actor.id, marked_at: markedAt }, invoices: rec[cid] || [] };
}

export async function ownerReversePayment(db, slug, actor, payload) {
  const pid = String((payload && payload.paymentId) || '').trim();
  const reason = String((payload && payload.reason) || '').trim();
  if (!pid) throw new ApiError('BAD_REQUEST', 'paymentId is required.', false);
  const allPays = await readAll(db, 'payments', slug);
  const orig = allPays.find((p) => p.payment_id === pid);
  let built;
  try {
    built = Core.buildReversal(orig, allPays, reason, todayIstYmd());
  } catch (err) {
    rethrowCoreError(err);
  }
  const revId = generateId('REV');
  const markedAt = nowIstIso();
  try {
    await db.prepare(
      'INSERT INTO payments (owner_slug, payment_id, customer_id, invoice_ref, amount, paid_on, mode, utr, screenshot_file_id, marked_by, marked_at, reason, reverses_payment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(slug, revId, built.customer_id, built.invoice_ref, built.amount, built.paid_on, built.mode, '', '', actor.id, markedAt, built.reason, built.reverses_payment_id).run();
  } catch (err) {
    if (/UNIQUE constraint/i.test(String(err && err.message))) {
      throw new ApiError('BAD_REQUEST', 'This payment has already been reversed.', false);
    }
    throw err;
  }
  const rec = await recomputeAndPersistCustomers(db, slug, [built.customer_id]);
  await logAudit(db, slug, actor.role, actor.id, 'owner.reversePayment', revId, `Reverses ${pid}: ${built.reason}`, actor.deviceId);
  return { reversal: { ...built, payment_id: revId, marked_by: actor.id, marked_at: markedAt }, invoices: rec[built.customer_id] || [] };
}

export async function ownerListPayments(db, slug, payload) {
  const cid = payload && payload.customerId ? String(payload.customerId).trim() : '';
  const res = cid
    ? await db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND customer_id = ? ORDER BY marked_at DESC').bind(slug, cid).all()
    : await db.prepare('SELECT * FROM payments WHERE owner_slug = ? ORDER BY marked_at DESC').bind(slug).all();
  return { payments: res.results || [] };
}

export async function ownerListPlans(db, slug) {
  const [plans, customers] = await Promise.all([readAll(db, 'plans', slug), readAll(db, 'customers', slug)]);
  const counts = {};
  for (const c of customers) {
    if (c.active === 'Y') counts[c.plan_code] = (counts[c.plan_code] || 0) + 1;
  }
  return { plans: plans.map((p) => ({ ...p, active_customers: counts[p.plan_code] || 0 })), as_of: nowIstIso() };
}

export async function ownerCreatePlan(db, slug, actor, payload) {
  const existing = await readAll(db, 'plans', slug);
  const fields = (payload && payload.fields && typeof payload.fields === 'object') ? payload.fields : payload;
  let valid;
  try { valid = Core.validatePlanInput(fields, existing, true); } catch (err) { rethrowCoreError(err); }
  await db.prepare('INSERT INTO plans (owner_slug, plan_code, label, price, active) VALUES (?, ?, ?, ?, ?)')
    .bind(slug, valid.plan_code, valid.label, valid.price, valid.active).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.createPlan', valid.plan_code, JSON.stringify(valid), actor.deviceId);
  return { plan: valid };
}

export async function ownerUpdatePlan(db, slug, actor, payload) {
  const code = String((payload && payload.planCode) || '').trim().toUpperCase();
  const existing = await readAll(db, 'plans', slug);
  const cur = existing.find((p) => p.plan_code === code);
  if (!cur) throw new ApiError('NOT_FOUND', 'Plan not found.', false);
  const patch = (payload && payload.patch && typeof payload.patch === 'object') ? payload.patch : payload;
  let valid;
  try { valid = Core.validatePlanInput({ ...cur, ...patch, plan_code: code }, existing, false); } catch (err) { rethrowCoreError(err); }
  await db.prepare('UPDATE plans SET label = ?, price = ?, active = ? WHERE owner_slug = ? AND plan_code = ?')
    .bind(valid.label, valid.price, valid.active, slug, code).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.updatePlan', code, JSON.stringify(valid), actor.deviceId);
  return { plan: valid };
}

export async function ownerListCustomers(db, slug) {
  const rows = await readAll(db, 'customers', slug);
  return { customers: rows.map(stripHashFields) };
}

export async function ownerListCustomerDirectory(db, slug) {
  const [customers, vehicles] = await Promise.all([readAll(db, 'customers', slug), readAll(db, 'vehicles', slug)]);
  const vehsByCust = {};
  for (const v of vehicles) {
    if (!vehsByCust[v.customer_id]) vehsByCust[v.customer_id] = [];
    vehsByCust[v.customer_id].push(v);
  }
  return {
    customers: customers.map((c) => ({ ...stripHashFields(c), vehicles: vehsByCust[c.customer_id] || [] })),
    as_of: nowIstIso()
  };
}

export async function ownerCreateCustomer(db, env, slug, actor, payload) {
  const settings = await getSettings(db, slug);
  const prefix = (settings && settings.invoice_prefix) || 'CW';
  const cc = (settings && settings.default_country_code) || '91';
  const [customers, vehicles, plans] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'vehicles', slug),
    readAll(db, 'plans', slug)
  ]);

  const fields = (payload && payload.fields && typeof payload.fields === 'object') ? payload.fields : payload;
  let validCust;
  try { validCust = Core.validateCustomerInput(fields, plans, cc); } catch (err) { rethrowCoreError(err); }
  const vehInputs = Array.isArray(payload.vehicles) ? payload.vehicles : [];
  if (vehInputs.length === 0) throw new ApiError('BAD_REQUEST', 'At least one vehicle is required.', false);

  const validVehs = [];
  const tempVehs = vehicles.slice();
  for (const vi of vehInputs) {
    try {
      const vv = Core.validateVehicleInput(vi, tempVehs, customers, null);
      validVehs.push(vv);
      tempVehs.push({ vehicle_id: 'NEW', customer_id: 'NEW', number_plate: vv.number_plate });
    } catch (err) { rethrowCoreError(err); }
  }

  const cid = Core.nextId(prefix, customers.map((c) => c.customer_id), 3);
  const { salt, signingSecret } = requireSecrets(env);
  const token = await deriveReportToken(signingSecret, cid, 1);
  const tokenHash = await hashSecret(salt, 'customer', token);

  const vehIds = vehicles.map((v) => v.vehicle_id);
  const stmts = [
    db.prepare(
      'INSERT INTO customers (owner_slug, customer_id, name, phone, flat_or_address, plan_code, custom_price, active, start_date, end_date, report_token_hash, token_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(slug, cid, validCust.name, validCust.phone, validCust.flat_or_address, validCust.plan_code, String(validCust.custom_price || ''), 'Y', validCust.start_date, '', tokenHash, 1)
  ];
  const createdVehs = [];
  for (const vv of validVehs) {
    const vid = Core.nextId('V', vehIds, 3);
    vehIds.push(vid);
    const row = { vehicle_id: vid, customer_id: cid, ...vv, active: 'Y' };
    createdVehs.push(row);
    stmts.push(
      db.prepare('INSERT INTO vehicles (owner_slug, vehicle_id, customer_id, number_plate, type, model, colour, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(slug, vid, cid, vv.number_plate, vv.type, vv.model, vv.colour, 'Y')
    );
  }
  await db.batch(stmts);
  await logAudit(db, slug, actor.role, actor.id, 'owner.createCustomer', cid, `${validCust.name} (${createdVehs.length} vehicles)`, actor.deviceId);
  return {
    customer: { customer_id: cid, ...validCust, active: 'Y', end_date: '', token_version: 1 },
    vehicles: createdVehs,
    report_token: token
  };
}

export async function ownerUpdateCustomer(db, slug, actor, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const cur = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).first();
  if (!cur) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [plans, invs, settings] = await Promise.all([
    readAll(db, 'plans', slug),
    db.prepare('SELECT invoice_ref FROM invoices WHERE owner_slug = ? AND customer_id = ? LIMIT 1').bind(slug, cid).all(),
    getSettings(db, slug)
  ]);
  const cc = (settings && settings.default_country_code) || '91';
  const patch = (payload && payload.patch && typeof payload.patch === 'object') ? payload.patch : payload;
  const hasInvoices = (invs.results || []).length > 0;
  let valid;
  try {
    valid = Core.validateCustomerInput({ ...cur, ...patch }, plans, cc);
  } catch (err) { rethrowCoreError(err); }
  if (hasInvoices && valid.start_date !== cur.start_date) {
    throw new ApiError('BAD_REQUEST', 'Start date cannot be changed after invoices exist.', false);
  }

  await db.prepare(
    'UPDATE customers SET name = ?, phone = ?, flat_or_address = ?, plan_code = ?, custom_price = ?, start_date = ?, end_date = ?, active = ? WHERE owner_slug = ? AND customer_id = ?'
  ).bind(valid.name, valid.phone, valid.flat_or_address, valid.plan_code, String(valid.custom_price || ''), valid.start_date, valid.end_date, valid.active, slug, cid).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateCustomer', cid, JSON.stringify(valid), actor.deviceId);
  return { customer: { ...stripHashFields(cur), ...valid } };
}

export async function ownerStopCustomer(db, slug, actor, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const endDate = String((payload && payload.endDate) || todayIstYmd()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new ApiError('BAD_REQUEST', 'Invalid endDate.', false);
  const res = await db.prepare('UPDATE customers SET active = ?, end_date = ? WHERE owner_slug = ? AND customer_id = ?')
    .bind('N', endDate, slug, cid).run();
  if (!res.meta || res.meta.changes === 0) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  await logAudit(db, slug, actor.role, actor.id, 'owner.stopCustomer', cid, `end_date=${endDate}`, actor.deviceId);
  return { customer_id: cid, active: 'N', end_date: endDate };
}

export async function ownerReactivateCustomer(db, slug, actor, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const startDate = payload && payload.startDate ? String(payload.startDate).trim() : '';
  const sql = startDate
    ? 'UPDATE customers SET active = ?, end_date = ?, start_date = ? WHERE owner_slug = ? AND customer_id = ?'
    : 'UPDATE customers SET active = ?, end_date = ? WHERE owner_slug = ? AND customer_id = ?';
  const res = startDate
    ? await db.prepare(sql).bind('Y', '', startDate, slug, cid).run()
    : await db.prepare(sql).bind('Y', '', slug, cid).run();
  if (!res.meta || res.meta.changes === 0) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  await logAudit(db, slug, actor.role, actor.id, 'owner.reactivateCustomer', cid, 'Reactivated', actor.deviceId);
  return { customer_id: cid, active: 'Y' };
}

export async function ownerAddVehicle(db, slug, actor, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const [customers, vehicles] = await Promise.all([readAll(db, 'customers', slug), readAll(db, 'vehicles', slug)]);
  if (!customers.some((c) => c.customer_id === cid)) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const fields = (payload && payload.fields && typeof payload.fields === 'object') ? payload.fields : payload;
  let valid;
  try { valid = Core.validateVehicleInput(fields, vehicles, customers, null); } catch (err) { rethrowCoreError(err); }
  const vid = Core.nextId('V', vehicles.map((v) => v.vehicle_id), 3);
  await db.prepare('INSERT INTO vehicles (owner_slug, vehicle_id, customer_id, number_plate, type, model, colour, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(slug, vid, cid, valid.number_plate, valid.type, valid.model, valid.colour, 'Y').run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.addVehicle', vid, `${cid} ${valid.number_plate}`, actor.deviceId);
  return { vehicle: { vehicle_id: vid, customer_id: cid, ...valid, active: 'Y' } };
}

export async function ownerUpdateVehicle(db, slug, actor, payload) {
  const vid = String((payload && payload.vehicleId) || '').trim();
  const [customers, vehicles] = await Promise.all([readAll(db, 'customers', slug), readAll(db, 'vehicles', slug)]);
  const cur = vehicles.find((v) => v.vehicle_id === vid);
  if (!cur) throw new ApiError('NOT_FOUND', 'Vehicle not found.', false);
  const patch = (payload && payload.patch && typeof payload.patch === 'object') ? payload.patch : payload;
  let valid;
  try { valid = Core.validateVehicleInput({ ...cur, ...patch }, vehicles, customers, vid); } catch (err) { rethrowCoreError(err); }
  await db.prepare('UPDATE vehicles SET number_plate = ?, type = ?, model = ?, colour = ? WHERE owner_slug = ? AND vehicle_id = ?')
    .bind(valid.number_plate, valid.type, valid.model, valid.colour, slug, vid).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateVehicle', vid, JSON.stringify(valid), actor.deviceId);
  return { vehicle: { ...cur, ...valid } };
}

export async function ownerSetVehicleActive(db, slug, actor, payload, active) {
  const vid = String((payload && payload.vehicleId) || '').trim();
  const res = await db.prepare('UPDATE vehicles SET active = ? WHERE owner_slug = ? AND vehicle_id = ?').bind(active, slug, vid).run();
  if (!res.meta || res.meta.changes === 0) throw new ApiError('NOT_FOUND', 'Vehicle not found.', false);
  await logAudit(db, slug, actor.role, actor.id, active === 'Y' ? 'owner.reactivateVehicle' : 'owner.deactivateVehicle', vid, active, actor.deviceId);
  return { vehicle_id: vid, active };
}

export async function ownerAddFollowup(db, slug, actor, payload, kind = 'note') {
  const cid = String((payload && payload.customerId) || '').trim();
  const note = String((payload && payload.note) || '').trim();
  const nextDate = String((payload && payload.nextDate) || '').trim();
  if (!cid || (!note && kind === 'note')) throw new ApiError('BAD_REQUEST', 'customerId and note required.', false);
  const fid = generateId('FOL');
  const ts = nowIstIso();
  await db.prepare(
    'INSERT INTO followups (owner_slug, followup_id, customer_id, kind, note, next_followup_date, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(slug, fid, cid, kind, note || 'Completed', nextDate, actor.id, ts).run();
  await logAudit(db, slug, actor.role, actor.id, kind === 'followup_done' ? 'owner.completeFollowup' : 'owner.addFollowup', cid, note, actor.deviceId);
  return { followup_id: fid, customer_id: cid, kind, note, next_followup_date: nextDate, created_at: ts };
}

export async function ownerGetReminderQueue(db, slug) {
  const [customers, invoices, followups, settings] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'invoices', slug),
    readAll(db, 'followups', slug),
    getSettings(db, slug)
  ]);
  const thresholds = String((settings && settings.reminder_days) || '5,10,20').split(',').map((x) => Number(x.trim())).filter((n) => n > 0);
  const todayYmd = todayIstYmd();
  const queue = [];
  for (const c of customers) {
    const custInvs = invoices.filter((i) => i.customer_id === c.customer_id && Core.toPaise(i.balance) > 0).map((i) => {
      if (i.created_at) {
        const createdYmd = Core.istDay(Date.parse(i.created_at));
        const days = Math.max(0, Math.floor((Date.parse(todayYmd + 'T00:00:00Z') - Date.parse(createdYmd + 'T00:00:00Z')) / 86400000));
        return { ...i, days_overdue: days };
      }
      return i;
    });
    if (custInvs.length === 0) continue;
    const custFols = followups.filter((f) => f.customer_id === c.customer_id && f.kind === 'reminder');
    const dueForRem = Core.reminderDue({ hasPhone: Boolean(c.phone), openInvoices: custInvs, reminders: custFols, thresholds });
    const totalDue = Core.fromPaise(custInvs.reduce((s, i) => s + Core.toPaise(i.balance), 0));
    const maxOverdue = Math.max(...custInvs.map((i) => Number(i.days_overdue || 0)));
    const latestRem = custFols.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    queue.push({
      customer_id: c.customer_id,
      name: c.name,
      flat_or_address: c.flat_or_address,
      total_due: totalDue,
      days_overdue: maxOverdue,
      latest_invoice_ref: custInvs[custInvs.length - 1].invoice_ref,
      reminded_at: latestRem ? latestRem.created_at : '',
      due_for_reminder: dueForRem
    });
  }
  return { queue, as_of: nowIstIso() };
}

export async function ownerBuildReminder(db, env, slug, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const cust = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).first();
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [settings, link, invs] = await Promise.all([
    getSettings(db, slug),
    ownerGetReportLink(db, env, slug, { customerId: cid }),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all()
  ]);
  const openInvs = (invs.results || []).filter((i) => Core.toPaise(i.balance) > 0);
  const totalDue = Core.fromPaise(openInvs.reduce((s, i) => s + Core.toPaise(i.balance), 0));
  const ref = String((payload && payload.invoiceRef) || (openInvs[0] && openInvs[0].invoice_ref) || '');
  const origin = String((payload && payload.origin) || '').replace(/\/+$/, '');
  const reportUrl = link.token ? `${origin}/r/?t=${encodeURIComponent(link.token)}&o=${encodeURIComponent(slug)}` : '';
  const msg = Core.buildReminderMessage({
    template: (settings && settings.reminder_template) || '',
    ownerName: (settings && settings.owner_name) || 'the owner',
    fields: {
      name: cust.name,
      amount: `Rs ${totalDue.toFixed(2)}`,
      ref,
      link: reportUrl,
      business: (settings && settings.business_name) || 'Car Wash',
      month: (openInvs[0] && openInvs[0].month) || ''
    }
  });
  return {
    phone: cust.phone,
    country_code: (settings && settings.default_country_code) || '91',
    message: msg
  };
}

export async function ownerListWorkers(db, slug) {
  const rows = await readAll(db, 'workers', slug);
  return { workers: rows.map(stripHashFields), as_of: nowIstIso() };
}

function randomFourDigitPin() {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
}

export async function ownerCreateWorker(db, env, slug, actor, payload) {
  const fields = (payload && payload.fields && typeof payload.fields === 'object') ? payload.fields : payload;
  const name = String((fields && fields.name) || '').trim();
  const phone = Core.normalisePhone((fields && fields.phone) || '', '91');
  if (!name) throw new ApiError('BAD_REQUEST', 'name is required.', false);
  const existing = await readAll(db, 'workers', slug);
  if (existing.some((w) => String(w.name).trim().toLowerCase() === name.toLowerCase())) {
    throw new ApiError('BAD_REQUEST', 'Worker name already exists.', false);
  }
  const pin = fields && fields.pin ? String(fields.pin).trim() : Core.pickStrongWorkerPin(randomFourDigitPin);
  if (!/^\d{4}$/.test(pin) || Core.isWeakPin(pin)) throw new ApiError('BAD_REQUEST', 'PIN must be a strong 4-digit PIN.', false);
  const { salt } = requireSecrets(env);
  const wid = Core.nextId('W', existing.map((w) => w.worker_id), 1);
  const pinHash = await hashSecret(salt, 'worker', pin);
  await db.prepare('INSERT INTO workers (owner_slug, worker_id, name, phone, pin_hash, active, pin_changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(slug, wid, name, phone, pinHash, 'Y', nowIstIso()).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.createWorker', wid, name, actor.deviceId);
  return { worker: { worker_id: wid, name, phone, active: 'Y' }, pin };
}

export async function ownerResetWorkerPin(db, env, slug, actor, payload) {
  const wid = String((payload && payload.workerId) || '').trim();
  const pin = payload.pin ? String(payload.pin).trim() : Core.pickStrongWorkerPin(randomFourDigitPin);
  if (!/^\d{4}$/.test(pin) || Core.isWeakPin(pin)) throw new ApiError('BAD_REQUEST', 'PIN must be a strong 4-digit PIN.', false);
  const { salt } = requireSecrets(env);
  const pinHash = await hashSecret(salt, 'worker', pin);
  const res = await db.prepare('UPDATE workers SET pin_hash = ?, pin_changed_at = ? WHERE owner_slug = ? AND worker_id = ?')
    .bind(pinHash, nowIstIso(), slug, wid).run();
  if (!res.meta || res.meta.changes === 0) throw new ApiError('NOT_FOUND', 'Worker not found.', false);
  await logAudit(db, slug, actor.role, actor.id, 'owner.resetWorkerPin', wid, 'PIN reset', actor.deviceId);
  return { worker_id: wid, pin };
}

export async function ownerSetWorkerActive(db, slug, actor, payload, active) {
  const wid = String((payload && payload.workerId) || '').trim();
  const res = await db.prepare('UPDATE workers SET active = ? WHERE owner_slug = ? AND worker_id = ?').bind(active, slug, wid).run();
  if (!res.meta || res.meta.changes === 0) throw new ApiError('NOT_FOUND', 'Worker not found.', false);
  await logAudit(db, slug, actor.role, actor.id, active === 'Y' ? 'owner.reactivateWorker' : 'owner.deactivateWorker', wid, active, actor.deviceId);
  return { worker_id: wid, active };
}

export async function ownerWorkerWashCounts(db, slug, payload) {
  const today = todayIstYmd();
  const from = String((payload && payload.from) || `${today.slice(0, 7)}-01`).trim();
  const to = String((payload && payload.to) || today).trim();
  const [washesRes, workers] = await Promise.all([
    db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND washed_at >= ? AND washed_at <= ?')
      .bind(slug, `${from}T00:00:00+05:30`, `${to}T23:59:59+05:30`).all(),
    readAll(db, 'workers', slug)
  ]);
  return { from, to, rows: Core.rangeWashCounts(washesRes.results || [], workers, from, to) };
}

export async function ownerUpdateSettings(db, slug, actor, payload) {
  const cur = await getSettings(db, slug);
  if (!cur) throw new ApiError('SERVER_ERROR', 'Settings row missing.', false);
  const invCheck = await db.prepare('SELECT invoice_ref FROM invoices WHERE owner_slug = ? LIMIT 1').bind(slug).all();
  let validPatch;
  try {
    validPatch = Core.validateSettingsPatch((payload && payload.patch) || {}, (invCheck.results || []).length > 0, todayIstYmd(), cur.default_country_code);
  } catch (err) { rethrowCoreError(err); }

  const keys = Object.keys(validPatch);
  if (keys.length > 0) {
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    const vals = keys.map((k) => validPatch[k]);
    await db.prepare(`UPDATE settings SET ${sets} WHERE owner_slug = ?`).bind(...vals, slug).run();
  }
  const updated = await getSettings(db, slug);
  await logAudit(db, slug, actor.role, actor.id, 'owner.updateSettings', slug, JSON.stringify(validPatch), actor.deviceId);
  return { settings: stripHashFields(updated) };
}

export async function ownerChangeVpa(db, env, slug, actor, payload) {
  const pin = String((payload && payload.pin) || '').trim();
  const deviceId = String(actor.deviceId || 'owner_session').trim();
  if (!pin) throw new ApiError('BAD_REQUEST', 'pin is required.', false);
  await checkLockout(db, slug, deviceId, 'owner');
  const { salt } = requireSecrets(env);
  const cur = await getSettings(db, slug);
  if (!cur || !constantTimeEqual(await hashSecret(salt, 'owner', pin), cur.owner_pin_hash)) {
    await recordFailure(db, slug, deviceId, 'owner');
    await logAudit(db, slug, actor.role, actor.id, 'owner.changeVpa.fail', 'OWNER', 'Invalid PIN', deviceId);
    throw new ApiError('UNAUTHENTICATED', 'Invalid credentials.', false);
  }
  await clearDeviceLock(db, slug, deviceId);
  let newVpa;
  try { newVpa = Core.validateVpa(payload.newVpa); } catch (err) { rethrowCoreError(err); }
  const oldVpa = cur.owner_vpa || '';
  const oldMasked = Core.maskVpa(oldVpa);
  const newMasked = Core.maskVpa(newVpa);
  await db.prepare('UPDATE settings SET owner_vpa = ? WHERE owner_slug = ?').bind(newVpa, slug).run();
  await logAudit(db, slug, actor.role, actor.id, 'owner.changeVpa', 'OWNER', `${oldMasked} -> ${newMasked}`, deviceId);
  const alertMessage = `Security alert: UPI ID for ${cur.business_name || 'your car wash'} was changed from ${oldMasked || '(empty)'} to ${newMasked} at ${nowIstIso()}. If you did not do this, change your owner PIN immediately.`;
  return {
    owner_vpa: newVpa,
    old_masked: oldMasked,
    new_masked: newMasked,
    oldMasked,
    newMasked,
    whatsapp_number: cur.whatsapp_number || '',
    default_country_code: cur.default_country_code || '91',
    alertMessage
  };
}

export async function ownerExportCsv(db, slug, payload) {
  const month = String((payload && payload.month) || previousIstMonth()).trim();
  const type = String((payload && payload.type) || 'invoices').trim();
  if (type === 'payments') {
    const rows = await readAll(db, 'payments', slug);
    const filtered = rows.filter((p) => String(p.marked_at || '').slice(0, 7) === month);
    const headers = ['payment_id', 'customer_id', 'invoice_ref', 'amount', 'paid_on', 'mode', 'utr', 'marked_by', 'marked_at', 'reason'];
    return {
      filename: `payments-${month}.csv`,
      csv: Core.buildCsv(headers, filtered, new Set(['amount']))
    };
  }
  const rows = await db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND month = ?').bind(slug, month).all();
  const headers = ['invoice_ref', 'customer_id', 'month', 'amount_due', 'status', 'amount_received', 'balance', 'days_overdue', 'created_at'];
  return {
    filename: `invoices-${month}.csv`,
    csv: Core.buildCsv(headers, rows.results || [], new Set(['amount_due', 'amount_received', 'balance']))
  };
}

export async function ownerExportMonth(db, slug, payload) {
  const month = String((payload && payload.month) || previousIstMonth()).trim();
  const [invExp, payExp] = await Promise.all([
    ownerExportCsv(db, slug, { month, type: 'invoices' }),
    ownerExportCsv(db, slug, { month, type: 'payments' })
  ]);
  return {
    month,
    filenameBase: `carwash-${month}`,
    invoicesCsv: invExp.csv,
    paymentsCsv: payExp.csv
  };
}

export async function ownerImportDryRun(db, slug, payload) {
  const [customers, vehicles, plans, settings] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'vehicles', slug),
    readAll(db, 'plans', slug),
    getSettings(db, slug)
  ]);
  return Core.validateImportBatch({
    rows: (payload && payload.rows) || [],
    existingCustomers: customers,
    existingVehicles: vehicles,
    plans,
    settings: settings || { invoice_prefix: 'CW', default_country_code: '91' },
    defaultStartDate: (payload && payload.defaultStartDate) || '',
    today: todayIstYmd()
  });
}

export async function ownerImportCommit(db, env, slug, actor, payload) {
  const [customers, vehicles, settings] = await Promise.all([
    readAll(db, 'customers', slug),
    readAll(db, 'vehicles', slug),
    getSettings(db, slug)
  ]);
  const dry = await ownerImportDryRun(db, slug, payload);
  if (dry.errors && dry.errors.length > 0) {
    throw new ApiError('BAD_REQUEST', 'Import has validation errors.', false);
  }
  const { salt, signingSecret } = requireSecrets(env);
  const prefix = (settings && settings.invoice_prefix) || 'CW';
  const custIds = customers.map((c) => c.customer_id);
  const vehIds = vehicles.map((v) => v.vehicle_id);
  const stmts = [];
  let createdCustomers = 0;
  let createdVehicles = 0;

  for (const grp of dry.groups || []) {
    const c = grp && grp.customer;
    if (!c) continue;
    const cid = Core.nextId(prefix, custIds, 3);
    custIds.push(cid);
    const token = await deriveReportToken(signingSecret, cid, 1);
    const tokenHash = await hashSecret(salt, 'customer', token);
    stmts.push(
      db.prepare(
        'INSERT INTO customers (owner_slug, customer_id, name, phone, flat_or_address, plan_code, custom_price, active, start_date, end_date, report_token_hash, token_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(slug, cid, c.name, c.phone, c.flat_or_address, c.plan_code, String(c.custom_price || ''), 'Y', c.start_date, '', tokenHash, 1)
    );
    createdCustomers += 1;
    for (const v of grp.vehicles || []) {
      const vid = Core.nextId('V', vehIds, 3);
      vehIds.push(vid);
      stmts.push(
        db.prepare('INSERT INTO vehicles (owner_slug, vehicle_id, customer_id, number_plate, type, model, colour, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(slug, vid, cid, v.number_plate, v.type, v.model || '', v.colour || '', 'Y')
      );
      createdVehicles += 1;
    }
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await db.batch(stmts.slice(i, i + 50));
  }
  await logAudit(db, slug, actor.role, actor.id, 'owner.importCommit', slug, JSON.stringify({ rows: dry.counts.rows, customers: createdCustomers, vehicles: createdVehicles }), actor.deviceId);
  return { counts: dry.counts, created_customers: createdCustomers, created_vehicles: createdVehicles };
}

export async function ownerGetWelcomeQueue(db, slug) {
  const [customers, followups] = await Promise.all([readAll(db, 'customers', slug), readAll(db, 'followups', slug)]);
  const welcomed = {};
  for (const f of followups) {
    if (f.kind === 'welcome') welcomed[f.customer_id] = f.created_at;
  }
  const to_send = [], sent = [], no_phone = [];
  for (const c of customers) {
    if (c.active !== 'Y') continue;
    if (!c.phone) no_phone.push({ customer_id: c.customer_id, name: c.name });
    else if (welcomed[c.customer_id]) sent.push({ customer_id: c.customer_id, name: c.name, phone: c.phone, welcomed_at: welcomed[c.customer_id] });
    else to_send.push({ customer_id: c.customer_id, name: c.name, phone: c.phone });
  }
  return { to_send, sent, no_phone, as_of: nowIstIso() };
}

export async function ownerBuildWelcome(db, env, slug, payload) {
  const cid = String((payload && payload.customerId) || '').trim();
  const cust = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).first();
  if (!cust) throw new ApiError('NOT_FOUND', 'Customer not found.', false);
  const [settings, link] = await Promise.all([getSettings(db, slug), ownerGetReportLink(db, env, slug, { customerId: cid })]);
  const origin = String((payload && payload.origin) || '').replace(/\/+$/, '');
  const reportUrl = link.token ? `${origin}/r/?t=${encodeURIComponent(link.token)}&o=${encodeURIComponent(slug)}` : '';
  const msg = Core.buildWelcomeMessage({
    template: (settings && settings.welcome_template) || '',
    fields: {
      name: cust.name,
      business: (settings && settings.business_name) || 'Car Wash',
      owner_name: (settings && settings.owner_name) || 'Owner',
      link: reportUrl
    }
  });
  const cc = (settings && settings.default_country_code) || '91';
  return { name: cust.name, phone: cust.phone, country_code: cc, default_country_code: cc, message: msg };
}
