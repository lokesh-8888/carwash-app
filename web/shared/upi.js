/**
 * File: web/shared/upi.js
 * Purpose: Build encoded upi://pay?... payment URI string (O-7, BR-8)
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Never store VPA in repo; always format amount with 2 decimals and encodeURIComponent.
 */

(function (global) {
  'use strict';

  function buildUpiUri(params) {
    var vpa = String((params && params.vpa) || '').trim();
    var name = String((params && params.name) || '').trim();
    var ref = String((params && params.ref) || '').trim();
    var amt = Number(params && params.amount);
    if (!vpa || !isFinite(amt) || amt <= 0) {
      return '';
    }
    var amountStr = amt.toFixed(2);
    return (
      'upi://pay?pa=' + encodeURIComponent(vpa) +
      '&pn=' + encodeURIComponent(name || 'Car Wash') +
      '&am=' + encodeURIComponent(amountStr) +
      '&tn=' + encodeURIComponent(ref) +
      '&cu=INR'
    );
  }

  global.CarWashUpi = {
    buildUpiUri: buildUpiUri
  };
})(typeof window !== 'undefined' ? window : globalThis);

