/**
 * File: web/r/app.js
 * Purpose: Customer report page controller (/r/?t=<token>&o=<slug>)
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: Read-only; no caching/SW; no token or data in localStorage (only cw_notice_v1);
 *       no inline styles; escape/textContent all API values; never recompute balances in browser.
 */

(function (global) {
    'use strict';

  var SLUG_RE = /^[a-z0-9-]{2,40}$/;
  var AUTO_REFRESH_MS = 60000;
  var MAX_ATTEMPTS = 3;

    var state = {
        token: '',
        slug: '',
        apiUrl: '',
        month: '',
        currentIstMonth: '',
        selectedVehicleId: '',
        lastReport: null,
        lastLoadedAt: 0,
        loading: false,
        openerEl: null
    };

    function el(id) {
        return document.getElementById(id);
    }

    function t(key, vars) {
        return global.CarWashI18n ? global.CarWashI18n.t(key, vars) : key;
    }

    function sleep(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function jitterMs() {
        return 500 + Math.floor(Math.random() * 1500);
    }

    function showOnlyScreen(screenId) {
        ['loading-screen', 'invalid-screen', 'error-screen', 'report-shell'].forEach(function (id) {
            var node = el(id);
            if (!node) return;
            if (id === screenId) node.classList.remove('hidden');
            else node.classList.add('hidden');
        });
    }

    function showInvalidLink() {
        el('invalid-title').textContent = t('r.invalid_link_title');
        el('invalid-body').textContent = t('r.invalid_link_body');
        state.lastReport = null;
        showOnlyScreen('invalid-screen');
    }

    function showFatalError(msg) {
        el('error-message').textContent = msg;
        el('btn-retry-load').textContent = t('r.retry');
        showOnlyScreen('error-screen');
    }

    function mapErrorMessage(err) {
        if (!err) return t('r.err_generic');
        var code = err.code || '';
        if (code === 'UNAUTHENTICATED') return t('r.invalid_link_body');
        if (code === 'NETWORK_ERROR') return t('r.err_network');
        if (code === 'TIMEOUT') return t('r.err_timeout');
        if (code === 'BUSY') return t('r.err_busy');
        if (code === 'SERVER_ERROR') return t('r.err_server');
        if (code === 'BAD_REQUEST') return t('r.err_bad_request');
        return err.message || t('r.err_generic');
    }

  async function resolveApiUrlForSlug(slug) {
    if (!SLUG_RE.test(slug)) return '';
    var res = await fetch('/owners.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Could not load configuration.');
    var data = await res.json();
    var owners = Array.isArray(data && data.owners) ? data.owners : [];
    var match = owners.find(function (o) { return o && o.slug === slug; });
    var fallbackUrl = (data && typeof data.defaultApiUrl === 'string' && data.defaultApiUrl.indexOf('PASTE_') !== 0) ? data.defaultApiUrl : '';
    var resolved = (match && match.apiUrl) ? match.apiUrl : fallbackUrl;
    if (!resolved || resolved.indexOf('PASTE_') === 0) {
      var err = new Error('This owner is not set up yet.');
      err.isPlaceholder = true;
      throw err;
    }
    return resolved;
  }

    async function callWithBackoff(action, payload) {
        var lastRes = null;
        for (var attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            var res = await global.CarWashApi.call(action, payload, { apiUrl: state.apiUrl });
            if (res && res.ok) return res;
            lastRes = res;
            var retryable = Boolean(res && res.error && res.error.retryable);
            if (!retryable || attempt >= MAX_ATTEMPTS) {
                return res;
            }
            el('loading-text').textContent = t('r.retrying');
            await sleep(jitterMs());
        }
        return lastRes;
    }

  function checkNoticeDismissed() {
    try {
      if (!global.CarWashStorage || !SLUG_RE.test(state.slug)) return false;
      return global.CarWashStorage.get(state.slug, 'notice_v1') === '1';
    } catch (e) {
      return false;
    }
  }

  function markNoticeDismissed() {
    try {
      if (global.CarWashStorage && SLUG_RE.test(state.slug)) {
        global.CarWashStorage.set(state.slug, 'notice_v1', '1');
      }
    } catch (e) {}
  }

    function renderPrivacyBanner(report) {
        var banner = el('privacy-banner');
        if (checkNoticeDismissed()) {
            banner.classList.add('hidden');
            return;
        }
        var biz = (report.business && report.business.name) || '';
        var owner = (report.business && report.business.owner_name) || t('r.the_owner');
        el('privacy-banner-title').textContent = t('r.privacy_banner_title');
        el('privacy-banner-text').textContent = t('r.privacy_short', {
            business: biz,
            days: report.retention_days || 90,
            owner: owner
        });
        var okBtn = el('btn-privacy-ok');
        okBtn.textContent = t('r.privacy_ok');
        okBtn.onclick = function () {
            markNoticeDismissed();
            banner.classList.add('hidden');
        };
        banner.classList.remove('hidden');
    }

    function renderDuesSection(report) {
        var fmt = global.CarWashFormat;
        var dues = report.dues || {};
        var body = el('dues-body');
        body.textContent = '';

        el('dues-heading').textContent = t('r.dues_heading');

        var totalBal = Number(dues.total_balance || 0);
        var credit = Number(dues.credit || 0);
        var history = Array.isArray(dues.history) ? dues.history : [];
        var openInvs = Array.isArray(dues.open_invoices) ? dues.open_invoices : [];

        if (totalBal > 0) {
            var hasPartial = openInvs.some(function (inv) { return inv.status === 'Partial'; });
            var hero = document.createElement('div');
            hero.className = 'dues-hero';

            var left = document.createElement('div');
            var lbl = document.createElement('div');
            lbl.className = 'dues-label';
            lbl.textContent = t('r.amount_due');
            var amt = document.createElement('div');
            amt.className = 'dues-amount num';
            amt.textContent = fmt.formatInr(totalBal);
            left.appendChild(lbl);
            left.appendChild(amt);

            var badge = document.createElement('span');
            badge.className = 'pill ' + (hasPartial ? 'pill-partial' : 'pill-unpaid');
            badge.textContent = hasPartial ? t('r.status_partial') : t('r.status_unpaid');

            hero.appendChild(left);
            hero.appendChild(badge);
            body.appendChild(hero);

            var list = document.createElement('div');
            list.className = 'open-inv-list';

            openInvs.forEach(function (inv) {
                var item = document.createElement('div');
                item.className = 'open-inv-item';

                var top = document.createElement('div');
                top.className = 'open-inv-top';

                var info = document.createElement('div');
                var mEl = document.createElement('div');
                mEl.className = 'inv-month';
                mEl.textContent = fmt.formatMonthYear(inv.month);
                var refEl = document.createElement('div');
                refEl.className = 'inv-ref';
                refEl.textContent = inv.invoice_ref;
                info.appendChild(mEl);
                info.appendChild(refEl);

                var balEl = document.createElement('div');
                balEl.className = 'inv-month num';
                balEl.textContent = fmt.formatInr(inv.balance);

                top.appendChild(info);
                top.appendChild(balEl);
                item.appendChild(top);

                var overdue = Number(inv.days_overdue || 0);
                if (overdue > 0) {
                    var ovEl = document.createElement('div');
                    ovEl.className = 'inv-overdue';
                    ovEl.textContent = overdue === 1
                        ? t('r.overdue_by_one')
                        : t('r.overdue_by', { days: overdue });
                    item.appendChild(ovEl);
                }

                var lines = Array.isArray(inv.lines) ? inv.lines : [];
                if (lines.length > 0) {
                    var toggle = document.createElement('button');
                    toggle.type = 'button';
                    toggle.className = 'btn-link';
                    toggle.setAttribute('aria-expanded', 'false');
                    toggle.textContent = t('r.view_details');

                    var details = document.createElement('div');
                    details.className = 'inv-details hidden';

                    lines.forEach(function (ln) {
                        var row = document.createElement('div');
                        row.className = 'inv-line-row';

                        var lDesc = document.createElement('div');
                        var lName = document.createElement('div');
                        lName.textContent = ln.label || '';
                        lDesc.appendChild(lName);
                        var subParts = [];
                        if (Array.isArray(ln.plates) && ln.plates.length > 0) {
                            subParts.push(ln.plates.join(', '));
                        }
                        if (ln.prorated_note) {
                            subParts.push(ln.prorated_note);
                        }
                        if (subParts.length > 0) {
                            var lMeta = document.createElement('div');
                            lMeta.className = 'inv-line-meta';
                            lMeta.textContent = subParts.join(' · ');
                            lDesc.appendChild(lMeta);
                        }

                        var lAmt = document.createElement('div');
                        lAmt.className = 'num';
                        lAmt.textContent = fmt.formatInr(ln.amount);

                        row.appendChild(lDesc);
                        row.appendChild(lAmt);
                        details.appendChild(row);
                    });

                    var tot = document.createElement('div');
                    tot.className = 'inv-line-total num';
                    tot.textContent = t('r.invoice_total', { amount: fmt.formatInr(inv.amount_due) });
                    details.appendChild(tot);

                    toggle.addEventListener('click', function () {
                        var expanded = toggle.getAttribute('aria-expanded') === 'true';
                        toggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
                        toggle.textContent = expanded ? t('r.view_details') : t('r.hide_details');
                        if (expanded) details.classList.add('hidden');
                        else details.classList.remove('hidden');
                    });

                    item.appendChild(toggle);
                    item.appendChild(details);
                }

                list.appendChild(item);
            });

            body.appendChild(list);
        } else if (history.length === 0) {
            var noBill = document.createElement('p');
            noBill.className = 'notice-box';
            noBill.textContent = t('r.no_bill_yet', { day: report.billing_day || 1 });
            body.appendChild(noBill);
        } else {
            var okBox = document.createElement('div');
            okBox.className = 'dues-ok-box';
            okBox.textContent = t('r.all_paid');
            body.appendChild(okBox);
        }

        if (credit > 0) {
            var credEl = document.createElement('p');
            credEl.className = 'notice-box';
            credEl.textContent = t('r.credit_note', { amount: fmt.formatInr(credit) });
            body.appendChild(credEl);
        }

        global.ReportPay.renderPayPanel(el('pay-container'), report, {
            t: t,
            format: fmt,
            upi: global.CarWashUpi
        });
    }

    function renderHistorySection(report) {
        var fmt = global.CarWashFormat;
        el('history-heading').textContent = t('r.history_heading');
        var container = el('history-body');
        container.textContent = '';

        var history = (report.dues && Array.isArray(report.dues.history)) ? report.dues.history : [];
        if (history.length === 0) {
            var empty = document.createElement('p');
            empty.className = 'muted-line';
            empty.textContent = t('r.history_empty');
            container.appendChild(empty);
            return;
        }

        var list = document.createElement('div');
        list.className = 'history-list';

        history.forEach(function (inv) {
            var row = document.createElement('div');
            row.className = 'history-row';

            var left = document.createElement('div');
            var m = document.createElement('div');
            m.className = 'history-month';
            m.textContent = fmt.formatMonthYear(inv.month);

            var sub = document.createElement('div');
            sub.className = 'history-sub';
            if ((inv.status === 'Paid' || inv.status === 'Overpaid') && inv.paid_on) {
                sub.textContent = t('r.paid_on', { date: fmt.formatDayMonYear(inv.paid_on) });
            } else if (Number(inv.balance || 0) > 0) {
                sub.textContent = t('r.pending_amt', { amount: fmt.formatInr(inv.balance) });
            } else {
                sub.textContent = inv.invoice_ref;
            }
            left.appendChild(m);
            left.appendChild(sub);

            var right = document.createElement('div');
            right.className = 'history-right';
            var amt = document.createElement('span');
            amt.className = 'history-amt num';
            amt.textContent = fmt.formatInr(inv.amount_due);

            var statusCls = 'pill-unpaid';
            var statusLabel = t('r.status_unpaid');
            if (inv.status === 'Paid') {
                statusCls = 'pill-paid';
                statusLabel = t('r.status_paid');
            } else if (inv.status === 'Overpaid') {
                statusCls = 'pill-credit';
                statusLabel = t('r.status_overpaid');
            } else if (inv.status === 'Partial') {
                statusCls = 'pill-partial';
                statusLabel = t('r.status_partial');
            }
            var pill = document.createElement('span');
            pill.className = 'pill ' + statusCls;
            pill.textContent = statusLabel;

            right.appendChild(amt);
            right.appendChild(pill);

            row.appendChild(left);
            row.appendChild(right);
            list.appendChild(row);
        });

        container.appendChild(list);
    }

    function openModal(backdropId, modalId, openerEl) {
        state.openerEl = openerEl || document.activeElement;
        el(backdropId).classList.remove('hidden');
        el(modalId).focus();
    }

    function closeModal(backdropId) {
        el(backdropId).classList.add('hidden');
        if (state.openerEl && typeof state.openerEl.focus === 'function') {
            state.openerEl.focus();
            state.openerEl = null;
        }
    }

    function loadWashPhotoInto(slotEl, washId, plate) {
        slotEl.textContent = '';
        var loading = document.createElement('div');
        loading.className = 'wash-photo-state';
        loading.textContent = t('r.photo_loading');
        slotEl.appendChild(loading);

        global.CarWashApi.call('customer.washPhoto', {
            customerToken: state.token,
            washId: washId
        }, { apiUrl: state.apiUrl }).then(function (res) {
            if (res && res.error && res.error.code === 'UNAUTHENTICATED') {
                closeModal('day-modal-backdrop');
                showInvalidLink();
                return;
            }
            if (!slotEl || !slotEl.isConnected) return;
            slotEl.textContent = '';
            if (res && res.ok && res.data && res.data.dataUrl) {
                var img = document.createElement('img');
                img.className = 'wash-photo-img';
                img.alt = t('r.photo_alt', { plate: plate || '' });
                img.src = res.data.dataUrl;
                slotEl.appendChild(img);
                return;
            }
            if (res && res.error && res.error.code === 'NOT_FOUND') {
                var rem = document.createElement('div');
                rem.className = 'wash-photo-state';
                rem.textContent = t('r.photo_removed');
                slotEl.appendChild(rem);
                return;
            }
            var errBox = document.createElement('div');
            errBox.className = 'wash-photo-state';
            var errTxt = document.createElement('div');
            errTxt.textContent = t('r.photo_error');
            var retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'btn btn-outline btn-sm';
            retry.textContent = t('r.retry');
            retry.addEventListener('click', function () {
                loadWashPhotoInto(slotEl, washId, plate);
            });
            errBox.appendChild(errTxt);
            errBox.appendChild(retry);
            slotEl.appendChild(errBox);
        });
    }

    function openDaySheet(info) {
        var fmt = global.CarWashFormat;
        el('day-modal-title').textContent = t('r.day_sheet_title', { date: fmt.formatDayMonYear(info.dateYmd) });
        el('btn-close-day-modal').textContent = t('r.close');

        var body = el('day-modal-body');
        body.textContent = '';

        var dayObj = info.dayObj || {};
        var plate = (info.vehicle && info.vehicle.number_plate) || '';
        var washes = Array.isArray(dayObj.washes) ? dayObj.washes : [];

        if (dayObj.state === 'not_washed' || washes.length === 0) {
            var none = document.createElement('p');
            none.className = 'muted-line';
            none.textContent = t('r.no_wash_day');
            body.appendChild(none);
        } else {
            washes.forEach(function (w) {
                var entry = document.createElement('div');
                entry.className = 'wash-entry';

                var meta = document.createElement('div');
                meta.className = 'wash-meta';
                var timeSpan = document.createElement('span');
                timeSpan.textContent = w.logged_late ? t('r.logged_next_day') : (w.time_label || '');
                var plateSpan = document.createElement('span');
                plateSpan.className = 'wash-plate';
                plateSpan.textContent = plate;
                meta.appendChild(timeSpan);
                meta.appendChild(plateSpan);
                entry.appendChild(meta);

                var photoSlot = document.createElement('div');
                if (w.photo === 'removed') {
                    var rem = document.createElement('div');
                    rem.className = 'wash-photo-state';
                    rem.textContent = t('r.photo_removed');
                    photoSlot.appendChild(rem);
                } else {
                    loadWashPhotoInto(photoSlot, w.wash_id, plate);
                }
                entry.appendChild(photoSlot);
                body.appendChild(entry);
            });
        }

        openModal('day-modal-backdrop', 'day-modal', info.openerEl);
    }

    function openPrivacyModal(report, openerEl) {
        var biz = (report.business && report.business.name) || '';
        var owner = (report.business && report.business.owner_name) || t('r.the_owner');
        var waDigits = (report.contact && report.contact.whatsapp_number_digits) || '';

        el('privacy-modal-title').textContent = t('r.privacy_modal_title');
        el('btn-close-privacy-modal').textContent = t('r.close');

        var body = el('privacy-modal-body');
        body.textContent = '';

        var p1 = document.createElement('p');
        p1.textContent = t('r.privacy_short', {
            business: biz,
            days: report.retention_days || 90,
            owner: owner
        });
        body.appendChild(p1);

        var p2 = document.createElement('p');
        p2.textContent = t('r.privacy_delete', { owner: owner });
        body.appendChild(p2);

        if (waDigits) {
            var a = document.createElement('a');
            a.className = 'btn btn-outline';
            a.href = 'https://wa.me/' + encodeURIComponent(waDigits);
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = t('r.privacy_wa_link', { owner: owner });
            body.appendChild(a);
        }

        openModal('privacy-modal-backdrop', 'privacy-modal', openerEl);
    }

    function renderFooter(report) {
        var owner = (report.business && report.business.owner_name) || t('r.the_owner');
        var waDigits = (report.contact && report.contact.whatsapp_number_digits) || '';
        var waWrap = el('footer-wa-wrap');
        waWrap.textContent = '';

        if (waDigits) {
            var a = document.createElement('a');
            a.className = 'btn-link';
            a.href = 'https://wa.me/' + encodeURIComponent(waDigits);
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = t('r.footer_questions', { owner: owner });
            waWrap.appendChild(a);
        }

        var privBtn = el('btn-open-privacy');
        privBtn.textContent = t('r.privacy_link');
        privBtn.onclick = function () {
            openPrivacyModal(report, privBtn);
        };

        el('footer-version').textContent = t('r.version');
    }

    function renderReport(report) {
        var fmt = global.CarWashFormat;
        state.lastReport = report;
        state.lastLoadedAt = Date.now();
        if (report.calendar && report.calendar.today_day !== null) {
            state.currentIstMonth = report.calendar.month;
        }

        var bizName = (report.business && report.business.name) || '';
        var custName = (report.customer && report.customer.name) || '';
        document.title = bizName ? (bizName + ' — ' + t('r.page_title')) : t('r.page_title');

        el('biz-name').textContent = bizName;
        el('cust-hello').textContent = t('r.hello', { name: custName });
        el('updated-line').textContent = t('r.updated', {
            time: fmt.formatIstTime(new Date().toISOString())
        });

        var refreshBtn = el('btn-refresh');
        refreshBtn.textContent = t('r.refresh');
        refreshBtn.disabled = false;

        renderPrivacyBanner(report);
        renderDuesSection(report);

        el('calendar-heading').textContent = t('r.calendar_heading');
        global.ReportCalendar.renderCalendar(el('calendar-container'), report, state, {
            t: t,
            format: fmt,
            onMonthSelect: function (nextMonth) {
                loadReport(nextMonth, false);
            },
            onDayTap: openDaySheet
        });

        renderHistorySection(report);
        renderFooter(report);
        showOnlyScreen('report-shell');
    }

    var reportReqSeq = 0;

    async function loadReport(monthOpt, isBackground) {
        if (state.loading && isBackground) return;
        var mySeq = ++reportReqSeq;
        state.loading = true;
        var reqMonth = monthOpt !== undefined ? monthOpt : state.month;

        var refreshBtn = el('btn-refresh');
        if (isBackground && state.lastReport) {
            refreshBtn.disabled = true;
            refreshBtn.textContent = t('r.refreshing');
        } else if (!state.lastReport) {
            el('loading-text').textContent = t('r.loading');
            showOnlyScreen('loading-screen');
        } else {
            refreshBtn.disabled = true;
            refreshBtn.textContent = t('r.refreshing');
        }

        var payload = { customerToken: state.token };
        if (reqMonth) payload.month = reqMonth;

        var res;
        try {
            res = await callWithBackoff('customer.report', payload);
        } finally {
            if (mySeq === reportReqSeq) {
                state.loading = false;
                refreshBtn.disabled = false;
                refreshBtn.textContent = t('r.refresh');
            }
        }
        if (mySeq !== reportReqSeq) return;

        if (!res || !res.ok) {
            if (res && res.error && res.error.code === 'UNAUTHENTICATED') {
                showInvalidLink();
                return;
            }
            if (!state.lastReport) {
                showFatalError(mapErrorMessage(res && res.error));
            } else {
                el('updated-line').textContent = mapErrorMessage(res && res.error);
            }
            return;
        }

        state.month = (res.data && res.data.calendar && res.data.calendar.month) || reqMonth || '';
        renderReport(res.data);
    }

    function wireEvents() {
        el('btn-retry-load').addEventListener('click', function () {
            loadReport(state.month, false);
        });
        el('btn-refresh').addEventListener('click', function () {
            loadReport(state.month, true);
        });
        el('btn-close-day-modal').addEventListener('click', function () {
            closeModal('day-modal-backdrop');
        });
        el('day-modal-backdrop').addEventListener('click', function (ev) {
            if (ev.target === el('day-modal-backdrop')) closeModal('day-modal-backdrop');
        });
        el('btn-close-privacy-modal').addEventListener('click', function () {
            closeModal('privacy-modal-backdrop');
        });
        el('privacy-modal-backdrop').addEventListener('click', function (ev) {
            if (ev.target === el('privacy-modal-backdrop')) closeModal('privacy-modal-backdrop');
        });
        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape') {
                if (!el('day-modal-backdrop').classList.contains('hidden')) {
                    closeModal('day-modal-backdrop');
                }
                if (!el('privacy-modal-backdrop').classList.contains('hidden')) {
                    closeModal('privacy-modal-backdrop');
                }
            }
        });
        document.addEventListener('visibilitychange', function () {
            if (
                document.visibilityState === 'visible' &&
                state.token &&
                state.apiUrl &&
                state.lastLoadedAt > 0 &&
                (Date.now() - state.lastLoadedAt) > AUTO_REFRESH_MS
            ) {
                loadReport(state.month, true);
            }
        });
    }

    async function init() {
        wireEvents();
        if (global.CarWashI18n) {
            await global.CarWashI18n.load('/shared/lang/');
        }

        var params = new URLSearchParams(global.location.search || '');
        var token = (params.get('t') || '').trim();
        var slug = (params.get('o') || '').trim();

        if (!token || /\s/.test(token) || !SLUG_RE.test(slug)) {
            showInvalidLink();
            return;
        }

    state.token = token;
    state.slug = slug;
    if (global.CarWashStorage) {
      global.CarWashStorage.migrateLegacyKeys(slug, ['cw_notice_v1']);
    }

    try {
      var apiUrl = await resolveApiUrlForSlug(slug);
      if (!apiUrl) {
        showInvalidLink();
        return;
      }
      state.apiUrl = apiUrl;
    } catch (err) {
      showFatalError(err && err.isPlaceholder ? err.message : t('r.err_network'));
      return;
    }

    await loadReport('', false);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', init);
  }
})(typeof window !== 'undefined' ? window : globalThis);
