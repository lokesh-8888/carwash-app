/**
 * File: web/shared/config.js
 * Purpose: Resolve owner slug from URL (?o= or path segment) + cw:last-slug fallback to API URL via /owners.json (D-47, D-54)
 * Owning phase: Phase 1 / Phase 3 / Phase 6b (v0.0.7)
 * Rule: Never hard-code owner config, slug, or API URLs (CFG-1, CFG-3); use CarWashStorage.
 */

(function (global) {
    'use strict';

    var SLUG_RE = /^[a-z0-9-]{2,40}$/;
  var RESERVED_SEGMENTS = { worker: true, owner: true, admin: true, r: true, shared: true, vendor: true, icons: true };

    function validSlug(val) {
        return typeof val === 'string' && SLUG_RE.test(val);
    }

  function readExplicitSlugInfo(loc) {
    var locationObj = loc || global.location || {};
    var params = new URLSearchParams(locationObj.search || '');
    if (params.has('o')) {
      var querySlug = String(params.get('o') || '').trim();
      return { explicit: true, slug: querySlug, valid: validSlug(querySlug) };
    }
    var parts = (locationObj.pathname || '/').split('/').filter(Boolean);
    if (parts.length > 0 && !RESERVED_SEGMENTS[parts[0]]) {
      var pathSlug = parts[0].trim();
      return { explicit: true, slug: pathSlug, valid: validSlug(pathSlug) };
    }
    return { explicit: false, slug: null, valid: false };
  }

  function resolveOwnerSlug(loc) {
    var info = readExplicitSlugInfo(loc);
    if (info.explicit) {
      return info.valid ? info.slug : null;
    }
    if (global.CarWashStorage) {
      var last = global.CarWashStorage.getLastSlug();
      if (validSlug(last)) return last;
    }
    return null;
  }

  var ownersCache = {};

  async function loadOwnersJson(ownersUrl) {
    if (ownersCache[ownersUrl]) {
      return ownersCache[ownersUrl];
    }
    var p = fetch(ownersUrl, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) {
        delete ownersCache[ownersUrl];
        throw new Error('Could not load owner configuration.');
      }
      return res.json();
    }).catch(function (err) {
      delete ownersCache[ownersUrl];
      throw err;
    });
    ownersCache[ownersUrl] = p;
    return p;
  }

  async function getApiUrl(options) {
    var loc = (options && options.location) || global.location;
    var explicitInfo = readExplicitSlugInfo(loc);
    if (explicitInfo.explicit && !explicitInfo.valid) {
      throw new Error('Invalid owner link.');
    }

    var ownersUrl = (options && options.ownersUrl) || '/owners.json';
    var data = await loadOwnersJson(ownersUrl);
    var owners = Array.isArray(data && data.owners) ? data.owners : [];
    if (owners.length === 0) {
      throw new Error('No owners configured.');
    }
    var slug = explicitInfo.explicit ? explicitInfo.slug : resolveOwnerSlug(loc);
    var entry = slug ? owners.find(function (o) { return o && o.slug === slug; }) : owners[0];
    var defaultApiUrl = (data && typeof data.defaultApiUrl === 'string' && data.defaultApiUrl.indexOf('PASTE_') !== 0) ? data.defaultApiUrl : '';
    if (!entry && slug && defaultApiUrl) {
      if (validSlug(slug) && global.CarWashStorage) {
        global.CarWashStorage.setLastSlug(slug);
        global.CarWashStorage.migrateLegacyKeys(slug);
      }
      return defaultApiUrl;
    }
    if (!entry || !entry.apiUrl || entry.apiUrl.indexOf('PASTE_') === 0) {
      throw new Error('This owner is not set up yet.');
    }
    if (validSlug(entry.slug) && global.CarWashStorage) {
      global.CarWashStorage.setLastSlug(entry.slug);
      global.CarWashStorage.migrateLegacyKeys(entry.slug);
    }
    return entry.apiUrl;
  }

    global.CarWashConfig = {
        resolveOwnerSlug: resolveOwnerSlug,
        getOwnerSlug: function (loc) { return resolveOwnerSlug(loc) || ''; },
        getApiUrl: getApiUrl
    };
})(typeof window !== 'undefined' ? window : globalThis);
