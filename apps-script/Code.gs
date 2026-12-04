/**
 * File: apps-script/Code.gs
 * Purpose: Web App entry points (doGet, doPost) and VERSION constant
 * Owning phase: Phase 0 / Phase 1 (v0.0.2)
 * Rule: Keep routing thin; delegate actions to Api.gs.
 */

var VERSION = APP_VERSION;

function doGet() {
  return okResponse({ status: 'ok', version: VERSION });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return errorResponse('BAD_REQUEST', 'Missing request body.', false);
    }
    var payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return errorResponse('BAD_REQUEST', 'Invalid JSON body.', false);
    }
    var data = dispatchAction(payload);
    return okResponse(data);
  } catch (err) {
    if (err && err.code) {
      return errorResponse(err.code, err.message, err.retryable);
    }
    return errorResponse('SERVER_ERROR', 'An unexpected server error occurred.', true);
  }
}
