/**
 * File: web/shared/api.js
 * Purpose: Fetch POST (Content-Type: text/plain) wrapper with AbortController timeout and retryable errors (N-9)
 * Owning phase: Phase 1 / Phase 3 (v0.0.4)
 * Rule: Always use Content-Type: text/plain and no custom headers to avoid CORS preflight. No UI code.
 */

(function (global) {
  'use strict';

    var DEFAULT_TIMEOUT_MS = 30000;

  async function call(action, payload, options) {
    var body = Object.assign({}, payload || {}, { action: action });
    // Multi-owner backends (Cloudflare Worker) need to know which owner this request is for.
    if (!body.slug && global.CarWashConfig && typeof global.CarWashConfig.getOwnerSlug === 'function') {
      var slug = global.CarWashConfig.getOwnerSlug(options && options.location);
      if (slug) body.slug = slug;
    }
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

        var timeoutMs = (options && options.timeoutMs) || DEFAULT_TIMEOUT_MS;
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs) : null;

        try {
            var fetchOpts = {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify(body),
                redirect: 'follow'
            };
            if (controller) fetchOpts.signal = controller.signal;

            var res = await fetch(apiUrl, fetchOpts);
            if (timer) clearTimeout(timer);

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
      if (timer) clearTimeout(timer);
      if (netErr && netErr.name === 'AbortError') {
        return {
          ok: false,
          error: {
            code: 'TIMEOUT',
            message: 'Request timed out. Please try again.',
            retryable: true
          }
        };
      }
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
