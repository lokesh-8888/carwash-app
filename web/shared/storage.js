/**
 * File: web/shared/storage.js
 * Purpose: Slug-namespaced localStorage, legacy key migration, and IndexedDB naming (D-47)
 * Owning phase: Phase 6b (v0.0.7)
 * Rule: Never read or write tenant-scoped data without a validated slug; cw:last-slug is the only un-namespaced key.
 */

(function (global) {
  'use strict';

  var SLUG_RE = /^[a-z0-9-]{2,40}$/;
  var LAST_SLUG_KEY = 'cw:last-slug';
  var LEGACY_MAP = [
    ['cw_owner_session', 'owner_session'],
    ['cw_worker_session', 'worker_session'],
    ['cw_device_id', 'device_id'],
    ['cw_lang', 'lang'],
    ['cw_notice_v1', 'notice_v1'],
    ['cw_worker_list_today', 'worker_list_today'],
    ['cw_worker_list_yesterday', 'worker_list_yesterday']
  ];

  function isValidSlug(slug) {
    return typeof slug === 'string' && SLUG_RE.test(slug);
  }

  function assertSlug(slug) {
    if (!isValidSlug(slug)) {
      throw new Error('Valid owner slug is required for device storage.');
    }
    return slug;
  }

  function makeKey(slug, name) {
    var validSlug = assertSlug(slug);
    var cleanName = String(name || '').trim();
    if (!cleanName) {
      throw new Error('Storage key name is required.');
    }
    return 'cw:' + validSlug + ':' + cleanName;
  }

  function workerDbName(slug) {
    return 'cw_worker_db_' + assertSlug(slug);
  }

  function listCacheKey(slug, mode) {
    return makeKey(slug, 'worker_list_' + String(mode || 'today'));
  }

  function get(slug, name) {
    if (!isValidSlug(slug)) return null;
    try {
      return global.localStorage.getItem(makeKey(slug, name));
    } catch (e) {
      return null;
    }
  }

  function set(slug, name, value) {
    var k = makeKey(slug, name);
    global.localStorage.setItem(k, String(value));
  }

  function remove(slug, name) {
    if (!isValidSlug(slug)) return;
    try {
      global.localStorage.removeItem(makeKey(slug, name));
    } catch (e) {}
  }

  function getJson(slug, name) {
    var raw = get(slug, name);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function setJson(slug, name, value) {
    set(slug, name, JSON.stringify(value));
  }

  function getLastSlug() {
    try {
      var val = (global.localStorage.getItem(LAST_SLUG_KEY) || '').trim();
      return isValidSlug(val) ? val : null;
    } catch (e) {
      return null;
    }
  }

  function setLastSlug(slug) {
    var valid = assertSlug(slug);
    try {
      global.localStorage.setItem(LAST_SLUG_KEY, valid);
    } catch (e) {}
    return valid;
  }

  function migrateLegacyKeys(slug, onlyOldKeys) {
    var valid = assertSlug(slug);
    var filterSet = Array.isArray(onlyOldKeys) ? onlyOldKeys : null;
    try {
      for (var i = 0; i < LEGACY_MAP.length; i++) {
        var oldKey = LEGACY_MAP[i][0];
        if (filterSet && filterSet.indexOf(oldKey) === -1) continue;
        var newName = LEGACY_MAP[i][1];
        var oldVal = global.localStorage.getItem(oldKey);
        if (oldVal !== null) {
          if (global.localStorage.getItem(makeKey(valid, newName)) === null) {
            global.localStorage.setItem(makeKey(valid, newName), oldVal);
          }
          global.localStorage.removeItem(oldKey);
        }
      }
      if (!filterSet || filterSet.indexOf('cw_owner_slug') !== -1) {
        global.localStorage.removeItem('cw_owner_slug');
      }
    } catch (e) {}
  }

  global.CarWashStorage = {
    isValidSlug: isValidSlug,
    makeKey: makeKey,
    workerDbName: workerDbName,
    listCacheKey: listCacheKey,
    get: get,
    set: set,
    remove: remove,
    getJson: getJson,
    setJson: setJson,
    getLastSlug: getLastSlug,
    setLastSlug: setLastSlug,
    migrateLegacyKeys: migrateLegacyKeys
  };
})(typeof window !== 'undefined' ? window : globalThis);
