/**
 * Google Drive photo storage for the Worker (replaces Apps Script DriveApp).
 *
 * Auth: OAuth refresh token of the owner's Google account (Worker secrets GOOGLE_CLIENT_ID,
 * GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN; get the token once with scripts/google-auth.mjs).
 * Scope is drive.file: the app can only see and touch files it created itself, never the rest of the Drive.
 * Files are private (no sharing); the Worker proxies reads after its own permission checks.
 * Layout: My Drive / CarWash Photos / <owner slug> / <YYYY-MM> / <name>.jpg
 */

import { ApiError } from './db.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const ROOT_NAME = 'CarWash Photos';

let tokenCache = { token: '', expMs: 0 };
let quotaCache = { info: null, atMs: 0 };

export function driveEnabled(env) {
  return Boolean(env && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN);
}

/** Drive file IDs never contain '/'; photos kept in the D1 `photos` table (v2-alpha / local dev) do. */
export function isDriveFileId(fileId) {
  return /^[A-Za-z0-9_-]{10,}$/.test(String(fileId || ''));
}

function driveDown(detail) {
  console.error(JSON.stringify({ event: 'drive_error', detail: String(detail).slice(0, 300) }));
  return new ApiError('SERVER_ERROR', 'Photo storage (Google Drive) is not reachable right now. Please try again.', true);
}

async function accessToken(env) {
  if (tokenCache.token && Date.now() < tokenCache.expMs - 60000) return tokenCache.token;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token'
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    // invalid_grant = the Google sign-in was revoked or expired: run scripts/google-auth.mjs again.
    throw driveDown(`token ${res.status} ${body.error || ''}`);
  }
  tokenCache = { token: body.access_token, expMs: Date.now() + Number(body.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

async function driveFetch(env, url, init = {}) {
  const token = await accessToken(env);
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  if (res.status === 401) tokenCache = { token: '', expMs: 0 };
  return res;
}

async function createFolder(env, name, parentId) {
  const res = await driveFetch(env, `${API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}) })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.id) throw driveDown(`createFolder ${res.status}`);
  return body.id;
}

/** Folder IDs are cached in D1 (drive_folders) so each upload is a single Drive call. */
async function folderId(env, db, parts) {
  let parent = '';
  let path = '';
  for (const name of parts) {
    path = path ? `${path}/${name}` : name;
    const row = await db.prepare('SELECT folder_id FROM drive_folders WHERE path = ?').bind(path).first();
    if (row) {
      parent = row.folder_id;
      continue;
    }
    const id = await createFolder(env, name, parent);
    await db.prepare('INSERT OR IGNORE INTO drive_folders (path, folder_id) VALUES (?, ?)').bind(path, id).run();
    const kept = await db.prepare('SELECT folder_id FROM drive_folders WHERE path = ?').bind(path).first();
    parent = kept ? kept.folder_id : id;
  }
  return parent;
}

export async function driveUpload(env, db, { slug, folderMonth, name, bytes, mimeType = 'image/jpeg' }) {
  const parent = await folderId(env, db, [ROOT_NAME, slug, folderMonth]);
  const boundary = `cw${crypto.randomUUID().replace(/-/g, '')}`;
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name, parents: [parent], mimeType }) +
    `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
  );
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  const res = await driveFetch(env, UPLOAD, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.id) throw driveDown(`upload ${res.status}`);
  return out.id;
}

/** Returns { bytes, mimeType } or null when the file no longer exists. */
export async function driveDownload(env, fileId) {
  const res = await driveFetch(env, `${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  if (res.status === 404) return null;
  if (!res.ok) throw driveDown(`download ${res.status}`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), mimeType: res.headers.get('Content-Type') || 'image/jpeg' };
}

/** Permanent delete; a file that is already gone counts as deleted. */
export async function driveDelete(env, fileId) {
  const res = await driveFetch(env, `${API}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw driveDown(`delete ${res.status}`);
}

/** Drive usage for the owner Home card (cached 10 minutes, like Apps Script). Never throws. */
export async function driveUsage(env) {
  if (!driveEnabled(env)) return { available: false };
  if (quotaCache.info && Date.now() - quotaCache.atMs < 600000) return quotaCache.info;
  let info = { available: false };
  try {
    const res = await driveFetch(env, `${API}/about?fields=storageQuota(limit,usage)`);
    const q = res.ok ? (await res.json()).storageQuota || {} : {};
    const used = Number(q.usage || 0);
    const limit = Number(q.limit || 0);
    if (limit > 0) {
      const percent = Number(((used / limit) * 100).toFixed(1));
      info = { available: true, used_bytes: used, limit_bytes: limit, percent, warn: percent >= 80 };
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'drive_usage_failed', message: String(err && err.message) }));
  }
  quotaCache = { info, atMs: Date.now() };
  return info;
}

/** Test hook. */
export function _resetDriveCaches() {
  tokenCache = { token: '', expMs: 0 };
  quotaCache = { info: null, atMs: 0 };
}
