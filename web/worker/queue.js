/**
 * File: web/worker/queue.js
 * Purpose: Slug-namespaced IndexedDB offline wash queue (W-5, N-5, D-47)
 * Owning phase: Phase 3 / Phase 6b (v0.0.7)
 * Rule: Never delete a queue item until the server confirms it; database name always includes owner slug.
 */

(function (global) {
    'use strict';

  var DB_VERSION = 1;
  var STORE_NAME = 'wash_queue';

  function resolveDbName(slugOpt) {
    var slug = slugOpt;
    if (!slug && global.CarWashConfig && typeof global.CarWashConfig.resolveOwnerSlug === 'function') {
      slug = global.CarWashConfig.resolveOwnerSlug();
    }
    if (!global.CarWashStorage || !global.CarWashStorage.isValidSlug(slug)) {
      throw new Error('Valid owner slug is required for WorkerQueue.');
    }
    return global.CarWashStorage.workerDbName(slug);
  }

  function openDb(slugOpt) {
    return new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('INDEXEDDB_UNAVAILABLE'));
        return;
      }
      var dbName;
      try {
        dbName = resolveDbName(slugOpt);
      } catch (err) {
        reject(err);
        return;
      }
      var req = global.indexedDB.open(dbName, DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'washId' });
        }
      };
      req.onsuccess = function (e) {
        resolve(e.target.result);
      };
      req.onerror = function () {
        reject(req.error || new Error('INDEXEDDB_ERROR'));
      };
    });
  }

  async function withStore(mode, fn, slugOpt) {
    var db = await openDb(slugOpt);
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE_NAME, mode);
      var store = tx.objectStore(STORE_NAME);
      var req = fn(store);
      tx.oncomplete = function () {
        db.close();
        resolve(req && req.result !== undefined ? req.result : undefined);
      };
      tx.onerror = function () {
        db.close();
        reject(tx.error || new Error('INDEXEDDB_TX_ERROR'));
      };
      tx.onabort = function () {
        db.close();
        reject(tx.error || new Error('INDEXEDDB_ABORTED'));
      };
    });
  }

  async function add(item, slugOpt) {
    return withStore('readwrite', function (store) {
      return store.put(item);
    }, slugOpt);
  }

  async function update(item, slugOpt) {
    return withStore('readwrite', function (store) {
      return store.put(item);
    }, slugOpt);
  }

  async function remove(washId, slugOpt) {
    return withStore('readwrite', function (store) {
      return store.delete(washId);
    }, slugOpt);
  }

  async function getAll(slugOpt) {
    var items = await withStore('readonly', function (store) {
      return store.getAll();
    }, slugOpt);
    return (items || []).slice().sort(function (a, b) {
      return String(a.capturedAt || '').localeCompare(String(b.capturedAt || ''));
    });
  }

    global.WorkerQueue = {
        openDb: openDb,
        add: add,
        update: update,
        remove: remove,
        getAll: getAll
    };
})(typeof window !== 'undefined' ? window : globalThis);
