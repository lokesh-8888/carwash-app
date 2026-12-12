/**
 * Google Drive photo storage, against an in-memory fake of the Drive REST API (global fetch is stubbed).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../worker-api/src/index.js';
import { _resetDriveCaches } from '../../worker-api/src/drive.js';
import { createLocalEnv } from '../../worker-api/scripts/local-server.mjs';

const JPEG_BYTES = Buffer.from('fake-jpeg-bytes-for-drive-test');
const TINY_JPEG = 'data:image/jpeg;base64,' + JPEG_BYTES.toString('base64');

function fakeDrive() {
  const files = new Map();
  const calls = [];
  let nextId = 1;
  let down = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes('googleapis.com')) return realFetch(input, init);
    calls.push(`${init.method || 'GET'} ${url.replace(/https:\/\/[^/]+/, '')}`);
    if (down) return new Response('{"error":"backendError"}', { status: 503 });
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const form = new URLSearchParams(init.body);
      assert.equal(form.get('grant_type'), 'refresh_token');
      return Response.json({ access_token: 'ya29.fake', expires_in: 3599 });
    }
    assert.equal(init.headers.Authorization, 'Bearer ya29.fake');
    const id = () => `DriveFile${String(nextId++).padStart(6, '0')}abcdef`;
    if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
      const raw = Buffer.from(init.body);
      const text = raw.toString('latin1');
      const meta = JSON.parse(text.slice(text.indexOf('{'), text.indexOf('}') + 1));
      const start = raw.indexOf('\r\n\r\n', raw.indexOf('Content-Type: image/jpeg')) + 4;
      const end = raw.lastIndexOf('\r\n--');
      const fid = id();
      files.set(fid, { ...meta, bytes: raw.subarray(start, end) });
      return Response.json({ id: fid });
    }
    const m = url.match(/\/drive\/v3\/files\/([^?]+)/);
    if (url.includes('/drive/v3/about')) {
      return Response.json({ storageQuota: { limit: '16106127360', usage: '1610612736' } });
    }
    if (!m && (init.method === 'POST')) {
      const meta = JSON.parse(init.body);
      const fid = id();
      files.set(fid, meta);
      return Response.json({ id: fid });
    }
    const fid = decodeURIComponent(m[1]);
    if (!files.has(fid)) return new Response('{}', { status: 404 });
    if (init.method === 'DELETE') { files.delete(fid); return new Response(null, { status: 204 }); }
    return new Response(files.get(fid).bytes, { headers: { 'Content-Type': 'image/jpeg' } });
  };
  return { files, calls, setDown: (v) => { down = v; }, restore: () => { globalThis.fetch = realFetch; } };
}

async function setup() {
  _resetDriveCaches();
  const local = await createLocalEnv();
  Object.assign(local.env, { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csecret', GOOGLE_REFRESH_TOKEN: 'rtoken' });
  const call = async (action, payload = {}) => (await worker.fetch(new Request('https://api.test/', {
    method: 'POST', body: JSON.stringify({ action, slug: 'test1', ...payload })
  }), local.env)).json();
  const owner = (await call('login.owner', { pin: '654321', deviceId: 'dev-o' })).data.token;
  const wtok = (await call('login.worker', { name: 'Ramesh', pin: '1111', deviceId: 'dev-w' })).data.token;
  return { ...local, call, owner, wtok };
}

test('wash photos go to Drive in CarWash Photos/<slug>/<month>, and are served back privately', async (t) => {
  const drive = fakeDrive();
  t.after(drive.restore);
  const { call, wtok, owner, tokens, sqlite } = await setup();

  const res = await call('worker.logWash', { token: wtok, washId: 'wash-drive-000000001', vehicleId: 'V001', photoBase64: TINY_JPEG });
  assert.equal(res.ok, true, JSON.stringify(res));
  const row = sqlite.prepare("SELECT photo_file_id FROM washes WHERE wash_id = 'wash-drive-000000001'").get();
  const file = drive.files.get(row.photo_file_id);
  assert.ok(file, 'photo stored in Drive');
  assert.deepEqual(Buffer.from(file.bytes), JPEG_BYTES);
  assert.equal(file.name, 'wash-drive-000000001.jpg');
  const folders = [...drive.files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.folder').map((f) => f.name);
  assert.deepEqual(folders.slice(0, 2), ['CarWash Photos', 'test1']);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM photos').get().n, 0, 'nothing stored in D1');

  // Second wash reuses the cached folders: one upload call, no folder creation.
  const before = drive.calls.length;
  await call('worker.logWash', { token: wtok, washId: 'wash-drive-000000002', vehicleId: 'V002', photoBase64: TINY_JPEG });
  assert.deepEqual(drive.calls.slice(before).map((c) => c.split('?')[0]), ['POST /upload/drive/v3/files']);

  const pic = await call('customer.washPhoto', { customerToken: tokens.CW001, washId: 'wash-drive-000000001' });
  assert.equal(pic.data.dataUrl, TINY_JPEG);
  const ownerPic = await call('getPhoto', { token: owner, fileId: row.photo_file_id });
  assert.equal(ownerPic.data.dataUrl, TINY_JPEG);

  const shot = await call('uploadPhoto', { token: owner, base64: TINY_JPEG, fileName: 'pay_abc.jpg', folderMonth: '2026-12' });
  assert.ok(drive.files.has(shot.data.fileId), 'payment screenshot in Drive');

  const home = await call('owner.getHome', { token: owner });
  assert.equal(home.data.drive.available, true);
  assert.equal(home.data.drive.percent, 10);
});

test('cleanup deletes expired photos from Drive; Drive outage keeps the wash queued (retryable)', async (t) => {
  const drive = fakeDrive();
  t.after(drive.restore);
  const { call, wtok, env, sqlite } = await setup();
  await call('worker.logWash', { token: wtok, washId: 'wash-drive-000000010', vehicleId: 'V001', photoBase64: TINY_JPEG });
  const fid = sqlite.prepare("SELECT photo_file_id FROM washes WHERE wash_id = 'wash-drive-000000010'").get().photo_file_id;
  sqlite.prepare("UPDATE washes SET washed_at = '2026-01-01T08:00:00+05:30' WHERE wash_id = 'wash-drive-000000010'").run();

  await worker.scheduled({ cron: '30 20 * * *' }, env);
  assert.equal(drive.files.has(fid), false, 'expired photo deleted from Drive');
  assert.equal(sqlite.prepare("SELECT photo_deleted FROM washes WHERE wash_id = 'wash-drive-000000010'").get().photo_deleted, 'Y');

  drive.setDown(true);
  _resetDriveCaches();
  const fail = await call('worker.logWash', { token: wtok, washId: 'wash-drive-000000011', vehicleId: 'V002', photoBase64: TINY_JPEG });
  assert.equal(fail.ok, false);
  assert.equal(fail.error.code, 'SERVER_ERROR');
  assert.equal(fail.error.retryable, true, 'worker app keeps it in the offline queue and retries');
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM washes WHERE wash_id = 'wash-drive-000000011'").get().n, 0);
});
