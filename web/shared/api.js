/**
 * File: web/shared/api.js
 * Purpose: Fetch POST (Content-Type: text/plain) wrapper returning standard envelope with retryable errors (N-9)
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Always use Content-Type: text/plain and no custom headers to avoid CORS preflight. No UI code.
 */

(function (global) {
  'use strict';

  async function call(action, payload, options) {
    var body = Object.assign({}, payload || {}, { action: action });
    var apiUrl;
    try {
      apiUrl = (options && options.apiUrl) || await global.CarWashConfig.getApiUrl(options);
    } catch (cfgErr) {
      return {
        ok: false,
        error: {
          code: 'SERVER_ERROR',
          message: cfgErr && cfgErr.message ? cfgErr.message : 'Configuration error.',
          retryable: false
        }
      };
    }

    try {
      var res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow'
      });

      var text = await res.text();
      var envelope;
      try {
        envelope = JSON.parse(text);
      } catch (parseErr) {
        return {
          ok: false,
          error: {
            code: 'SERVER_ERROR',
            message: 'Unexpected response from server. Please try again.',
            retryable: true
          }
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          error: {
            code: 'SERVER_ERROR',
            message: 'Server error (HTTP ' + res.status + '). Please try again.',
            retryable: true
          }
        };
      }

      return envelope;
    } catch (netErr) {
      return {
        ok: false,
        error: {
          code: 'NETWORK_ERROR',
          message: 'Could not reach the server. Check your connection and try again.',
          retryable: true
        }
      };
    }
  }

  global.CarWashApi = {
    call: call
  };
})(typeof window !== 'undefined' ? window : globalThis);

