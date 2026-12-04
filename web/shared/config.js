/**
 * File: web/shared/config.js
 * Purpose: Resolve owner slug from URL (?o= or path segment) to Apps Script API URL via /owners.json
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Never hard-code owner config or API URLs (CFG-1, CFG-3).
 */

(function (global) {
  'use strict';

  var RESERVED_SEGMENTS = { worker: true, owner: true, r: true, spikes: true, shared: true, vendor: true, icons: true };

  function resolveOwnerSlug(loc) {
    var locationObj = loc || global.location;
    var params = new URLSearchParams(locationObj.search || '');
    var querySlug = (params.get('o') || '').trim();
    if (querySlug) {
      return querySlug;
    }
    var parts = (locationObj.pathname || '/').split('/').filter(Boolean);
    if (parts.length > 0 && !RESERVED_SEGMENTS[parts[0]]) {
      return parts[0];
    }
    return null;
  }

  async function getApiUrl(options) {
    var ownersUrl = (options && options.ownersUrl) || '/owners.json';
    var res = await fetch(ownersUrl, { cache: 'no-cache' });
    if (!res.ok) {
      throw new Error('Could not load owner configuration.');
    }
    var data = await res.json();
    var owners = Array.isArray(data && data.owners) ? data.owners : [];
    if (owners.length === 0) {
      throw new Error('No owners configured.');
    }
    var slug = resolveOwnerSlug(options && options.location);
    var entry = slug ? owners.find(function (o) { return o.slug === slug; }) : owners[0];
    if (!entry || !entry.apiUrl || entry.apiUrl === 'PASTE_APPS_SCRIPT_URL_HERE') {
      throw new Error('Owner API URL is not configured.');
    }
    return entry.apiUrl;
  }

  global.CarWashConfig = {
    resolveOwnerSlug: resolveOwnerSlug,
    getApiUrl: getApiUrl
  };
})(typeof window !== 'undefined' ? window : globalThis);

