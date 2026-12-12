/**
 * File: apps-script/Sheet.gs
 * Purpose: Batched Google Sheet reads and writes with LockService
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Batch reads/writes (getValues/setValues); never read/write row-by-row; use LockService on writes (N-10).
 */

var TABLE_CACHE_TTL_SEC = 300;
var LOCK_WAIT_MS = 10000;
var MONEY_CACHEABLE_TABS = ['Invoices', 'Payments'];
var _cachedSS = null;
var _cachedSSId = '';

function getSS() {
  var sheetId = getScriptProp('SHEET_ID');
  if (!sheetId) {
    throw new AppError_('SERVER_ERROR', 'SHEET_ID is not configured in Script Properties.', false);
  }
  if (_cachedSS && _cachedSSId === sheetId) {
    return _cachedSS;
  }
  _cachedSS = SpreadsheetApp.openById(sheetId);
  _cachedSSId = sheetId;
  return _cachedSS;
}

function getSheetIdHash_(sheetIdOpt) {
  var sid = String(sheetIdOpt || getScriptProp('SHEET_ID') || '');
  if (!sid) return 'nosheet';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sid, Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < 4 && i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

function tableCacheKey_(name, sheetIdOpt) {
  return 'table_v2_' + getSheetIdHash_(sheetIdOpt) + '_' + name;
}

function getTableCacheVersion_(name) {
  var val = getScriptProp('CACHE_VER_' + name);
  return val ? parseInt(val, 10) || 0 : 0;
}

function bumpTableCacheVersion_(name) {
  if (!name) return 0;
  var next = getTableCacheVersion_(name) + 1;
  setScriptProp('CACHE_VER_' + name, String(next));
  return next;
}

function clearTableCache(name) {
  bumpTableCacheVersion_(name);
  var cache = CacheService.getScriptCache();
  cache.remove(tableCacheKey_(name));
  cache.remove('table_v1_' + name);
}

function clearAllTableCaches(extraSheetId) {
  _cachedSS = null;
  _cachedSSId = '';
  var cache = CacheService.getScriptCache();
  var keys = [];
  var allCached = CACHEABLE_TABS.concat(MONEY_CACHEABLE_TABS);
  for (var i = 0; i < allCached.length; i++) {
    var tab = allCached[i];
    bumpTableCacheVersion_(tab);
    keys.push(tableCacheKey_(tab));
    keys.push('table_v1_' + tab);
    if (extraSheetId) {
      keys.push(tableCacheKey_(tab, extraSheetId));
    }
  }
  if (keys.length > 0) {
    cache.removeAll(keys);
  }
}

/**
 * Formats free-text columns as plain text ('@') to prevent formula evaluation (D-49).
 */
function applyTextFormatToRange_(sheet, tabName, startRow, numRows) {
  if (!sheet || !FREE_TEXT_COLUMNS || !FREE_TEXT_COLUMNS[tabName]) return;
  if (startRow < 1 || numRows < 1) return;
  var headers = SCHEMA[tabName];
  if (!headers) return;
  var textCols = FREE_TEXT_COLUMNS[tabName];
  var colNums = [];
  for (var i = 0; i < textCols.length; i++) {
    var idx = headers.indexOf(textCols[i]);
    if (idx !== -1) colNums.push(idx + 1);
  }
  colNums.sort(function (a, b) { return a - b; });
  var r = 0;
  while (r < colNums.length) {
    var startCol = colNums[r];
    var span = 1;
    while (r + span < colNums.length && colNums[r + span] === startCol + span) {
      span++;
    }
    sheet.getRange(startRow, startCol, numRows, span).setNumberFormat('@');
    r += span;
  }
}

function applyTextFormatToSheetColumns_(sheet, tabName) {
  if (!sheet) return;
  applyTextFormatToRange_(sheet, tabName, 1, sheet.getMaxRows());
}

/**
 * Prefix leading formula triggers with "'" for free-text columns so Sheets never evaluates formulas on setValues() (D-49).
 */
function sanitizeCellForSheet_(tabName, colName, val) {
  if (typeof val !== 'string') return val;
  var cols = FREE_TEXT_COLUMNS[tabName];
  if (!cols || cols.indexOf(colName) === -1) return val;
  return isSheetFormulaLike(val) ? "'" + val : val;
}

function readTable(name, options) {
  var headers = SCHEMA[name];
  if (!headers) {
    throw new AppError_('SERVER_ERROR', 'Unknown table: ' + name, false);
  }
  var isMetaTab = CACHEABLE_TABS.indexOf(name) !== -1;
  var isMoneyTab = MONEY_CACHEABLE_TABS.indexOf(name) !== -1;
  var useCache = (!options || options.useCache !== false) && (isMetaTab || isMoneyTab);
  var cache = CacheService.getScriptCache();
  var baseKey = useCache ? buildVersionedTableKey(getSheetIdHash_(), name, getTableCacheVersion_(name)) : '';
  if (useCache) {
    var cachedRows = getChunkedFromCache(cache, baseKey);
    if (cachedRows) {
      return cachedRows;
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
  var lastCol = Math.max(sheet.getLastColumn(), headers.length);
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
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
      var ttlSec = isMoneyTab ? MONEY_CACHE_TTL_SEC : TABLE_CACHE_TTL_SEC;
      putChunkedToCache(cache, baseKey, JSON.stringify(rows), ttlSec, CACHE_CHUNK_MAX_CHARS);
    } catch (e2) {
      // Ignore cache size overflow
    }
  }
  return rows;
}

function readWashesSince(sinceIso, marginMs) {
  var sheet = getSS().getSheetByName('Washes');
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var headers = SCHEMA.Washes;
  var washedAtColIdx = headers.indexOf('washed_at') + 1;
  var colMatrix = sheet.getRange(2, washedAtColIdx, lastRow - 1, 1).getValues();
  var washedAtCol = colMatrix.map(function (r) { return r[0]; });

  var margin = typeof marginMs === 'number' ? marginMs : DEFAULT_WINDOW_MARGIN_MS;
  var win = findWindowStartRow(washedAtCol, sinceIso, margin);
  if (win.rowCount <= 0) return [];

  var matrix = sheet.getRange(win.sheetRow, 1, win.rowCount, headers.length).getValues();
  var rows = [];
  for (var r = 0; r < matrix.length; r++) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = matrix[r][c];
    }
    obj.washed_at = normalizeWashTimestamp_(obj.washed_at);
    rows.push(obj);
  }
  return rows;
}

var _scriptLockDepth = 0;

function withScriptLock_(fn) {
  if (_scriptLockDepth > 0) {
    _scriptLockDepth++;
    try {
      return fn();
    } finally {
      _scriptLockDepth--;
    }
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) {
    throw new AppError_('BUSY', 'Server is busy. Please try again in a moment.', true);
  }
  _scriptLockDepth++;
  try {
    return fn();
  } finally {
    _scriptLockDepth--;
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
        var raw = Object.prototype.hasOwnProperty.call(obj, h) && obj[h] !== undefined ? obj[h] : '';
        return sanitizeCellForSheet_(name, h, raw);
      });
    });
    var startRow = Math.max(sheet.getLastRow() + 1, 2);
    applyTextFormatToRange_(sheet, name, startRow, matrix.length);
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
            updated[c] = sanitizeCellForSheet_(name, colName, patchObj[colName]);
          } else {
            updated[c] = sanitizeCellForSheet_(name, colName, updated[c]);
          }
        }
        applyTextFormatToRange_(sheet, name, r + 1, 1);
        sheet.getRange(r + 1, 1, 1, headers.length).setValues([updated]);
        clearTableCache(name);
        return true;
      }
    }
    return false;
  });
}

function updateRow(tabName, keyColumn, keyValue, patchObject) {
  if (UPDATE_WHITELIST_TABS.indexOf(tabName) === -1) {
    throw new AppError_('NOT_ALLOWED', tabName + ' cannot be updated.', false);
  }
  var headers = SCHEMA[tabName];
  if (!headers) {
    throw new AppError_('SERVER_ERROR', 'Unknown table: ' + tabName, false);
  }
  var keyIdx = headers.indexOf(keyColumn);
  if (keyIdx === -1) {
    throw new AppError_('SERVER_ERROR', 'Invalid key column: ' + keyColumn, false);
  }
  var cleanPatch = Object.assign({}, patchObject || {});
  delete cleanPatch[keyColumn];

  return withScriptLock_(function () {
    var sheet = getSS().getSheetByName(tabName);
    if (!sheet) {
      throw new AppError_('SERVER_ERROR', 'Missing sheet tab: ' + tabName, false);
    }
    var values = sheet.getDataRange().getValues();
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][keyIdx]) === String(keyValue)) {
        var updated = values[r].slice();
        var changes = {};
        for (var c = 0; c < headers.length; c++) {
          var colName = headers[c];
          if (Object.prototype.hasOwnProperty.call(cleanPatch, colName)) {
            var oldVal = values[r][c];
            var newVal = cleanPatch[colName];
            if (String(oldVal) !== String(newVal)) {
              var isSecret = /_hash$/i.test(colName);
              changes[colName] = isSecret ? 'changed' : { old: oldVal, new: newVal };
            }
            updated[c] = sanitizeCellForSheet_(tabName, colName, newVal);
          } else {
            updated[c] = sanitizeCellForSheet_(tabName, colName, updated[c]);
          }
        }
        applyTextFormatToRange_(sheet, tabName, r + 1, 1);
        sheet.getRange(r + 1, 1, 1, headers.length).setValues([updated]);
        clearTableCache(tabName);
        var rowObj = {};
        for (var h = 0; h < headers.length; h++) {
          rowObj[headers[h]] = updated[h];
        }
        return { updated: true, row: rowObj, changes: changes };
      }
    }
    return { updated: false, row: null, changes: {} };
  });
}

function AppError_(code, message, retryable) {
  this.code = code;
  this.message = message;
  this.retryable = Boolean(retryable);
}
AppError_.prototype = Object.create(Error.prototype);
AppError_.prototype.constructor = AppError_;

