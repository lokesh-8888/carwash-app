/**
 * Worker & R2 Photo handlers for Cloudflare Workers.
 */

import * as Core from '../core.js';
import { generateId } from '../crypto.js';
import { ApiError, PHOTO_MAX_BYTES, base64ToBytes, bytesToBase64, logAudit, nowIstIso, readAll, rethrowCoreError } from '../db.js';

export async function publicLoginInfo(db, slug) {
  const [settings, workersRes] = await Promise.all([
    db.prepare('SELECT business_name FROM settings WHERE owner_slug = ?').bind(slug).first(),
    db.prepare('SELECT name FROM workers WHERE owner_slug = ? AND active = ? ORDER BY name').bind(slug, 'Y').all()
  ]);
  return {
    business_name: (settings && settings.business_name) || '',
    workers: (workersRes.results || []).map((w) => ({ name: String(w.name || '') })).filter((w) => w.name)
  };
}

export async function workerListVehicles(db, slug) {
  const vehicles = await readAll(db, 'vehicles', slug);
  const customers = await readAll(db, 'customers', slug);
  const res = Core.buildTodayList({ vehicles, customers, washesToday: [], dayIst: Core.istDay(Date.now()), workerId: '' });
  return { vehicles: res.vehicles };
}

export async function workerListToday(db, slug, actor, payload) {
  const nowMs = Date.now();
  const day = payload && payload.day === 'yesterday' ? 'yesterday' : 'today';
  const targetDay = day === 'yesterday' ? Core.yesterdayIst(nowMs) : Core.istDay(nowMs);
  const vehicles = await readAll(db, 'vehicles', slug);
  const customers = await readAll(db, 'customers', slug);
  const sinceIso = `${Core.yesterdayIst(nowMs - 86400000)}T00:00:00+05:30`;
  const washesRes = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND washed_at >= ?').bind(slug, sinceIso).all();
  return Core.buildTodayList({
    vehicles,
    customers,
    washesToday: washesRes.results || [],
    dayIst: targetDay,
    workerId: actor.id
  });
}

export async function workerMyCount(db, slug, actor, payload) {
  const res = await workerListToday(db, slug, actor, payload);
  return { my_count: res.my_count };
}

export async function uploadPhotoToR2(env, slug, prefix, base64Data, contentType = 'image/jpeg') {
  if (!base64Data) throw new ApiError('BAD_REQUEST', 'photoBase64 is required.', false);
  const cleanB64 = String(base64Data).replace(/^data:[^;]+;base64,/, '').trim();
  const bytes = base64ToBytes(cleanB64);
  if (bytes.byteLength > PHOTO_MAX_BYTES) {
    throw new ApiError('BAD_REQUEST', 'Photo exceeds 300 KB limit.', false);
  }
  const fileId = `${slug}/${prefix}/${generateId('ph')}.jpg`;
  await env.DB.prepare(
    'INSERT INTO photos (file_id, owner_slug, content_type, data_b64, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(fileId, slug, contentType, cleanB64, nowIstIso()).run();
  return fileId;
}

export async function getPhotoFromR2(db, env, slug, actor, payload) {
  const fileId = String((payload && payload.fileId) || '').trim();
  if (!fileId) throw new ApiError('BAD_REQUEST', 'fileId is required.', false);

  const wash = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND photo_file_id = ?').bind(slug, fileId).first();
  if (wash) {
    if (wash.photo_deleted === 'Y') throw new ApiError('NOT_FOUND', 'Photo removed.', false);
    if (actor.role === 'customer' && wash.customer_id !== actor.id) {
      throw new ApiError('NOT_FOUND', 'Photo not found.', false);
    }
    const settings = await db.prepare('SELECT photo_retention_days FROM settings WHERE owner_slug = ?').bind(slug).first();
    const retention = Number((settings && settings.photo_retention_days) || 90);
    if (Core.photoState({ wash, retentionDays: retention, today: Core.istDay(Date.now()) }) === 'removed') {
      throw new ApiError('NOT_FOUND', 'Photo removed.', false);
    }
  } else if (actor.role === 'customer') {
    throw new ApiError('NOT_FOUND', 'Photo not found.', false);
  }

  const row = await db.prepare('SELECT content_type, data_b64 FROM photos WHERE owner_slug = ? AND file_id = ?').bind(slug, fileId).first();
  if (!row) throw new ApiError('NOT_FOUND', 'Photo not found.', false);
  const contentType = row.content_type || 'image/jpeg';
  return {
    fileId,
    contentType,
    base64: row.data_b64,
    dataUrl: `data:${contentType};base64,${row.data_b64}`
  };
}

export async function workerLogWash(db, env, slug, actor, payload) {
  const nowMs = Date.now();
  let validated;
  let resolved;
  try {
    validated = Core.validateLogWash({
      washId: payload.washId,
      vehicleId: payload.vehicleId,
      photoBase64: payload.photoBase64,
      capturedAt: payload.capturedAt,
      day: payload.day,
      confirmAgain: payload.confirmAgain
    });
    resolved = Core.resolveWashedAt({
      day: validated.day,
      capturedAt: validated.capturedAt,
      now: nowMs
    });
  } catch (err) {
    rethrowCoreError(err);
  }

  const existingById = await db.prepare('SELECT wash_id, vehicle_id, washed_at FROM washes WHERE owner_slug = ? AND wash_id = ?')
    .bind(slug, validated.washId).first();
  if (existingById) {
    const todayRes = await workerListToday(db, slug, actor, { day: validated.day });
    return { duplicate: true, wash: existingById, my_count: todayRes.my_count };
  }

  const vehicle = await db.prepare('SELECT * FROM vehicles WHERE owner_slug = ? AND vehicle_id = ? AND active = ?')
    .bind(slug, validated.vehicleId, 'Y').first();
  if (!vehicle) throw new ApiError('NOT_FOUND', 'Vehicle not found or inactive.', false);

  const customer = await db.prepare('SELECT * FROM customers WHERE owner_slug = ? AND customer_id = ? AND active = ?')
    .bind(slug, vehicle.customer_id, 'Y').first();
  if (!customer) throw new ApiError('NOT_FOUND', 'Customer not found or inactive.', false);

  const targetDay = resolved.washedAt.slice(0, 10);
  const recentWashes = await db.prepare('SELECT * FROM washes WHERE owner_slug = ? AND vehicle_id = ? AND washed_at >= ?')
    .bind(slug, validated.vehicleId, `${targetDay}T00:00:00+05:30`).all();

  const decision = Core.decideDuplicate({
    washId: validated.washId,
    vehicleId: validated.vehicleId,
    dayIst: targetDay,
    confirmAgain: validated.confirmAgain,
    existingWashes: recentWashes.results || []
  });
  if (decision.decision === 'ALREADY_WASHED') {
    throw new ApiError('ALREADY_WASHED', `Already washed at ${decision.existingWashedAt}`, false);
  }

  const fileId = await uploadPhotoToR2(env, slug, 'washes', validated.photoBase64);
  const source = validated.day === 'yesterday' ? 'late' : 'app';

  try {
    await db.prepare(
      'INSERT INTO washes (owner_slug, wash_id, vehicle_id, customer_id, worker_id, washed_at, photo_file_id, photo_deleted, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(slug, validated.washId, vehicle.vehicle_id, customer.customer_id, actor.id, resolved.washedAt, fileId, 'N', source).run();
  } catch (err) {
    if (fileId) {
      try {
        await env.DB.prepare('DELETE FROM photos WHERE owner_slug = ? AND file_id = ?').bind(slug, fileId).run();
      } catch {}
    }
    throw err;
  }

  await logAudit(db, slug, actor.role, actor.id, 'worker.logWash', validated.washId, `${vehicle.vehicle_id} ${source}`, actor.deviceId);
  const todayRes = await workerListToday(db, slug, actor, { day: validated.day });
  return {
    duplicate: false,
    wash: {
      wash_id: validated.washId,
      vehicle_id: vehicle.vehicle_id,
      washed_at: resolved.washedAt,
      photo_file_id: fileId,
      source
    },
    my_count: todayRes.my_count
  };
}
