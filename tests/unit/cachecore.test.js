/**
 * File: tests/unit/cachecore.test.js
 * Purpose: Unit tests for apps-script/CacheCore.gs (chunking, all-or-nothing reads, versioned keys)
 * Owning phase: Performance engineering (Stage 2, D-PERF-1)
 * Rule: Pure unit tests only; test chunk boundaries, missing/corrupt chunks, and versioned keys.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadCacheCore() {
  const filePath = path.resolve(__dirname, '../../apps-script/CacheCore.gs');
  const code = fs.readFileSync(filePath, 'utf8');
  const sandbox = { console, Math, JSON, String, Number, Array, Object };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'CacheCore.gs' });
  return sandbox;
}

function makeFakeCache() {
  const store = new Map();
  return {
    store,
    get(k) { return store.has(k) ? store.get(k) : null; },
    getAll(keys) {
      const out = {};
      for (const k of keys) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    put(k, v) { store.set(k, String(v)); },
    putAll(obj) {
      for (const [k, v] of Object.entries(obj)) store.set(k, String(v));
    }
  };
}

test('buildVersionedTableKey includes sheetHash, tabName, and version (D-PERF-1)', () => {
  const C = loadCacheCore();
  const k1 = C.buildVersionedTableKey('abc123', 'Invoices', 4);
  const k2 = C.buildVersionedTableKey('abc123', 'Invoices', 5);
  const k3 = C.buildVersionedTableKey('def456', 'Invoices', 4);
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.match(k1, /abc123/);
  assert.match(k1, /Invoices/);
});

test('splitIntoCacheChunks handles below, exact, and above chunk limit', () => {
  const C = loadCacheCore();
  assert.equal(C.splitIntoCacheChunks('', 10).count, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(C.splitIntoCacheChunks('abcdefghij', 10))), { count: 1, chunks: ['abcdefghij'] });
  assert.deepEqual(JSON.parse(JSON.stringify(C.splitIntoCacheChunks('abcdefghijk', 10))), { count: 2, chunks: ['abcdefghij', 'k'] });
});

test('putChunkedToCache & getChunkedFromCache round-trip and enforce all-or-nothing on missing/corrupt chunks', () => {
  const C = loadCacheCore();
  const cache = makeFakeCache();
  const rows = [{ a: 1, b: 'hello' }, { a: 2, b: 'world' }];
  const baseKey = C.buildVersionedTableKey('h1', 'Invoices', 1);

  assert.equal(C.putChunkedToCache(cache, baseKey, JSON.stringify(rows), 60, 15), true);
  assert.deepEqual(C.getChunkedFromCache(cache, baseKey), rows);

  // Missing one chunk -> returns null (miss, never partial)
  cache.store.delete(baseKey + '_c1');
  assert.equal(C.getChunkedFromCache(cache, baseKey), null);

  // Corrupted JSON -> returns null
  C.putChunkedToCache(cache, baseKey, JSON.stringify(rows), 60, 15);
  cache.store.set(baseKey + '_c0', '{bad');
  assert.equal(C.getChunkedFromCache(cache, baseKey), null);

  // Zero / bad meta -> returns null
  cache.store.set(baseKey + '_meta', JSON.stringify({ v: 1, count: 0 }));
  assert.equal(C.getChunkedFromCache(cache, baseKey), null);
});
