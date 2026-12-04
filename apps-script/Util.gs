/**
 * File: apps-script/Util.gs
 * Purpose: Small shared helpers (JSON envelope responses, IST time, Script Properties)
 * Owning phase: Phase 0 / Phase 1 (v0.0.2)
 * Rule: Stateless utility helpers only.
 */

var APP_VERSION = '0.0.2';

function okResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, data: data }))
    .setMimeType(ContentService.MimeType.JSON);
}

function errorResponse(code, message, retryable) {
  return ContentService
    .createTextOutput(JSON.stringify({
      ok: false,
      error: {
        code: String(code || 'SERVER_ERROR'),
        message: String(message || 'Something went wrong. Please try again.'),
        retryable: Boolean(retryable)
      }
    }))
    .setMimeType(ContentService.MimeType.JSON);
}

function nowIstString() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss z');
}

function nowIsoString() {
  return new Date().toISOString();
}

function generateId(prefix) {
  var raw = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  return (prefix ? String(prefix) + '_' : '') + raw;
}

function getScriptProp(key) {
  return PropertiesService.getScriptProperties().getProperty(key);
}

function setScriptProp(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, String(value));
}

function getOrCreateSecretProp(key) {
  var props = PropertiesService.getScriptProperties();
  var existing = props.getProperty(key);
  if (existing) {
    return { value: existing, created: false };
  }
  var generated = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props.setProperty(key, generated);
  return { value: generated, created: true };
}

