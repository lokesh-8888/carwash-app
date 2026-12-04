/**
 * File: web/worker/queue.js
 * Purpose: IndexedDB offline wash queue (W-5, N-5)
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Never delete a queue item until the server confirms it. Warn if IndexedDB is unavailable.
 */

(function (global) {
  'use strict';

  var DB_NAME = 'cw_worker_db';
  var DB_VERSION = 1;
  var STORE_NAME = 'wash_queue';

  function openDb() {
    return new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('INDEXEDDB_UNAVAILABLE'));
        return;
      }
      var req = global.indexedDB.open(DB_NAME, DB_VERSION);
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

  async function withStore(mode, fn) {
    var db = await openDb();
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
    });
  }

  async function add(item) {
    return withStore('readwrite', function (store) {
      return store.put(item);
    });
  }

  async function update(item) {
    return withStore('readwrite', function (store) {
      return store.put(item);
    });
  }

  async function remove(washId) {
    return withStore('readwrite', function (store) {
      return store.delete(washId);
    });
  }

  async function getAll() {
    var items = await withStore('readonly', function (store) {
      return store.getAll();
    });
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

