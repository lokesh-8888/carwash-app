/**
 * Cloudflare Worker entrypoint: fetch() router + scheduled() cron (billing & 90-day R2 cleanup).
 */

import * as Core from './core.js';
import { canRoleAccess } from './crypto.js';
import { authenticateRequest, loginOwner, loginWorker, ownerChangePin } from './auth.js';
import { ApiError, VERSION, getSettings, nowIstIso, todayIstYmd } from './db.js';
import { getPhotoFromR2, uploadPhotoToR2, workerListToday, workerListVehicles, workerLogWash, workerMyCount } from './handlers/worker.js';
import { customerReport, customerWashPhoto } from './handlers/customer.js';
import * as Owner from './handlers/owner.js';

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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

async function dispatch(db, env, slug, action, payload) {
  if (!Core.validateApiAction(action)) {
    throw new ApiError('NOT_ALLOWED', 'Action not allowed.', false);
  }
  const actor = await authenticateRequest(db, env, slug, payload, action);
  if (!canRoleAccess(action, actor.role)) {
    throw new ApiError('NOT_ALLOWED', 'You are not allowed to perform this action.', false);
  }

  switch (action) {
    case 'ping': return { ok: true, version: VERSION, ts: nowIstIso(), backend: 'cloudflare-workers-d1-r2' };
    case 'login.worker': return loginWorker(db, env, slug, payload);
    case 'login.owner': return loginOwner(db, env, slug, payload);
    case 'session.whoami': return { role: actor.role, id: actor.id };

    case 'worker.listVehicles': return workerListVehicles(db, slug);
    case 'worker.listToday': return workerListToday(db, slug, actor, payload);
    case 'worker.logWash': return workerLogWash(db, env, slug, actor, payload);
    case 'worker.myCount': return workerMyCount(db, slug, actor, payload);
    case 'uploadPhoto': return { fileId: await uploadPhotoToR2(env, slug, 'uploads', payload.photoBase64 || payload.base64, payload.contentType) };
    case 'getPhoto': return getPhotoFromR2(db, env, slug, actor, payload);

    case 'customer.report': return customerReport(db, slug, actor, payload);
    case 'customer.washPhoto': return customerWashPhoto(db, env, slug, actor, payload);

    case 'owner.bootstrap': return Owner.ownerBootstrap(db, slug);
    case 'owner.getCustomerBundle': return Owner.ownerGetCustomerBundle(db, env, slug, payload);
    case 'owner.getSettings': {
      const s = await getSettings(db, slug);
      return { settings: s ? { ...s, owner_pin_hash: undefined } : null };
    }
    case 'owner.listCustomers': return Owner.ownerListCustomers(db, slug);
    case 'owner.listCustomerDirectory': return Owner.ownerListCustomerDirectory(db, slug);
    case 'owner.listWorkers': return Owner.ownerListWorkers(db, slug);
    case 'owner.listPlans': return Owner.ownerListPlans(db, slug);
    case 'owner.getHome': return Owner.ownerGetHome(db, slug);
    case 'owner.listDues': return Owner.ownerListDues(db, slug, payload);
    case 'owner.getCustomer': return Owner.ownerGetCustomer(db, slug, payload);
    case 'owner.listInvoices': return Owner.ownerListInvoices(db, slug, payload);
    case 'owner.getInvoice': return Owner.ownerGetInvoice(db, slug, payload);
    case 'owner.previewInvoices': return Owner.ownerPreviewInvoices(db, slug, payload);
    case 'owner.runInvoices': return Owner.ownerRunInvoices(db, slug, actor, payload);
    case 'owner.updateInvoiceAmount': return Owner.ownerUpdateInvoiceAmount(db, slug, actor, payload);
    case 'owner.markInvoiceSent': return Owner.ownerMarkInvoiceSent(db, slug, actor, payload);
    case 'owner.recordPayment': return Owner.ownerRecordPayment(db, slug, actor, payload);
    case 'owner.reversePayment': return Owner.ownerReversePayment(db, slug, actor, payload);
    case 'owner.listPayments': return Owner.ownerListPayments(db, slug, payload);
    case 'owner.createPlan': return Owner.ownerCreatePlan(db, slug, actor, payload);
    case 'owner.updatePlan': return Owner.ownerUpdatePlan(db, slug, actor, payload);
    case 'owner.createCustomer': return Owner.ownerCreateCustomer(db, env, slug, actor, payload);
    case 'owner.updateCustomer': return Owner.ownerUpdateCustomer(db, slug, actor, payload);
    case 'owner.stopCustomer': return Owner.ownerStopCustomer(db, slug, actor, payload);
    case 'owner.reactivateCustomer': return Owner.ownerReactivateCustomer(db, slug, actor, payload);
    case 'owner.addVehicle': return Owner.ownerAddVehicle(db, slug, actor, payload);
    case 'owner.updateVehicle': return Owner.ownerUpdateVehicle(db, slug, actor, payload);
    case 'owner.deactivateVehicle': return Owner.ownerSetVehicleActive(db, slug, actor, payload, 'N');
    case 'owner.reactivateVehicle': return Owner.ownerSetVehicleActive(db, slug, actor, payload, 'Y');
    case 'owner.addFollowup': return Owner.ownerAddFollowup(db, slug, actor, payload, 'note');
    case 'owner.completeFollowup': return Owner.ownerAddFollowup(db, slug, actor, payload, 'followup_done');
    case 'owner.listFollowups': return Owner.ownerListFollowups(db, slug);
    case 'owner.customerNotes': return Owner.ownerCustomerNotes(db, slug, payload);
    case 'owner.getReminderQueue': return Owner.ownerGetReminderQueue(db, slug);
    case 'owner.buildReminder': return Owner.ownerBuildReminder(db, env, slug, payload);
    case 'owner.logReminder': return Owner.ownerAddFollowup(db, slug, actor, { ...payload, note: `Reminder sent (${payload.invoiceRef || ''})` }, 'reminder');
    case 'owner.getReportLink': return Owner.ownerGetReportLink(db, env, slug, payload);
    case 'owner.regenerateReportLink':
    case 'owner.regenerateCustomerToken': return Owner.ownerRegenerateReportLink(db, env, slug, actor, payload);
    case 'owner.createWorker': return Owner.ownerCreateWorker(db, env, slug, actor, payload);
    case 'owner.resetWorkerPin': return Owner.ownerResetWorkerPin(db, env, slug, actor, payload);
    case 'owner.deactivateWorker': return Owner.ownerSetWorkerActive(db, slug, actor, payload, 'N');
    case 'owner.reactivateWorker': return Owner.ownerSetWorkerActive(db, slug, actor, payload, 'Y');
    case 'owner.workerWashCounts': return Owner.ownerWorkerWashCounts(db, slug, payload);
    case 'owner.updateSettings': return Owner.ownerUpdateSettings(db, slug, actor, payload);
    case 'owner.changeVpa': return Owner.ownerChangeVpa(db, env, slug, actor, payload);
    case 'owner.changePin': return ownerChangePin(db, env, slug, actor, payload);
    case 'owner.exportCsv': return Owner.ownerExportCsv(db, slug, payload);
    case 'owner.exportMonth': return Owner.ownerExportMonth(db, slug, payload);
    case 'owner.importDryRun': return Owner.ownerImportDryRun(db, slug, payload);
    case 'owner.importCommit': return Owner.ownerImportCommit(db, env, slug, actor, payload);
    case 'owner.getWelcomeQueue': return Owner.ownerGetWelcomeQueue(db, slug);
    case 'owner.buildWelcome': return Owner.ownerBuildWelcome(db, env, slug, payload);
    case 'owner.logWelcome': return Owner.ownerAddFollowup(db, slug, actor, { ...payload, note: 'Welcome link sent' }, 'welcome');
    default:
      throw new ApiError('NOT_ALLOWED', 'Action not allowed.', false);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method === 'GET') {
      return jsonResponse(request, 200, { ok: true, data: { status: 'ready', version: VERSION } });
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
      const url = new URL(request.url);
      const clean = Core.sanitizePayloadObject(parsed);
      const action = String(clean.action || '').trim();
      const slug = String(clean.slug || url.searchParams.get('o') || env.DEFAULT_OWNER_SLUG || 'test1').trim();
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

  async scheduled(event, env) {
    const todayYmd = todayIstYmd();
    const todayDay = parseInt(todayYmd.slice(8, 10), 10);
    const settingsRes = await env.DB.prepare('SELECT * FROM settings').all();
    for (const s of settingsRes.results || []) {
      const slug = s.owner_slug;
      try {
        // 1. 90-day photo cleanup
        const retention = Number(s.photo_retention_days || 90);
        const washesRes = await env.DB.prepare('SELECT wash_id, photo_file_id, photo_deleted, washed_at FROM washes WHERE owner_slug = ? AND photo_deleted = ?')
          .bind(slug, 'N').all();
        const toDelete = (washesRes.results || []).filter((w) =>
          w.photo_file_id && Core.photoState({ wash: w, retentionDays: retention, today: todayYmd }) === 'removed'
        );
        for (const w of toDelete) {
          await env.DB.prepare('DELETE FROM photos WHERE owner_slug = ? AND file_id = ?').bind(slug, w.photo_file_id).run();
          await env.DB.prepare('UPDATE washes SET photo_deleted = ? WHERE owner_slug = ? AND wash_id = ?').bind('Y', slug, w.wash_id).run();
        }
        await env.DB.prepare('UPDATE settings SET last_cleanup_at = ? WHERE owner_slug = ?').bind(nowIstIso(), slug).run();
        // 2. Monthly billing check
        if (todayDay === Number(s.billing_day || 1)) {
          await Owner.ownerRunInvoices(env.DB, slug, { role: 'system', id: 'CRON', deviceId: '' }, {});
        }
      } catch (err) {
        console.error(JSON.stringify({ event: 'scheduled_owner_error', slug, message: String(err && err.message || err) }));
      }
    }
  }
};
