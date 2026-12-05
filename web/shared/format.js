/**
 * File: web/shared/format.js
 * Purpose: IST date/time and en-IN paise-safe rupee formatting helpers (no libraries)
 * Owning phase: Phase 3 / Phase 4a (v0.0.5-a)
 */

(function (global) {
    'use strict';

    var IST_OFFSET_MS = 330 * 60 * 1000;
    var inrFmt = typeof Intl !== 'undefined'
        ? new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : null;

    function istDayFromMs(ms) {
        var d = new Date(ms + IST_OFFSET_MS);
        var y = d.getUTCFullYear();
        var m = String(d.getUTCMonth() + 1).padStart(2, '0');
        var day = String(d.getUTCDate()).padStart(2, '0');
        return y + '-' + m + '-' + day;
    }

    function istDayToday() {
        return istDayFromMs(Date.now());
    }

    function istDayYesterday() {
        var today = istDayToday();
        var utcMid = Date.parse(today + 'T00:00:00Z');
        return new Date(utcMid - 86400000).toISOString().slice(0, 10);
    }

    function formatIstTime(isoOrStr) {
        if (!isoOrStr) return '';
        var ms = Date.parse(String(isoOrStr));
        if (!isFinite(ms)) return String(isoOrStr);
        var d = new Date(ms + IST_OFFSET_MS);
        var hh = d.getUTCHours();
        var mm = String(d.getUTCMinutes()).padStart(2, '0');
        var ampm = hh >= 12 ? 'PM' : 'AM';
        var h12 = hh % 12 || 12;
        return h12 + ':' + mm + ' ' + ampm;
    }

    function formatIstDate(isoOrStr) {
        if (!isoOrStr) return '';
        var s = String(isoOrStr).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        var ms = Date.parse(s);
        if (!isFinite(ms)) return s;
        return istDayFromMs(ms);
    }

    function formatIstDateTime(isoOrStr) {
        var d = formatIstDate(isoOrStr);
        var tm = formatIstTime(isoOrStr);
        return d && tm ? (d + ' ' + tm) : (d || tm);
    }

    function formatInr(amount) {
        var num = Number(amount || 0);
        if (!isFinite(num)) num = 0;
        var neg = num < 0;
        var abs = Math.abs(num);
        var formatted = inrFmt ? inrFmt.format(abs) : abs.toFixed(2);
        return (neg ? '-' : '') + '\u20B9' + formatted;
    }

    function formatPaiseInr(paise) {
        var p = Math.round(Number(paise || 0));
        return formatInr(p / 100);
    }

    function formatRupees(amount) {
        return formatInr(amount);
    }

    function normalisePhoneClient(raw, countryCode) {
        var cc = String(countryCode || '91').replace(/\D/g, '') || '91';
        var digits = String(raw || '').replace(/\D/g, '');
        if (!digits) return '';
        if (digits.length === 10) return cc + digits;
        if (digits.length === 11 && digits.charAt(0) === '0') return cc + digits.slice(1);
        return digits;
    }

    function buildWhatsappUrl(phone, countryCode, message) {
        var digits = normalisePhoneClient(phone, countryCode);
        if (!digits) return '';
        var text = message ? '?text=' + encodeURIComponent(String(message)) : '';
        return 'https://wa.me/' + digits + text;
    }

  var MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  var SHORT_MONTHS = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];

  function formatMonthYear(ym) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
    if (!m) return String(ym || '');
    var idx = parseInt(m[2], 10) - 1;
    return (MONTH_NAMES[idx] || m[2]) + ' ' + m[1];
  }

  function formatDayMonYear(ymd) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
    if (!m) return String(ymd || '');
    var d = parseInt(m[3], 10);
    var idx = parseInt(m[2], 10) - 1;
    return d + ' ' + (SHORT_MONTHS[idx] || m[2]) + ' ' + m[1];
  }

  function buildReportUrl(origin, token, slug) {
    var base = String(origin || (typeof window !== 'undefined' && window.location ? window.location.origin : '')).replace(/\/+$/, '');
    var qs = 't=' + encodeURIComponent(String(token || ''));
    if (slug) qs += '&o=' + encodeURIComponent(String(slug));
    return base + '/r/?' + qs;
  }

  global.CarWashFormat = {
    istDayToday: istDayToday,
    istDayYesterday: istDayYesterday,
    formatIstTime: formatIstTime,
    formatIstDate: formatIstDate,
    formatIstDateTime: formatIstDateTime,
    formatMonthYear: formatMonthYear,
    formatDayMonYear: formatDayMonYear,
    formatInr: formatInr,
    formatPaiseInr: formatPaiseInr,
    formatRupees: formatRupees,
    normalisePhoneClient: normalisePhoneClient,
    buildWhatsappUrl: buildWhatsappUrl,
    buildReportUrl: buildReportUrl
  };
})(typeof window !== 'undefined' ? window : globalThis);
