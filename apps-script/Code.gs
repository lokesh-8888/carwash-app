/**
 * File: apps-script/Code.gs
 * Purpose: Web App entry points (doGet, doPost), body-size/JSON/prototype hardening, and VERSION constant (D-50)
 * Owning phase: Phase 0 / Phase 1 / Phase 6b (v0.0.7)
 * Rule: Keep routing thin; delegate actions to Api.gs; never leak stack traces or internal errors.
 */

var VERSION = '0.0.9';
var MAX_BODY_CHARS = 700000;

function doGet() {
  return okResponse({ service: 'carwash' });
}

function scrubSafeErrorMessage_(msg) {
  var s = String(msg || '');
  if (/\.gs\b|\bat\s+[A-Za-z0-9_.]+\s*\(|TypeError|ReferenceError|SyntaxError|Exception:/i.test(s)) {
    return 'An unexpected server error occurred.';
  }
  return s;
}

function doPost(e) {
  try {
    if (!e || !e.postData || typeof e.postData.contents !== 'string' || !e.postData.contents) {
      return errorResponse('BAD_REQUEST', 'Missing request body.', false);
    }
    var rawBody = e.postData.contents;
    if (rawBody.length > MAX_BODY_CHARS) {
      return errorResponse('BAD_REQUEST', 'Request body too large.', false);
    }

    var parsed;
    try {
      parsed = JSON.parse(rawBody);
    } catch (parseErr) {
      return errorResponse('BAD_REQUEST', 'Invalid JSON body.', false);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return errorResponse('BAD_REQUEST', 'Invalid request payload.', false);
    }

    var payload;
    try {
      payload = sanitizePayloadObject(parsed);
    } catch (sanErr) {
      var sanMsg = String(sanErr && sanErr.message || '').replace(/^BAD_REQUEST:\s*/, '');
      return errorResponse('BAD_REQUEST', scrubSafeErrorMessage_(sanMsg || 'Invalid request payload.'), false);
    }

    var data = dispatchAction(payload);
    return okResponse(data);
  } catch (err) {
    if (err && err.code) {
      return errorResponse(err.code, scrubSafeErrorMessage_(err.message), err.retryable);
    }
    try {
      logAudit('system', 'API', 'api.unexpectedError', String((err && err.name) || 'Error'), 'Unexpected server exception', '');
    } catch (auditErr) {}
    return errorResponse('SERVER_ERROR', 'An unexpected server error occurred.', true);
  }
}
