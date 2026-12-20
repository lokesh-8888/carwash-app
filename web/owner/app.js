/**
 * File: web/owner/app.js
 * Purpose: Owner dashboard router, session management, escaping helper, and modals
 * Owning phase: Phase 4a (v0.0.5-a)
 * Rule: Store ONLY {token, deviceId} in localStorage; keep fetched data in memory only; never use caches.* or SW.
 */

(function (global) {
    'use strict';

    var state = {
        slug: null,
        apiUrl: null,
        session: null,
        settings: null,
        duesFilter: 'all',
        draftPayment: null,
        lastRefreshFn: null,
        wakeLock: null
    };

    function el(id) { return document.getElementById(id); }

    function esc(val) {
        return String(val === null || val === undefined ? '' : val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function newId(prefix) {
        if (global.crypto && typeof global.crypto.randomUUID === 'function') {
            return prefix + '_' + global.crypto.randomUUID().replace(/-/g, '').slice(0, 24);
        }
        var s = prefix + '_';
        while (s.length < 28) s += Math.random().toString(36).slice(2);
        return s.slice(0, 28);
    }

    function getDeviceId() {
        var existing = global.CarWashStorage.get(state.slug, 'device_id');
        if (existing) return existing;
        var created = newId('dev');
        global.CarWashStorage.set(state.slug, 'device_id', created);
        return created;
    }

    function loadSession() {
        try {
            var s = global.CarWashStorage.getJson(state.slug, 'owner_session');
            return s && s.token ? s : null;
        } catch (e) {
            return null;
        }
    }

    function saveSession(token, deviceId) {
        var obj = { token: token, deviceId: deviceId };
        global.CarWashStorage.setJson(state.slug, 'owner_session', obj);
        state.session = obj;
    }

    var READ_CACHE_TTL_MS = 60000;
    var READ_ACTIONS = {
        'owner.bootstrap': true,
        'owner.getCustomerBundle': true,
        'owner.getHome': true,
        'owner.listFollowups': true,
        'owner.listDues': true,
        'owner.listCustomerDirectory': true,
        'owner.listCustomers': true,
        'owner.listPlans': true,
        'owner.listWorkers': true,
        'owner.getSettings': true,
        'owner.getCustomer': true,
        'owner.customerNotes': true,
        'owner.getReportLink': true,
        'owner.listInvoices': true,
        'owner.getInvoice': true,
        'owner.listPayments': true,
        'owner.getReminderQueue': true,
        'owner.getWelcomeQueue': true,
        'owner.workerWashCounts': true
    };
    var readCache = {};
    var inflightReads = {};

    var lastPrefetchAt = 0;

    function clearReadCache() {
        readCache = {};
        inflightReads = {};
        lastPrefetchAt = 0;
    }

    function prefetchTabs() {
        if (!state.session) return;
        var now = Date.now();
        if (now - lastPrefetchAt < 45000) return;
        lastPrefetchAt = now;
        setTimeout(function () {
            if (!state.session) return;
            api('owner.listDues', { filter: state.duesFilter || 'all' });
            api('owner.listCustomerDirectory', {});
            api('owner.listPlans', {});
            api('owner.listWorkers', {});
        }, 150);
    }

    function clearSession() {
        global.CarWashStorage.remove(state.slug, 'owner_session');
        state.session = null;
        clearReadCache();
    }

    function showError(msg, retryFn) {
        el('global-error-msg').textContent = msg;
        el('btn-global-retry').classList.toggle('hidden', !retryFn);
        el('btn-global-retry').onclick = function () {
            clearError();
            if (retryFn) retryFn();
        };
        el('global-error').classList.remove('hidden');
    }

    function clearError() {
        el('global-error').classList.add('hidden');
        el('global-error-msg').textContent = '';
    }

    function plainError(err) {
        if (!err) return 'Something went wrong. Please try again.';
        if (err.code === 'LOCKED') return 'Too many wrong PINs. Wait 15 minutes and try again.';
        if (err.code === 'UNAUTHENTICATED') return 'Session expired or wrong PIN. Please sign in.';
        if (err.code === 'BUSY') return 'Server is busy. Please tap Retry.';
        return err.message || 'Something went wrong. Please try again.';
    }

    async function api(action, payload) {
        var isRead = Object.prototype.hasOwnProperty.call(READ_ACTIONS, action);
        var cacheKey = isRead ? (action + '|' + JSON.stringify(payload || {})) : '';
        if (isRead) {
            var cached = readCache[cacheKey];
            if (cached && (Date.now() - cached.at) < READ_CACHE_TTL_MS) {
                return cached.res;
            }
            if (inflightReads[cacheKey]) {
                return inflightReads[cacheKey];
            }
        }

        var body = Object.assign({}, payload || {});
        if (state.session && state.session.token) {
            body.token = state.session.token;
        }
        var reqPromise = global.CarWashApi.call(action, body, state.apiUrl ? { apiUrl: state.apiUrl } : undefined);
        if (isRead) {
            inflightReads[cacheKey] = reqPromise;
        }
        var res;
        try {
            res = await reqPromise;
        } finally {
            if (isRead) delete inflightReads[cacheKey];
        }
        if (!res.ok && res.error && res.error.code === 'UNAUTHENTICATED' && action !== 'login.owner') {
            clearSession();
            showError(plainError(res.error));
            renderRoute();
            return res;
        }
        if (res.ok) {
            if (isRead) {
                readCache[cacheKey] = { at: Date.now(), res: res };
            } else {
                clearReadCache();
            }
        }
        return res;
    }

    function setLastUpdated(asOf) {
        if (!asOf) { el('top-updated').textContent = ''; return; }
        var fmt = global.CarWashFormat;
        var label = (fmt && typeof fmt.formatIstTime === 'function') ? fmt.formatIstTime(asOf) : String(asOf);
        el('top-updated').textContent = label ? ('Updated ' + label) : '';
    }

    function skeletonHtml(rows) {
        var count = rows || 4;
        var lines = '<div class="skel skel-title"></div>';
        for (var i = 0; i < count; i++) {
            var w = (i % 3 === 0) ? 'skel-w-80' : (i % 3 === 1 ? 'skel-w-60' : 'skel-w-40');
            lines += '<div class="skel skel-line ' + w + '"></div>';
        }
        return '<div class="card" aria-busy="true" aria-label="Loading">' + lines + '</div>';
    }

    var routeSeq = 0;
    var modalSeq = 0;

    function routeToken() {
        return routeSeq;
    }

    function isCurrentRoute(tok) {
        return tok === routeSeq;
    }

    function modalToken() {
        return modalSeq;
    }

    function isCurrentModal(tok) {
        return tok === modalSeq;
    }

    function openModal(html) {
        modalSeq += 1;
        el('modal-body').innerHTML = html;
        el('modal-backdrop').classList.remove('hidden');
    }

    function closeModal() {
        modalSeq += 1;
        el('modal-backdrop').classList.add('hidden');
        el('modal-body').innerHTML = '';
        if (state.wakeLock && typeof state.wakeLock.release === 'function') {
            state.wakeLock.release().catch(function () { });
            state.wakeLock = null;
        }
    }

    async function requestWakeLock() {
        try {
            if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
                state.wakeLock = await navigator.wakeLock.request('screen');
            }
        } catch (e) { }
    }

    function renderLogin() {
        el('side-nav').classList.add('hidden');
        el('top-bar').classList.add('hidden');
        el('bottom-nav').classList.add('hidden');

        el('app-root').innerHTML =
            '<div class="card card-narrow">' +
            '<h1 class="m-0 mb-6 fs-20">Owner Sign In</h1>' +
            '<p id="owner-login-shop" class="m-0 mb-16 meta-md">' + esc(state.slug || '') + ' &middot; Enter your 6-digit owner PIN.</p>' +
            '<form id="owner-login-form">' +
            '<div class="form-row"><label for="owner-pin">6-Digit PIN</label>' +
            '<input id="owner-pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="current-password" required></div>' +
            '<button id="btn-owner-login" type="submit" class="btn w-100">Sign In</button>' +
            '</form></div>';

        global.CarWashApi.call('public.loginInfo', {}).then(function (info) {
            var shopEl = el('owner-login-shop');
            if (!shopEl || !info || !info.ok || !info.data || !info.data.business_name) return;
            shopEl.innerHTML = '<strong>' + esc(info.data.business_name) + '</strong> &middot; Enter your 6-digit owner PIN.';
        }).catch(function () { });

        el('owner-login-form').addEventListener('submit', async function (e) {
            e.preventDefault();
            clearError();
            var btn = el('btn-owner-login');
            var pin = el('owner-pin').value.trim();
            btn.disabled = true;
            btn.textContent = 'Signing in...';

            var devId = getDeviceId();
            var res = await global.CarWashApi.call('login.owner', { pin: pin, deviceId: devId });

            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = 'Sign In';
                showError(plainError(res.error));
                return;
            }
            saveSession(res.data.token, devId);
            await ensureSettings();
            if (!window.location.hash || window.location.hash === '#login') {
                window.location.hash = '#home';
            }
            renderRoute();
        });
    }

    function applySettings(s) {
        if (!s) return;
        state.settings = s;
        var biz = s.business_name || 'Car Wash Owner';
        el('side-biz-name').textContent = biz;
        el('top-biz-name').textContent = biz;
    }

    async function ensureSettings() {
        if (state.settings) return state.settings;
        var res = await api('owner.getSettings', {});
        if (res.ok && res.data && res.data.settings) {
            applySettings(res.data.settings);
        }
        return state.settings;
    }

    function updateNavHighlight(route) {
        document.querySelectorAll('[data-route]').forEach(function (a) {
            a.classList.toggle('active', a.getAttribute('data-route') === route);
        });
    }

    function renderComingSoon(title) {
        el('app-root').innerHTML =
            '<div class="card"><h2 class="m-0 mb-8">' + esc(title) + '</h2>' +
            '<p class="m-0 text-muted">Coming in the next release (Phase 4b).</p></div>';
        state.lastRefreshFn = null;
    }

    function renderMoreMenu() {
        el('app-root').innerHTML =
            '<div class="card">' +
            '<h2 class="section-title m-0 mb-12">More</h2>' +
            '<div class="more-grid">' +
            '<a href="#reminders" class="more-tile">Reminders</a>' +
            '<a href="#followups" class="more-tile">Follow-ups</a>' +
            '<a href="#plans" class="more-tile">Plans</a>' +
            '<a href="#workers" class="more-tile">Workers</a>' +
            '<a href="#import" class="more-tile">Import customers</a>' +
            '<a href="#welcome" class="more-tile">Welcome links</a>' +
            '<a href="#export" class="more-tile">Export CSV</a>' +
            '<a href="#settings" class="more-tile">Settings</a>' +
            '</div></div>';
        state.lastRefreshFn = null;
    }

    function renderRoute() {
        routeSeq += 1;
        closeModal();
        clearError();
        if (!state.session) {
            renderLogin();
            return;
        }

        el('side-nav').classList.remove('hidden');
        el('top-bar').classList.remove('hidden');
        el('bottom-nav').classList.remove('hidden');

        var hash = (window.location.hash || '#home').replace(/^#/, '');
        if (hash !== 'home' && hash !== '') {
            ensureSettings();
        }
        if (hash.indexOf('customer-') === 0) {
            var cid = hash.slice('customer-'.length);
            updateNavHighlight('dues');
            global.OwnerCustomerView.render(cid);
            return;
        }

        updateNavHighlight(hash === 'welcome' ? 'import' : hash);
        if (hash === 'home' || hash === '') {
            global.OwnerHomeView.render();
        } else if (hash === 'dues') {
            global.OwnerDuesView.render();
        } else if (hash === 'invoices') {
            global.OwnerInvoicesView.render();
        } else if (hash === 'customers') {
            global.OwnerCustomersView.render();
        } else if (hash === 'plans') {
            global.OwnerPlansView.render();
        } else if (hash === 'reminders') {
            global.OwnerRemindersView.render();
        } else if (hash === 'followups') {
            global.OwnerFollowupsView.render();
        } else if (hash === 'workers') {
            global.OwnerWorkersView.render();
        } else if (hash === 'settings') {
            global.OwnerSettingsView.render();
        } else if (hash === 'export') {
            global.OwnerExportView.render();
        } else if (hash === 'import') {
            global.OwnerImportView.render('import');
        } else if (hash === 'welcome') {
            global.OwnerImportView.render('welcome');
        } else if (hash === 'more') {
            renderMoreMenu();
        } else {
            global.OwnerHomeView.render();
        }
    }

    async function init() {
        state.slug = global.CarWashConfig.resolveOwnerSlug();
        try {
            state.apiUrl = await global.CarWashConfig.getApiUrl();
            if (!state.slug) {
                state.slug = global.CarWashConfig.resolveOwnerSlug();
            }
        } catch (cfgErr) {
            el('side-nav').classList.add('hidden');
            el('top-bar').classList.add('hidden');
            el('bottom-nav').classList.add('hidden');
            el('app-root').innerHTML =
                '<div class="card card-narrow-md">' +
                '<h1 class="m-0 mb-8 fs-20">Owner Not Ready</h1>' +
                '<p class="m-0 text-muted">' + esc(cfgErr && cfgErr.message ? cfgErr.message : 'This owner is not set up yet.') + '</p></div>';
            return;
        }
        if (!state.slug) {
            showError('This owner is not set up yet.');
            return;
        }
        global.CarWashStorage.migrateLegacyKeys(state.slug);
        state.session = loadSession();

        el('btn-refresh').addEventListener('click', function () {
            clearReadCache();
            if (state.lastRefreshFn) state.lastRefreshFn();
        });
function doLogout() {
    closeModal();
    clearSession();
    state.settings = null;
    clearError();
    renderRoute();
}
el('btn-logout-side').addEventListener('click', doLogout);
el('btn-logout-top').addEventListener('click', doLogout);

el('modal-backdrop').addEventListener('click', function (e) {
    if (e.target === el('modal-backdrop')) closeModal();
});
document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !el('modal-backdrop').classList.contains('hidden')) {
        closeModal();
    }
});

global.addEventListener('hashchange', renderRoute);
renderRoute();
    }

global.OwnerApp = {
    state: state,
    el: el,
    esc: esc,
    newId: newId,
    api: api,
    plainError: plainError,
    showError: showError,
    clearError: clearError,
    setLastUpdated: setLastUpdated,
    skeletonHtml: skeletonHtml,
    openModal: openModal,
    closeModal: closeModal,
    routeToken: routeToken,
    isCurrentRoute: isCurrentRoute,
    modalToken: modalToken,
    isCurrentModal: isCurrentModal,
    requestWakeLock: requestWakeLock,
    ensureSettings: ensureSettings,
    applySettings: applySettings,
    prefetchTabs: prefetchTabs,
    setRefreshFn: function (fn) { state.lastRefreshFn = fn; },
    navigate: function (h) { window.location.hash = h; }
};

init();
}) (window);

