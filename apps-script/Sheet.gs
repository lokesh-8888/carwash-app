/**
 * File: apps-script/Sheet.gs
 * Purpose: Batched Google Sheet reads and writes with LockService
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Batch reads/writes (getValues/setValues); never read/write row-by-row; use LockService on writes (N-10).
 */

var TABLE_CACHE_TTL_SEC = 300;
var LOCK_WAIT_MS = 10000;

function getSS() {
  var sheetId = getScriptProp('SHEET_ID');
  if (!sheetId) {
    throw new AppError_('SERVER_ERROR', 'SHEET_ID is not configured in Script Properties.', false);
  }
  return SpreadsheetApp.openById(sheetId);
}

function tableCacheKey_(name) {
  return 'table_v1_' + name;
}

function clearTableCache(name) {
  CacheService.getScriptCache().remove(tableCacheKey_(name));
}

function readTable(name, options) {
  var headers = SCHEMA[name];
  if (!headers) {
    throw new AppError_('SERVER_ERROR', 'Unknown table: ' + name, false);
  }
  var useCache = (!options || options.useCache !== false) && CACHEABLE_TABS.indexOf(name) !== -1;
  var cache = CacheService.getScriptCache();
  if (useCache) {
    var cached = cache.get(tableCacheKey_(name));
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (e) {
        // Fall through to sheet read
      }
    }
  }

  var sheet = getSS().getSheetByName(name);
  if (!sheet) {
    return [];
  }
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  var values = sheet.getDataRange().getValues();
  var sheetHeaders = values[0];
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var rowArr = values[r];
    var obj = {};
    for (var c = 0; c < sheetHeaders.length; c++) {
      var colName = String(sheetHeaders[c]);
      obj[colName] = rowArr[c];
    }
    rows.push(obj);
  }

  if (useCache) {
    try {
      var serialized = JSON.stringify(rows);
      if (serialized.length < 95000) {
        cache.put(tableCacheKey_(name), serialized, TABLE_CACHE_TTL_SEC);
      }
    } catch (e2) {
      // Ignore cache size overflow
    }
  }
  return rows;
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) {
    throw new AppError_('BUSY', 'Server is busy. Please try again in a moment.', true);
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function appendRows(name, rowObjects) {
  var headers = SCHEMA[name];
  if (!headers) {
    throw new AppError_('SERVER_ERROR', 'Unknown table: ' + name, false);
  }
  if (!rowObjects || rowObjects.length === 0) {
    return 0;
  }

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName(name);
    if (!sheet) {
      throw new AppError_('SERVER_ERROR', 'Missing sheet tab: ' + name, false);
    }
    var matrix = rowObjects.map(function (obj) {
      return headers.map(function (h) {
        return Object.prototype.hasOwnProperty.call(obj, h) && obj[h] !== undefined ? obj[h] : '';
      });
    });
    var startRow = Math.max(sheet.getLastRow() + 1, 2);
    sheet.getRange(startRow, 1, matrix.length, headers.length).setValues(matrix);
    clearTableCache(name);
    return matrix.length;
  });
}

function updateRowByKey(name, keyCol, keyVal, patchObj) {
  if (APPEND_ONLY_TABS.indexOf(name) !== -1) {
    throw new AppError_('NOT_ALLOWED', name + ' is append-only and cannot be modified.', false);
  }
  var headers = SCHEMA[name];
  if (!headers) {
    throw new AppError_('SERVER_ERROR', 'Unknown table: ' + name, false);
  }
  var keyIdx = headers.indexOf(keyCol);
  if (keyIdx === -1) {
    throw new AppError_('SERVER_ERROR', 'Invalid key column: ' + keyCol, false);
  }

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName(name);
    if (!sheet) {
      throw new AppError_('SERVER_ERROR', 'Missing sheet tab: ' + name, false);
    }
    var values = sheet.getDataRange().getValues();
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][keyIdx]) === String(keyVal)) {
        var updated = values[r].slice();
        for (var c = 0; c < headers.length; c++) {
          var colName = headers[c];
          if (Object.prototype.hasOwnProperty.call(patchObj, colName)) {
            updated[c] = patchObj[colName];
          }
        }
        sheet.getRange(r + 1, 1, 1, headers.length).setValues([updated]);
        clearTableCache(name);
        return true;
      }
    }
    return false;
  });
}

function AppError_(code, message, retryable) {
  this.code = code;
  this.message = message;
  this.retryable = Boolean(retryable);
}
AppError_.prototype = Object.create(Error.prototype);
AppError_.prototype.constructor = AppError_;

