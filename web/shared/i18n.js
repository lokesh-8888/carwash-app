/**
 * File: web/shared/i18n.js
 * Purpose: Language loader (te/en) and t(key, vars) helper using slug-namespaced storage (D-47)
 * Owning phase: Phase 3 / Phase 6b (v0.0.7)
 * Rule: Every user-visible string comes from lang JSON files (CFG-1); Telugu default.
 */

(function (global) {
    'use strict';

  var dicts = { en: {}, te: {} };
  var currentLang = 'te';

  function currentSlug() {
    if (global.CarWashConfig && typeof global.CarWashConfig.resolveOwnerSlug === 'function') {
      return global.CarWashConfig.resolveOwnerSlug();
    }
    if (global.CarWashStorage) {
      var params = new URLSearchParams((global.location && global.location.search) || '');
      var q = (params.get('o') || '').trim();
      if (global.CarWashStorage.isValidSlug(q)) return q;
    }
    return null;
  }

  function getLang() {
    try {
      var slug = currentSlug();
      if (slug && global.CarWashStorage) {
        var saved = global.CarWashStorage.get(slug, 'lang');
        if (saved === 'en' || saved === 'te') {
          currentLang = saved;
        }
      }
    } catch (e) {}
    return currentLang;
  }

  function setLang(lang) {
    currentLang = lang === 'en' ? 'en' : 'te';
    try {
      var slug = currentSlug();
      if (slug && global.CarWashStorage) {
        global.CarWashStorage.set(slug, 'lang', currentLang);
      }
    } catch (e) {}
    return currentLang;
  }

    async function load(basePath) {
        var prefix = basePath || '/shared/lang/';
        getLang();
        try {
            var resEn = await fetch(prefix + 'en.json');
            if (resEn.ok) dicts.en = await resEn.json();
        } catch (e1) { }
        try {
            var resTe = await fetch(prefix + 'te.json');
            if (resTe.ok) dicts.te = await resTe.json();
        } catch (e2) { }
    }

    function t(key, vars) {
        var str = (dicts[currentLang] && dicts[currentLang][key]) ||
            (dicts.en && dicts.en[key]) ||
            key;
        if (vars) {
            Object.keys(vars).forEach(function (k) {
                str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(vars[k]));
            });
        }
        return str;
    }

    global.CarWashI18n = {
        load: load,
        t: t,
        getLang: getLang,
        setLang: setLang
    };
})(typeof window !== 'undefined' ? window : globalThis);
