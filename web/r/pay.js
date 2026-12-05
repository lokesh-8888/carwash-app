/**
 * File: web/r/pay.js
 * Purpose: Pure payment target/UPI/WhatsApp helpers + customer pay panel & QR UI (C-4, C-5, D-33, S-2, S-3)
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: No inline styles; escape all API text; "I've paid" only opens WhatsApp and never changes status.
 */

(function (global) {
  'use strict';

  function chooseDefaultPayTarget(dues) {
    if (!dues || Number(dues.total_balance || 0) <= 0) return null;
    var open = Array.isArray(dues.open_invoices) ? dues.open_invoices : [];
    if (open.length === 0) return null;
    var oldest = open[0];
    var amt = Number(oldest.balance || 0);
    if (!isFinite(amt) || amt <= 0) return null;
    return {
      amount: Number(amt.toFixed(2)),
      ref: String(oldest.invoice_ref || '')
    };
  }

  function buildWhatsappPaidMessage(amount, ref) {
    var amtNum = Number(amount || 0);
    var amtStr = isFinite(amtNum) ? amtNum.toFixed(2) : '0.00';
    return 'Paid \u20B9' + amtStr + ' for ' + String(ref || '').trim();
  }

  function isMobileDevice(userAgent, matchMediaFn) {
    var ua = typeof userAgent === 'string'
      ? userAgent
      : (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '');
    if (/Android|iPhone|iPad|iPod/i.test(ua)) {
      return true;
    }
    var mm = typeof matchMediaFn === 'function'
      ? matchMediaFn
      : (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null);
    if (mm) {
      try {
        var res = mm('(pointer: coarse)');
        if (res && res.matches) return true;
      } catch (e) {}
    }
    return false;
  }

  function buildQrDataUrl(upiUri) {
    if (!upiUri || typeof global.qrcode !== 'function') return '';
    try {
      var qr = global.qrcode(0, 'M');
      qr.addData(upiUri);
      qr.make();
      return qr.createDataURL(6, 8);
    } catch (e) {
      return '';
    }
  }

  function buildWaPaidHref(digits, amount, ref) {
    var cleanDigits = String(digits || '').replace(/\D/g, '');
    if (!cleanDigits) return '';
    var msg = buildWhatsappPaidMessage(amount, ref);
    return 'https://wa.me/' + cleanDigits + '?text=' + encodeURIComponent(msg);
  }

  function renderPayPanel(container, report, deps) {
    if (!container) return;
    var dues = report && report.dues ? report.dues : null;
    if (!dues || Number(dues.total_balance || 0) <= 0) {
      container.textContent = '';
      container.classList.add('hidden');
      return;
    }
    container.classList.remove('hidden');

    var t = deps.t;
    var fmt = deps.format;
    var upi = deps.upi;
    var pay = report.pay;
    var ownerName = (pay && pay.payee_name) || (report.business && report.business.owner_name) || '';
    var open = Array.isArray(dues.open_invoices) ? dues.open_invoices : [];
    var waDigits = report.contact && report.contact.whatsapp_number_digits ? report.contact.whatsapp_number_digits : '';

    var defaultTarget = chooseDefaultPayTarget(dues) || { amount: Number(dues.total_balance), ref: '' };
    var activeTarget = { amount: defaultTarget.amount, ref: defaultTarget.ref, label: '' };
    var mobile = isMobileDevice();
    var showQr = !mobile;
    var paidTapped = false;

    function buildTargetButtons() {
      var list = open.map(function (inv) {
        return {
          amount: Number(inv.balance),
          ref: String(inv.invoice_ref || ''),
          label: t('r.pay_invoice_btn', { amount: fmt.formatInr(inv.balance), ref: inv.invoice_ref })
        };
      });
      if (open.length >= 2) {
        list.push({
          amount: Number(dues.total_balance),
          ref: String(open[0].invoice_ref || ''),
          label: t('r.pay_total_btn', { amount: fmt.formatInr(dues.total_balance) })
        });
      }
      return list;
    }

    var targets = buildTargetButtons();

    function draw() {
      container.textContent = '';

      var wrap = document.createElement('div');
      wrap.className = 'pay-panel';

      if (!pay || !pay.enabled) {
        var notSet = document.createElement('p');
        notSet.className = 'notice-box notice-warn';
        notSet.textContent = t('r.pay_not_setup', { owner: ownerName || t('r.the_owner') });
        wrap.appendChild(notSet);
      } else {
        var checkName = document.createElement('p');
        checkName.className = 's2-warning';
        checkName.textContent = t('r.pay_check_name', { owner: ownerName || t('r.the_owner') });
        wrap.appendChild(checkName);

        var paiseNote = document.createElement('p');
        paiseNote.className = 'muted-line';
        paiseNote.textContent = t('r.pay_paise_note');
        wrap.appendChild(paiseNote);

        var btnGroup = document.createElement('div');
        btnGroup.className = 'pay-actions';

        targets.forEach(function (tgt) {
          var isSelected = activeTarget.ref === tgt.ref && Math.abs(activeTarget.amount - tgt.amount) < 0.005;
          var uri = upi.buildUpiUri({
            vpa: pay.vpa,
            name: ownerName,
            amount: tgt.amount,
            ref: tgt.ref
          });

          if (mobile && uri) {
            var a = document.createElement('a');
            a.className = 'btn btn-primary' + (isSelected ? ' is-active' : '');
            a.href = uri;
            a.textContent = tgt.label;
            a.addEventListener('click', function () {
              activeTarget = { amount: tgt.amount, ref: tgt.ref };
              updateQrAndWaInPlace();
            });
            btnGroup.appendChild(a);
          } else {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn ' + (isSelected ? 'btn-primary' : 'btn-outline');
            btn.textContent = tgt.label;
            btn.addEventListener('click', function () {
              activeTarget = { amount: tgt.amount, ref: tgt.ref };
              showQr = true;
              draw();
            });
            btnGroup.appendChild(btn);
          }
        });
        wrap.appendChild(btnGroup);

        if (mobile) {
          var toggleWrap = document.createElement('div');
          toggleWrap.className = 'qr-toggle-row';
          var qrToggle = document.createElement('button');
          qrToggle.type = 'button';
          qrToggle.className = 'btn-link';
          qrToggle.textContent = showQr ? t('r.hide_qr') : t('r.show_qr_instead');
          qrToggle.addEventListener('click', function () {
            showQr = !showQr;
            draw();
          });
          toggleWrap.appendChild(qrToggle);
          wrap.appendChild(toggleWrap);
        }

        if (showQr) {
          var activeUri = upi.buildUpiUri({
            vpa: pay.vpa,
            name: ownerName,
            amount: activeTarget.amount,
            ref: activeTarget.ref
          });
          var qrBox = document.createElement('div');
          qrBox.className = 'qr-card';

          var qrMeta = document.createElement('div');
          qrMeta.className = 'qr-meta';
          var amtEl = document.createElement('div');
          amtEl.className = 'qr-amount num';
          amtEl.textContent = fmt.formatInr(activeTarget.amount);
          var refEl = document.createElement('div');
          refEl.className = 'qr-ref';
          refEl.textContent = t('r.pay_ref_label', { ref: activeTarget.ref });
          qrMeta.appendChild(amtEl);
          qrMeta.appendChild(refEl);
          qrBox.appendChild(qrMeta);

          var qrDataUrl = buildQrDataUrl(activeUri);
          if (qrDataUrl) {
            var img = document.createElement('img');
            img.className = 'upi-qr-img';
            img.alt = t('r.qr_alt', { ref: activeTarget.ref });
            img.src = qrDataUrl;
            qrBox.appendChild(img);
          }

          if (!mobile && activeUri) {
            var copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'btn btn-outline btn-sm';
            copyBtn.textContent = t('r.copy_upi_link');
            copyBtn.addEventListener('click', function () {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(activeUri).then(function () {
                  copyBtn.textContent = t('r.copied');
                  setTimeout(function () { copyBtn.textContent = t('r.copy_upi_link'); }, 2000);
                }).catch(function () {});
              }
            });
            qrBox.appendChild(copyBtn);
          }

          wrap.appendChild(qrBox);
        }
      }

      if (waDigits) {
        var waRow = document.createElement('div');
        waRow.className = 'wa-paid-row';
        var waBtn = document.createElement('a');
        waBtn.id = 'btn-ive-paid';
        waBtn.className = 'btn btn-secondary';
        waBtn.target = '_blank';
        waBtn.rel = 'noopener noreferrer';
        waBtn.href = buildWaPaidHref(waDigits, activeTarget.amount, activeTarget.ref);
        waBtn.textContent = t('r.ive_paid_btn');
        waBtn.addEventListener('click', function () {
          paidTapped = true;
          var ack = wrap.querySelector('.ive-paid-ack');
          if (ack) ack.classList.remove('hidden');
        });
        waRow.appendChild(waBtn);

        var ackEl = document.createElement('p');
        ackEl.className = 'ive-paid-ack notice-box' + (paidTapped ? '' : ' hidden');
        ackEl.textContent = t('r.ive_paid_ack', { owner: ownerName || t('r.the_owner') });
        waRow.appendChild(ackEl);

        wrap.appendChild(waRow);
      }

      container.appendChild(wrap);
    }

    function updateQrAndWaInPlace() {
      var btn = container.querySelector('#btn-ive-paid');
      if (btn && waDigits) {
        btn.href = buildWaPaidHref(waDigits, activeTarget.amount, activeTarget.ref);
      }
      var qrAmt = container.querySelector('.qr-amount');
      var qrRef = container.querySelector('.qr-ref');
      var qrImg = container.querySelector('.upi-qr-img');
      if (qrAmt && qrRef && qrImg && pay && pay.enabled) {
        qrAmt.textContent = fmt.formatInr(activeTarget.amount);
        qrRef.textContent = t('r.pay_ref_label', { ref: activeTarget.ref });
        var newUri = upi.buildUpiUri({
          vpa: pay.vpa,
          name: ownerName,
          amount: activeTarget.amount,
          ref: activeTarget.ref
        });
        var newUrl = buildQrDataUrl(newUri);
        if (newUrl) qrImg.src = newUrl;
        qrImg.alt = t('r.qr_alt', { ref: activeTarget.ref });
      }
    }

    draw();
  }

  var api = {
    chooseDefaultPayTarget: chooseDefaultPayTarget,
    buildWhatsappPaidMessage: buildWhatsappPaidMessage,
    isMobileDevice: isMobileDevice,
    renderPayPanel: renderPayPanel
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.ReportPay = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);

