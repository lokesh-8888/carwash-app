/**
 * Worker & photo handlers for Cloudflare Workers (same contract as the v1 API, checked by scripts/api-tests-worker.js).
 * Photos go to Google Drive when GOOGLE_* secrets are set (see ../drive.js); otherwise (local dev/tests)
 * they go to the D1 `photos` table. Photos already in D1 stay readable either way.
 */

import * as Core from '../core.js';
import { generateId } from '../crypto.js';
import { driveDelete, driveDownload, driveEnabled, driveUpload, isDriveFileId } from '../drive.js';
import {
  ApiError,
  PHOTO_MAX_BYTES,
  base64ToBytes,
  bytesToBase64,
  getSettings,
  isUniqueConstraintError,
  logAudit,
  nowIstIso,
  readAll,
  readWashesSince,
  rethrowCoreError
} from '../db.js';

function countWorkerWashesForDay(washes, workerId, dayIst) {
  let n = 0;
  for (const w of washes) {
    if (String(w.worker_id) === String(workerId) && String(w.washed_at || '').slice(0, 10) === dayIst) n++;
  }
  return n;
}

export async function workerListVehicles(db, slug) {
  const [vehicles, customers] = await Promise.all([readAll(db, 'vehicles', slug), readAll(db, 'customers', slug)]);
  const activeNames = {};
  for (const c of customers) {
    if (String(c.active) === 'Y') activeNames[String(c.customer_id)] = String(c.name || '');
  }
  const list = [];
  for (const v of vehicles) {
    const cid = String(v.customer_id);
    if (String(v.active) === 'Y' && Object.prototype.hasOwnProperty.call(activeNames, cid)) {
      list.push({
        vehicle_id: String(v.vehicle_id),
        type: String(v.type),
        plate_last4: String(v.number_plate || '').slice(-4),
        customer_display_name: activeNames[cid]
      });
    }
  }
  return { vehicles: list };
}

export async function workerListToday(db, slug, actor, payload) {
  const nowMs = Date.now();
  const dayIst = payload && payload.day === 'yesterday' ? Core.yesterdayIst(nowMs) : Core.istDay(nowMs);
  const [vehicles, customers, washes] = await Promise.all([
    readAll(db, 'vehicles', slug),
    readAll(db, 'customers', slug),
    readWashesSince(db, slug, `${dayIst}T00:00:00+05:30`)
  ]);
  const built = Core.buildTodayList({ vehicles, customers, washesToday: washes, workerId: actor.id, dayIst });
  return { day: dayIst, server_time: nowIstIso(nowMs), my_count: built.my_count, vehicles: built.vehicles };
}

export async function workerMyCount(db, slug, actor) {
  const dayIst = Core.istDay(Date.now());
  const res = await db.prepare('SELECT COUNT(*) AS n FROM washes WHERE owner_slug = ? AND worker_id = ? AND washed_at >= ? AND washed_at < ?')
    .bind(slug, String(actor.id), `${dayIst}T00:00:00+05:30`, `${dayIst}T99`).first();
  return { day: dayIst, my_count: Number((res && res.n) || 0) };
}

function decodePhoto(base64Input) {
  const raw = String(base64Input || '').trim();
  if (!raw) throw new ApiError('BAD_REQUEST', 'Missing base64 image data.', false);
  const clean = raw.replace(/^data:[^;,]+;base64,/, '');
  let bytes;
  try {
    bytes = base64ToBytes(clean);
  } catch {
    throw new ApiError('BAD_REQUEST', 'Photo data is not valid base64.', false);
  }
  if (bytes.byteLength === 0) throw new ApiError('BAD_REQUEST', 'Missing base64 image data.', false);
  if (bytes.byteLength > PHOTO_MAX_BYTES) throw new ApiError('BAD_REQUEST', 'Photo exceeds 300 KB limit.', false);
  return { clean, bytes, sizeBytes: bytes.byteLength };
}

function photoInsertStmt(db, slug, fileId, clean) {
  return db.prepare('INSERT INTO photos (file_id, owner_slug, content_type, data_b64, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(fileId, slug, 'image/jpeg', clean, nowIstIso());
}

/** Store a decoded photo; returns its fileId (a Drive file ID, or a D1 key containing '/'). */
async function storePhoto(db, env, slug, folderMonth, name, decoded) {
  if (driveEnabled(env)) {
    return driveUpload(env, db, { slug, folderMonth, name, bytes: decoded.bytes });
  }
  const fileId = `${slug}/${folderMonth}/${name}`;
  await photoInsertStmt(db, slug, fileId, decoded.clean).run();
  return fileId;
}

/** Delete a stored photo wherever it lives (used by cleanup and failed wash saves). */
export async function deleteStoredPhoto(db, env, slug, fileId) {
  if (!fileId) return;
  const res = await db.prepare('DELETE FROM photos WHERE owner_slug = ? AND file_id = ?').bind(slug, fileId).run();
  if ((!res.meta || !res.meta.changes) && isDriveFileId(fileId) && driveEnabled(env)) {
    await driveDelete(env, fileId);
  }
}

/** uploadPhoto action (payment screenshots). Payload: { base64, fileName, folderMonth }. */
export async function uploadPhoto(db, env, slug, payload) {
  const decoded = decodePhoto(payload && (payload.base64 || payload.photoBase64));
  const folderMonth = String((payload && payload.folderMonth) || '').trim();
  if (!/^\d{4}-\d{2}$/.test(folderMonth)) {
    throw new ApiError('BAD_REQUEST', 'folderMonth must be in YYYY-MM format.', false);
  }
  let name = String((payload && payload.fileName) || 'photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  if (!/\.jpe?g$/i.test(name)) name += '.jpg';
  name = `${generateId('ph')}-${name}`;
  const fileId = await storePhoto(db, env, slug, folderMonth, name, decoded);
  return { fileId, sizeBytes: decoded.sizeBytes };
}

async function readPhotoDataUrl(db, env, slug, fileId) {
  const row = await db.prepare('SELECT content_type, data_b64 FROM photos WHERE owner_slug = ? AND file_id = ?').bind(slug, fileId).first();
  if (row) {
    return {
      dataUrl: `data:${row.content_type || 'image/jpeg'};base64,${row.data_b64}`,
      sizeBytes: Math.floor((String(row.data_b64).length * 3) / 4)
    };
  }
  if (isDriveFileId(fileId) && driveEnabled(env)) {
    const file = await driveDownload(env, fileId);
    if (!file) return null;
    return { dataUrl: `data:${file.mimeType};base64,${bytesToBase64(file.bytes)}`, sizeBytes: file.bytes.byteLength };
  }
  return null;
}

async function assertPhotoVisible(db, slug, wash) {
  const settings = await getSettings(db, slug);
  const retentionDays = Number((settings && settings.photo_retention_days) || 90);
  const state = Core.photoState({
    wash: { photo_deleted: wash.photo_deleted, photo_file_id: wash.photo_file_id, washed_at: String(wash.washed_at || '').slice(0, 10) },
    retentionDays,
    today: Core.istDay(Date.now())
  });
  if (String(wash.photo_deleted) === 'Y' || state === 'removed' || !String(wash.photo_file_id || '').trim()) {
    throw new ApiError('NOT_FOUND', 'Photo removed.', false);
  }
}

/** getPhoto (owner / customer): only photos referenced by a wash, with customer scoping (S-10, S-11, S-17). */
export async function getPhoto(db, env, slug, actor, payload) {
  const fileId = String((payload && payload.fileId) || '').trim();
  if (!fileId) throw new ApiError('BAD_REQUEST', 'Missing fileId.', false);
  const wash = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND photo_file_id = ?').bind(slug, fileId).first();
  if (!wash) throw new ApiError('NOT_FOUND', 'Photo not found.', false);
  if (actor.role === 'customer' && String(wash.customer_id) !== String(actor.id)) {
    throw new ApiError('NOT_ALLOWED', 'Not allowed to access this photo.', false);
  }
  await assertPhotoVisible(db, slug, wash);
  const photo = await readPhotoDataUrl(db, env, slug, fileId);
  if (!photo) throw new ApiError('NOT_FOUND', 'Photo removed.', false);
  return { fileId, isThumbnail: false, sizeBytes: photo.sizeBytes, dataUrl: photo.dataUrl };
}

/** customer.washPhoto: by washId, scoped to the customer. */
export async function customerWashPhoto(db, env, slug, actor, payload) {
  const washId = String((payload && payload.washId) || '').trim();
  if (!washId) throw new ApiError('BAD_REQUEST', 'washId is required.', false);
  const wash = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND wash_id = ?').bind(slug, washId).first();
  if (!wash || String(wash.customer_id) !== String(actor.id)) {
    throw new ApiError('NOT_FOUND', 'Photo not found.', false);
  }
  await assertPhotoVisible(db, slug, wash);
  const photo = await readPhotoDataUrl(db, env, slug, wash.photo_file_id);
  if (!photo) throw new ApiError('NOT_FOUND', 'Photo removed.', false);
  return { wash_id: String(wash.wash_id), isThumbnail: false, sizeBytes: photo.sizeBytes, dataUrl: photo.dataUrl };
}

export async function workerLogWash(db, env, slug, actor, payload) {
  let valid;
  try {
    valid = Core.validateLogWash(payload);
  } catch (err) {
    rethrowCoreError(err);
  }

  const vehicle = await db.prepare(
    `SELECT v.* FROM vehicles v JOIN customers c ON c.owner_slug = v.owner_slug AND c.customer_id = v.customer_id
     WHERE v.owner_slug = ? AND v.vehicle_id = ? AND v.active = 'Y' AND c.active = 'Y'`
  ).bind(slug, valid.vehicleId).first();
  if (!vehicle) throw new ApiError('NOT_FOUND', 'Vehicle not found or inactive.', false);

  const nowMs = Date.now();
  const resolved = Core.resolveWashedAt({ day: valid.day, capturedAt: valid.capturedAt, now: nowMs });

  const dupResult = (existing, washes) => ({
    wash_id: String(existing.wash_id),
    washed_at: existing.washed_at,
    duplicate: true,
    my_count: countWorkerWashesForDay(washes, actor.id, resolved.dayIst)
  });

  // Duplicate checks (same washId ever, or same vehicle on the same IST day unless confirmAgain).
  const byId = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND wash_id = ?').bind(slug, valid.washId).first();
  const dayWashes = await readWashesSince(db, slug, `${resolved.dayIst}T00:00:00+05:30`);
  if (byId) return dupResult(byId, dayWashes);
  const decision = Core.decideDuplicate({
    existingWashes: dayWashes,
    washId: valid.washId,
    vehicleId: valid.vehicleId,
    dayIst: resolved.dayIst,
    confirmAgain: valid.confirmAgain
  });
  if (decision.decision === 'DUPLICATE_ID') return dupResult(decision.existing, dayWashes);
  if (decision.decision === 'ALREADY_WASHED') {
    throw new ApiError('ALREADY_WASHED', `Already washed at ${decision.existingWashedAt}`, false);
  }

  const decoded = decodePhoto(valid.photoBase64);
  const washInsert = (fileId) => db.prepare(
    'INSERT INTO washes (owner_slug, wash_id, vehicle_id, customer_id, worker_id, washed_at, photo_file_id, photo_deleted, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(slug, valid.washId, valid.vehicleId, String(vehicle.customer_id), String(actor.id), resolved.washedAt, fileId, 'N', resolved.source);

  const onSaveError = async (err, fileId) => {
    if (isUniqueConstraintError(err)) {
      // Concurrent retry of the same washId won the race.
      const existing = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND wash_id = ?').bind(slug, valid.washId).first();
      if (existing) {
        if (fileId && fileId !== existing.photo_file_id) await deleteStoredPhoto(db, env, slug, fileId).catch(() => {});
        return dupResult(existing, await readWashesSince(db, slug, `${resolved.dayIst}T00:00:00+05:30`));
      }
    }
    if (fileId) await deleteStoredPhoto(db, env, slug, fileId).catch(() => {});
    if (err instanceof ApiError) throw err;
    throw new ApiError('SERVER_ERROR', 'Could not save wash. Please try again.', true);
  };

  if (driveEnabled(env)) {
    // Upload to Drive first (outside any DB write, like Apps Script D-14), then record the wash.
    const fileId = await driveUpload(env, db, { slug, folderMonth: resolved.dayIst.slice(0, 7), name: `${valid.washId}.jpg`, bytes: decoded.bytes });
    try {
      await washInsert(fileId).run();
    } catch (err) {
      return onSaveError(err, fileId);
    }
  } else {
    // D1 storage: photo + wash row in one atomic batch.
    const fileId = `${slug}/${resolved.dayIst.slice(0, 7)}/${valid.washId}.jpg`;
    try {
      await db.batch([photoInsertStmt(db, slug, fileId, decoded.clean), washInsert(fileId)]);
    } catch (err) {
      return onSaveError(err, '');
    }
  }

  if (valid.day === 'yesterday' || resolved.adjusted || valid.confirmAgain) {
    const notes = [];
    if (valid.day === 'yesterday') notes.push(`late submitted_at=${nowIstIso(nowMs)}`);
    if (resolved.adjusted) notes.push('clock_adjusted');
    if (valid.confirmAgain) notes.push('confirmAgain');
    await logAudit(db, slug, actor.role, actor.id, 'worker.logWash', valid.vehicleId, notes.join('; '), actor.deviceId);
  }

  return {
    wash_id: valid.washId,
    washed_at: resolved.washedAt,
    duplicate: false,
    my_count: countWorkerWashesForDay(dayWashes, actor.id, resolved.dayIst) + 1
  };
}
