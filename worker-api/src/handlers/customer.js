/**
 * Customer report handler for Cloudflare Workers (same contract as the v1 report API, checked by scripts/api-tests-report.js).
 */

import * as Core from '../core.js';
import { ApiError, getSettings, nowIstIso, readWashesSince, rethrowCoreError, todayIstYmd } from '../db.js';

export { customerWashPhoto } from './worker.js';

export async function customerReport(db, slug, actor, payload) {
  const todayYmd = todayIstYmd();
  let win;
  try {
    win = Core.monthWindow(payload && payload.month, todayYmd);
  } catch (err) {
    rethrowCoreError(err);
  }
  const cid = String((actor.customer && actor.customer.customer_id) || '').trim();
  if (!cid) throw new ApiError('UNAUTHENTICATED', 'Link not valid.', false);

  const [settings, firstWash, vehicles, invoices, payments, washes] = await Promise.all([
    getSettings(db, slug),
    db.prepare('SELECT MIN(washed_at) AS first FROM washes WHERE owner_slug = ?').bind(slug).first(),
    db.prepare('SELECT * FROM vehicles WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    db.prepare('SELECT * FROM invoices WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    db.prepare('SELECT * FROM payments WHERE owner_slug = ? AND customer_id = ?').bind(slug, cid).all(),
    readWashesSince(db, slug, `${win.startDate}T00:00:00+05:30`)
  ]);

  // If the owner never set "Logging started on", days before the first wash ever recorded in the app
  // show as "not recorded yet" instead of a misleading red "not washed".
  const s = { ...(settings || {}) };
  if (!s.logging_started_on && firstWash && firstWash.first) {
    s.logging_started_on = String(firstWash.first).slice(0, 10);
  }

  return Core.shapeReport({
    asOf: nowIstIso(),
    today: todayYmd,
    month: win.month,
    settings: s,
    customer: actor.customer,
    vehicles: vehicles.results || [],
    washes: washes.filter((w) => String(w.customer_id) === cid),
    invoices: invoices.results || [],
    payments: payments.results || []
  });
}
