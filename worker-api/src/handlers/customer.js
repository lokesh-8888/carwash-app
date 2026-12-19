/**
 * Customer report & wash photo handlers for Cloudflare Workers.
 */

import * as Core from '../core.js';
import { ApiError, getSettings, readAll, todayIstYmd } from '../db.js';
import { getPhotoFromR2 } from './worker.js';

export async function customerReport(db, slug, actor, payload) {
  const settings = await getSettings(db, slug);
  const todayYmd = todayIstYmd();
  const win = Core.monthWindow(payload && payload.month ? payload.month : '', todayYmd);
  const vehicles = await db.prepare('SELECT * FROM vehicles WHERE owner_slug = ? AND customer_id = ?').bind(slug, actor.id).all();
  const invoices = await db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, actor.id).all();
  const payments = await db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND customer_id = ?').bind(slug, actor.id).all();
  const washes = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND customer_id = ? AND washed_at >= ?')
    .bind(slug, actor.id, `${win.month}-01T00:00:00+05:30`).all();

  return Core.shapeReport({
    customer: actor.customer,
    vehicles: vehicles.results || [],
    washes: washes.results || [],
    invoices: invoices.results || [],
    payments: payments.results || [],
    settings: settings || {},
    month: win.month,
    today: todayYmd,
    asOf: new Date().toISOString()
  });
}

export async function customerWashPhoto(db, env, slug, actor, payload) {
  const washId = String((payload && payload.washId) || '').trim();
  if (!washId) throw new ApiError('BAD_REQUEST', 'washId is required.', false);
  const wash = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND wash_id = ? AND customer_id = ?')
    .bind(slug, washId, actor.id).first();
  if (!wash || !wash.photo_file_id) {
    throw new ApiError('NOT_FOUND', 'Photo not found.', false);
  }
  return getPhotoFromR2(db, env, slug, actor, { fileId: wash.photo_file_id });
}
