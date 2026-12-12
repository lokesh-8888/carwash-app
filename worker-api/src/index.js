/**
 * Cloudflare Worker entrypoint: fetch() router + scheduled() cron (billing & 90-day R2 cleanup).
 */

import * as Core from './core.js';
import { canRoleAccess } from './crypto.js';
import { authenticateRequest, loginOwner, loginWorker, ownerChangePin } from './auth.js';
import { ApiError, VERSION, nowIstIso, rethrowCoreError, todayIstYmd } from './db.js';
import { deleteStoredPhoto, getPhoto, uploadPhoto, workerListToday, workerListVehicles, workerLogWash, workerMyCount } from './handlers/worker.js';
import { customerReport, customerWashPhoto } from './handlers/customer.js';
import * as Owner from './handlers/owner.js';

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function jsonResponse(request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request)
    }
  });
}

const SLUG_RE = /^[a-z0-9-]{2,40}$/;

async function dispatch(db, env, slug, action, payload) {
  try {
    Core.validateApiAction(action);
  } catch (err) {
    rethrowCoreError(err);
  }
  if (!canRoleAccess(action, 'public') && !Core.ROLE_PERMISSIONS[action]) {
    throw new ApiError('NOT_ALLOWED', 'Not allowed.', false);
  }
  const actor = await authenticateRequest(db, env, slug, payload, action);
  if (!canRoleAccess(action, actor.role)) {
    throw new ApiError('NOT_ALLOWED', 'Not allowed.', false);
  }

  switch (action) {
    case 'ping': return { serverTimeIst: nowIstIso(), version: VERSION, backend: 'cloudflare-workers-d1' };
    case 'echo': return { echo: payload };
    case 'login.worker': return loginWorker(db, env, slug, payload);
    case 'login.owner': return loginOwner(db, env, slug, payload);
    case 'session.whoami': return { role: actor.role, id: actor.id };

    case 'worker.listVehicles': return workerListVehicles(db, slug);
    case 'worker.listToday': return workerListToday(db, slug, actor, payload);
    case 'worker.logWash': return workerLogWash(db, env, slug, actor, payload);
    case 'worker.myCount': return workerMyCount(db, slug, actor);
    case 'uploadPhoto': return uploadPhoto(db, env, slug, payload);
    case 'getPhoto': return getPhoto(db, env, slug, actor, payload);

    case 'customer.report': return customerReport(db, slug, actor, payload);
    case 'customer.washPhoto': return customerWashPhoto(db, env, slug, actor, payload);

    case 'owner.getSettings': return Owner.ownerGetSettings(db, slug);
    case 'owner.bootstrap': return Owner.ownerBootstrap(db, env, slug);
    case 'owner.getCustomerBundle': return Owner.ownerGetCustomerBundle(db, env, slug, payload);
    case 'owner.listCustomers': return Owner.ownerListCustomers(db, slug);
    case 'owner.listWorkers': return Owner.ownerListWorkers(db, slug);
    case 'owner.changePin': return ownerChangePin(db, env, slug, actor, payload);
    case 'owner.regenerateCustomerToken': return Owner.ownerRegenerateCustomerToken(db, env, slug, actor, payload);
    case 'owner.deactivateWorker': return Owner.ownerDeactivateWorker(db, slug, actor, payload);
    case 'owner.previewInvoices': return Owner.ownerPreviewInvoices(db, slug, payload);
    case 'owner.runInvoices': return Owner.ownerRunInvoices(db, slug, actor, payload);
    case 'owner.listInvoices': return Owner.ownerListInvoices(db, slug, payload);
    case 'owner.getInvoice': return Owner.ownerGetInvoice(db, slug, payload);
    case 'owner.updateInvoiceAmount': return Owner.ownerUpdateInvoiceAmount(db, slug, actor, payload);
    case 'owner.markInvoiceSent': return Owner.ownerMarkInvoiceSent(db, slug, actor, payload);
    case 'owner.recordPayment': return Owner.ownerRecordPayment(db, slug, actor, payload);
    case 'owner.reversePayment': return Owner.ownerReversePayment(db, slug, actor, payload);
    case 'owner.listPayments': return Owner.ownerListPayments(db, slug, payload);
    case 'owner.getHome': return Owner.ownerGetHome(db, env, slug);
    case 'owner.listDues': return Owner.ownerListDues(db, slug, payload);
    case 'owner.getCustomer': return Owner.ownerGetCustomer(db, slug, payload);
    case 'owner.listCustomerDirectory': return Owner.ownerListCustomerDirectory(db, slug);
    case 'owner.createCustomer': return Owner.ownerCreateCustomer(db, env, slug, actor, payload);
    case 'owner.updateCustomer': return Owner.ownerUpdateCustomer(db, slug, actor, payload);
    case 'owner.stopCustomer': return Owner.ownerStopCustomer(db, slug, actor, payload);
    case 'owner.reactivateCustomer': return Owner.ownerReactivateCustomer(db, slug, actor, payload);
    case 'owner.addVehicle': return Owner.ownerAddVehicle(db, slug, actor, payload);
    case 'owner.updateVehicle': return Owner.ownerUpdateVehicle(db, slug, actor, payload);
    case 'owner.deactivateVehicle': return Owner.ownerSetVehicleActive(db, slug, actor, payload, 'N');
    case 'owner.reactivateVehicle': return Owner.ownerSetVehicleActive(db, slug, actor, payload, 'Y');
    case 'owner.listPlans': return Owner.ownerListPlans(db, slug);
    case 'owner.createPlan': return Owner.ownerCreatePlan(db, slug, actor, payload);
    case 'owner.updatePlan': return Owner.ownerUpdatePlan(db, slug, actor, payload);
    case 'owner.createWorker': return Owner.ownerCreateWorker(db, env, slug, actor, payload);
    case 'owner.resetWorkerPin': return Owner.ownerResetWorkerPin(db, env, slug, actor, payload);
    case 'owner.reactivateWorker': return Owner.ownerReactivateWorker(db, slug, actor, payload);
    case 'owner.workerWashCounts': return Owner.ownerWorkerWashCounts(db, slug, payload);
    case 'owner.updateSettings': return Owner.ownerUpdateSettings(db, slug, actor, payload);
    case 'owner.changeVpa': return Owner.ownerChangeVpa(db, env, slug, actor, payload);
    case 'owner.getReportLink': return Owner.ownerGetReportLink(db, env, slug, payload);
    case 'owner.addFollowup': return Owner.ownerAddFollowup(db, slug, actor, payload);
    case 'owner.completeFollowup': return Owner.ownerCompleteFollowup(db, slug, actor, payload);
    case 'owner.listFollowups': return Owner.ownerListFollowups(db, slug);
    case 'owner.getReminderQueue': return Owner.ownerGetReminderQueue(db, slug);
    case 'owner.buildReminder': return Owner.ownerBuildReminder(db, env, slug, payload);
    case 'owner.logReminder': return Owner.ownerLogReminder(db, slug, actor, payload);
    case 'owner.customerNotes': return Owner.ownerCustomerNotes(db, slug, payload);
    case 'owner.exportMonth': return Owner.ownerExportMonth(db, slug, payload);
    case 'owner.importDryRun': return Owner.ownerImportDryRun(db, slug, payload);
    case 'owner.importCommit': return Owner.ownerImportCommit(db, env, slug, actor, payload);
    case 'owner.getWelcomeQueue': return Owner.ownerGetWelcomeQueue(db, slug);
    case 'owner.buildWelcome': return Owner.ownerBuildWelcome(db, env, slug, payload);
    case 'owner.logWelcome': return Owner.ownerLogWelcome(db, slug, actor, payload);
    default:
      throw new ApiError('NOT_ALLOWED', 'Not allowed.', false);
  }
}

async function runPhotoCleanup(env, s, todayYmd) {
  const slug = s.owner_slug;
  const retention = Number(s.photo_retention_days || 90);
  const cutoff = Core.addDaysYmd_(todayYmd, -(retention + 1));
  const res = await env.DB.prepare(
    "SELECT wash_id, photo_file_id, photo_deleted, washed_at FROM washes WHERE owner_slug = ? AND photo_deleted = 'N' AND washed_at < ?"
  ).bind(slug, `${cutoff}T99`).all();
  const toDelete = (res.results || []).filter((w) =>
    w.photo_file_id && Core.photoState({ wash: { ...w, washed_at: String(w.washed_at).slice(0, 10) }, retentionDays: retention, today: todayYmd }) === 'removed'
  );
  let removed = 0;
  for (const w of toDelete) {
    try {
      // Drive (or D1) delete first; mark the wash only once the photo is really gone, so a failure retries tomorrow.
      await deleteStoredPhoto(env.DB, env, slug, w.photo_file_id);
      await env.DB.prepare("UPDATE washes SET photo_deleted = 'Y' WHERE owner_slug = ? AND wash_id = ?").bind(slug, w.wash_id).run();
      removed++;
    } catch (err) {
      console.error(JSON.stringify({ event: 'photo_delete_failed', slug, wash_id: w.wash_id, message: String((err && err.message) || err) }));
    }
  }
  await env.DB.prepare('UPDATE settings SET last_cleanup_at = ? WHERE owner_slug = ?').bind(nowIstIso(), slug).run();
  await env.DB.prepare('DELETE FROM idempotency WHERE owner_slug = ? AND created_at_ms < ?').bind(slug, Date.now() - 86400000).run();
  return removed;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method === 'GET') {
      return jsonResponse(request, 200, { ok: true, data: { service: 'carwash' } });
    }
    if (request.method !== 'POST') {
      return jsonResponse(request, 405, { ok: false, error: { code: 'NOT_ALLOWED', message: 'Method not allowed.', retryable: false } });
    }

    try {
      const raw = await request.text();
      if (raw.length > 700000) {
        throw new ApiError('BAD_REQUEST', 'Request payload too large.', false);
      }
      let parsed;
      try {
        parsed = JSON.parse(raw || '{}');
      } catch {
        throw new ApiError('BAD_REQUEST', 'Invalid JSON body.', false);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new ApiError('BAD_REQUEST', 'Invalid JSON body.', false);
      }
      const url = new URL(request.url);
      let clean;
      try {
        clean = Core.sanitizePayloadObject(parsed);
      } catch (err) {
        rethrowCoreError(err);
      }
      if (typeof clean.action !== 'string') {
        throw new ApiError('BAD_REQUEST', 'Invalid action.', false);
      }
      const action = clean.action.trim();
      // The web app sends `slug` in every request; ?o= and DEFAULT_OWNER_SLUG are fallbacks for tools/tests.
      const slug = String(clean.slug || url.searchParams.get('o') || env.DEFAULT_OWNER_SLUG || '').trim();
      if (!SLUG_RE.test(slug)) {
        throw new ApiError('BAD_REQUEST', 'Missing or invalid owner.', false);
      }
      const data = await dispatch(env.DB, env, slug, action, clean);
      return jsonResponse(request, 200, { ok: true, data });
    } catch (err) {
      if (err instanceof ApiError) {
        return jsonResponse(request, 200, {
          ok: false,
          error: { code: err.code, message: err.message, retryable: Boolean(err.retryable) }
        });
      }
      console.error(JSON.stringify({ event: 'unhandled_error', message: String(err && err.message || err) }));
      return jsonResponse(request, 200, {
        ok: false,
        error: { code: 'SERVER_ERROR', message: 'Internal server error.', retryable: true }
      });
    }
  },

  async scheduled(event, env, ctx) {
    // "30 20 * * *" UTC = 02:00 IST photo cleanup; "0 0 * * *" UTC = 05:30 IST billing check.
    const isCleanup = event.cron === '30 20 * * *';
    const todayYmd = todayIstYmd();
    const todayDay = parseInt(todayYmd.slice(8, 10), 10);
    const settingsRes = await env.DB.prepare('SELECT * FROM settings').all();
    for (const s of settingsRes.results || []) {
      try {
        if (isCleanup) {
          const removed = await runPhotoCleanup(env, s, todayYmd);
          console.log(JSON.stringify({ event: 'photo_cleanup', slug: s.owner_slug, removed }));
        } else if (todayDay === Number(s.billing_day || 1)) {
          const out = await Owner.ownerRunInvoices(env.DB, s.owner_slug, { role: 'system', id: 'CRON', deviceId: '' }, {});
          console.log(JSON.stringify({ event: 'billing_run', slug: s.owner_slug, summary: out.summary }));
        }
      } catch (err) {
        // One owner's failure (e.g. month before first_billing_month) must not stop the others.
        console.error(JSON.stringify({ event: 'cron_owner_failed', slug: s.owner_slug, cron: event.cron, message: String((err && err.message) || err) }));
      }
    }
  }
};
