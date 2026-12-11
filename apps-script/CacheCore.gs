/**
 * File: apps-script/CacheCore.gs
 * Purpose: Pure chunked versioned cache helpers for CacheService (D-PERF-1)
 * Owning phase: Performance engineering (Stage 2)
 * Rule: Pure functions only, no Apps Script services, all-or-nothing chunk reads, TTL <= 60s for money tabs.
 */

var CACHE_CHUNK_MAX_CHARS = 90000;
var MONEY_CACHE_TTL_SEC = 60;

function buildVersionedTableKey(sheetHash, tabName, version) {
  return 'tv3_' + String(sheetHash || 'nosheet') + '_' + String(tabName || '') + '_v' + String(version || 0);
}

function splitIntoCacheChunks(serialized, maxChunkChars) {
  if (typeof serialized !== 'string') return null;
  var limit = maxChunkChars && maxChunkChars > 0 ? Math.floor(maxChunkChars) : CACHE_CHUNK_MAX_CHARS;
  if (serialized.length <= limit) {
    return { count: 1, chunks: [serialized] };
  }
  var chunks = [];
  for (var i = 0; i < serialized.length; i += limit) {
    chunks.push(serialized.slice(i, i + limit));
  }
  return { count: chunks.length, chunks: chunks };
}

function putChunkedToCache(cacheAdapter, baseKey, serialized, ttlSec, maxChunkChars) {
  if (!cacheAdapter || !baseKey || typeof serialized !== 'string') return false;
  var split = splitIntoCacheChunks(serialized, maxChunkChars);
  if (!split || split.count <= 0) return false;
  var ttl = Number(ttlSec) > 0 ? Math.min(Number(ttlSec), 300) : MONEY_CACHE_TTL_SEC;
  var bundle = {};
  bundle[baseKey + '_meta'] = JSON.stringify({ v: 1, count: split.count });
  for (var i = 0; i < split.chunks.length; i++) {
    bundle[baseKey + '_c' + i] = split.chunks[i];
  }
  if (typeof cacheAdapter.putAll === 'function') {
    cacheAdapter.putAll(bundle, ttl);
  } else {
    var keys = Object.keys(bundle);
    for (var k = 0; k < keys.length; k++) {
      cacheAdapter.put(keys[k], bundle[keys[k]], ttl);
    }
  }
  return true;
}

function getChunkedFromCache(cacheAdapter, baseKey) {
  if (!cacheAdapter || !baseKey) return null;
  var metaRaw = cacheAdapter.get(baseKey + '_meta');
  if (!metaRaw) return null;
  var meta;
  try {
    meta = JSON.parse(metaRaw);
  } catch (e) {
    return null;
  }
  if (!meta || meta.v !== 1 || !Number.isInteger(meta.count) || meta.count <= 0) {
    return null;
  }

  var keys = [];
  for (var i = 0; i < meta.count; i++) {
    keys.push(baseKey + '_c' + i);
  }
  var map = null;
  if (typeof cacheAdapter.getAll === 'function') {
    map = cacheAdapter.getAll(keys);
  } else {
    map = {};
    for (var j = 0; j < keys.length; j++) {
      var val = cacheAdapter.get(keys[j]);
      if (val !== null && val !== undefined) map[keys[j]] = val;
    }
  }
  if (!map) return null;

  var parts = [];
  for (var k = 0; k < keys.length; k++) {
    var part = map[keys[k]];
    if (typeof part !== 'string') {
      return null;
    }
    parts.push(part);
  }
  try {
    return JSON.parse(parts.join(''));
  } catch (e2) {
    return null;
  }
}
