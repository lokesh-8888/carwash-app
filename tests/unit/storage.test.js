/**
 * File: tests/unit/storage.test.js
 * Purpose: Unit tests for web/shared/storage.js slug-namespaced device storage & migration (D-47)
 * Owning phase: Phase 6b (v0.0.7)
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    _dump() { return Object.fromEntries(map.entries()); }
  };
}

function loadStorageHelper(initialStorage = {}) {
  const localStorage = makeMockStorage(initialStorage);
  const sandbox = {
    console,
    JSON,
    RegExp,
    Error,
    String,
    Object,
    Array,
    Boolean,
    localStorage,
    window: null
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.resolve(__dirname, '../../web/shared/storage.js'), 'utf8');
  vm.runInContext(code, sandbox, { filename: 'storage.js' });
  return { api: sandbox.CarWashStorage, localStorage };
}

test('storage validates slugs and refuses reads/writes without a valid slug', () => {
  const { api } = loadStorageHelper();
  assert.equal(api.isValidSlug('test1'), true);
  assert.equal(api.isValidSlug('car-wash-01'), true);
  assert.equal(api.isValidSlug('a'), false);
  assert.equal(api.isValidSlug('Test1'), false);
  assert.equal(api.isValidSlug('../bad'), false);
  assert.equal(api.isValidSlug(''), false);
  assert.equal(api.isValidSlug(null), false);

  assert.throws(() => api.makeKey('', 'owner_session'), /slug/i);
  assert.throws(() => api.makeKey('BAD_SLUG', 'owner_session'), /slug/i);
  assert.throws(() => api.set('', 'owner_session', 'x'), /slug/i);
  assert.throws(() => api.workerDbName(''), /slug/i);
  assert.equal(api.get('', 'owner_session'), null);
  assert.equal(api.get('UPPER', 'owner_session'), null);
});

test('two slugs never see each other values and IndexedDB name includes slug', () => {
  const { api, localStorage } = loadStorageHelper();
  api.set('test1', 'owner_session', '{"token":"T1"}');
  api.set('test2', 'owner_session', '{"token":"T2"}');
  api.set('test1', 'lang', 'te');
  api.set('test2', 'lang', 'en');

  assert.equal(api.get('test1', 'owner_session'), '{"token":"T1"}');
  assert.equal(api.get('test2', 'owner_session'), '{"token":"T2"}');
  assert.equal(api.get('test1', 'lang'), 'te');
  assert.equal(api.get('test2', 'lang'), 'en');
  assert.equal(api.makeKey('test1', 'worker_session'), 'cw:test1:worker_session');
  assert.equal(api.workerDbName('test1'), 'cw_worker_db_test1');
  assert.equal(api.workerDbName('test2'), 'cw_worker_db_test2');
  assert.notEqual(api.workerDbName('test1'), api.workerDbName('test2'));

  api.remove('test1', 'owner_session');
  assert.equal(api.get('test1', 'owner_session'), null);
  assert.equal(api.get('test2', 'owner_session'), '{"token":"T2"}');
  assert.equal(localStorage.getItem('cw:test1:owner_session'), null);
});

test('last-slug uses cw:last-slug only and migrates legacy keys once per slug', () => {
  const { api, localStorage } = loadStorageHelper({
    cw_owner_slug: 'test1',
    cw_owner_session: '{"token":"OLD_OWNER"}',
    cw_worker_session: '{"token":"OLD_WORKER"}',
    cw_device_id: 'dev_old',
    cw_lang: 'en',
    cw_notice_v1: '1',
    cw_worker_list_today: '{"dayKey":"2026-12-08"}',
    cw_worker_list_yesterday: '{"dayKey":"2026-12-07"}'
  });

  api.setLastSlug('test1');
  assert.equal(api.getLastSlug(), 'test1');
  assert.equal(localStorage.getItem('cw:last-slug'), 'test1');

  api.migrateLegacyKeys('test1');

  assert.equal(api.get('test1', 'owner_session'), '{"token":"OLD_OWNER"}');
  assert.equal(api.get('test1', 'worker_session'), '{"token":"OLD_WORKER"}');
  assert.equal(api.get('test1', 'device_id'), 'dev_old');
  assert.equal(api.get('test1', 'lang'), 'en');
  assert.equal(api.get('test1', 'notice_v1'), '1');
  assert.equal(api.get('test1', 'worker_list_today'), '{"dayKey":"2026-12-08"}');
  assert.equal(api.get('test1', 'worker_list_yesterday'), '{"dayKey":"2026-12-07"}');

  // Legacy un-namespaced keys are deleted after migration
  for (const oldKey of [
    'cw_owner_slug', 'cw_owner_session', 'cw_worker_session',
    'cw_device_id', 'cw_lang', 'cw_notice_v1',
    'cw_worker_list_today', 'cw_worker_list_yesterday'
  ]) {
    assert.equal(localStorage.getItem(oldKey), null, `${oldKey} should be deleted`);
  }

  // Migrating test2 afterwards does not inherit test1's migrated keys
  api.migrateLegacyKeys('test2');
  assert.equal(api.get('test2', 'owner_session'), null);
  assert.equal(api.get('test2', 'worker_session'), null);
});

test('migrateLegacyKeys with scoped keys moves only cw_notice_v1 without touching session keys', () => {
  const { api, localStorage } = loadStorageHelper({
    cw_owner_session: '{"token":"OWN"}',
    cw_worker_session: '{"token":"WRK"}',
    cw_notice_v1: '1'
  });

  api.migrateLegacyKeys('test1', ['cw_notice_v1']);
  assert.equal(api.get('test1', 'notice_v1'), '1');
  assert.equal(localStorage.getItem('cw_notice_v1'), null);
  assert.equal(api.get('test1', 'owner_session'), null);
  assert.equal(api.get('test1', 'worker_session'), null);
  assert.equal(localStorage.getItem('cw_owner_session'), '{"token":"OWN"}');
  assert.equal(localStorage.getItem('cw_worker_session'), '{"token":"WRK"}');
});

test('CarWashConfig keeps resolveOwnerSlug read-only and refuses invalid or placeholder ?o= without mutating cw:last-slug', async () => {
  const localStorage = makeMockStorage({ 'cw:last-slug': 'test1' });
  const ownersPayload = {
    owners: [
      { slug: 'test1', apiUrl: 'https://script.google.com/macros/s/T1/exec' },
      { slug: 'test2', apiUrl: 'PASTE_OWNER2_EXEC_URL_HERE' }
    ]
  };
  const sandbox = {
    console,
    JSON,
    RegExp,
    Error,
    String,
    Object,
    Array,
    Boolean,
    URLSearchParams,
    localStorage,
    location: { search: '?o=Test2', pathname: '/worker/' },
    fetch: async () => ({ ok: true, json: async () => ownersPayload }),
    window: null
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../web/shared/storage.js'), 'utf8'), sandbox, { filename: 'storage.js' });
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../web/shared/config.js'), 'utf8'), sandbox, { filename: 'config.js' });

  // resolveOwnerSlug must NOT mutate cw:last-slug
  assert.equal(sandbox.CarWashConfig.resolveOwnerSlug({ search: '?o=test2', pathname: '/worker/' }), 'test2');
  assert.equal(localStorage.getItem('cw:last-slug'), 'test1');

  // Invalid ?o= (uppercase/bad chars/empty) must throw and NOT fall back to owners[0]
  await assert.rejects(
    () => sandbox.CarWashConfig.getApiUrl({ location: { search: '?o=Test2', pathname: '/worker/' } }),
    /Invalid owner/i
  );
  await assert.rejects(
    () => sandbox.CarWashConfig.getApiUrl({ location: { search: '?o=', pathname: '/worker/' } }),
    /Invalid owner/i
  );
  assert.equal(localStorage.getItem('cw:last-slug'), 'test1');

  // Placeholder owner (?o=test2) must throw and NOT overwrite cw:last-slug
  await assert.rejects(
    () => sandbox.CarWashConfig.getApiUrl({ location: { search: '?o=test2', pathname: '/worker/' } }),
    /not set up yet/i
  );
  assert.equal(localStorage.getItem('cw:last-slug'), 'test1');

  // Valid owner updates cw:last-slug and returns apiUrl
  const url = await sandbox.CarWashConfig.getApiUrl({ location: { search: '?o=test1', pathname: '/worker/' } });
  assert.equal(url, 'https://script.google.com/macros/s/T1/exec');
  assert.equal(localStorage.getItem('cw:last-slug'), 'test1');
});
