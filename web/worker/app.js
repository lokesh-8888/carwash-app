/**
 * File: web/worker/app.js
 * Purpose: Worker PWA controller (login, today/yesterday lists, camera log, offline queue flush)
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Zero hard-coded UI strings; never discard offline queue on logout/401; event delegation.
 */

(function () {
    'use strict';

    var BACKOFF_MS = [5000, 15000, 45000, 300000];

    var state = {
        slug: null,
        session: null,
        view: 'list',
        dayMode: 'today',
        vehicles: [],
        myCount: 0,
        queueItems: [],
        pendingTarget: null,
        flushing: false,
        backoffIdx: 0,
        retryTimer: null,
        waitingWorker: null,
        lastRetryFn: null,
        debug: new URLSearchParams(window.location.search).get('debug') === '1'
    };

    function el(id) { return document.getElementById(id); }
    function t(k, v) { return window.CarWashI18n.t(k, v); }
    function esc(s) {
      return String(s === null || s === undefined ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function generateWashId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        var out = 'w_';
        while (out.length < 28) {
            out += Math.random().toString(36).slice(2);
        }
        return out.slice(0, 28);
    }

    function generateDeviceId() {
        var existing = window.CarWashStorage.get(state.slug, 'device_id');
        if (existing) return existing;
        var created = generateWashId();
        window.CarWashStorage.set(state.slug, 'device_id', created);
        return created;
    }

    function loadSession() {
        try {
            var s = window.CarWashStorage.getJson(state.slug, 'worker_session');
            if (!s || !s.token || (Date.now() - Number(s.savedAt || 0)) > 30 * 86400000) {
                return null;
            }
            return s;
        } catch (e) {
            return null;
        }
    }

    function saveSession(sessionObj) {
        window.CarWashStorage.setJson(state.slug, 'worker_session', sessionObj);
        state.session = sessionObj;
    }

    function clearSessionOnly() {
        window.CarWashStorage.remove(state.slug, 'worker_session');
        state.session = null;
    }

    function showError(msg, retryFn) {
        el('error-msg').textContent = msg || t('err_GENERIC');
        el('banner-error').classList.remove('hidden');
        var retryBtn = el('btn-error-retry');
        if (retryBtn) {
            retryBtn.classList.toggle('hidden', !retryFn);
            retryBtn.onclick = function () {
                clearError();
                if (retryFn) retryFn();
            };
        }
        state.lastRetryFn = retryFn || null;
    }

    function clearError() {
        el('banner-error').classList.add('hidden');
        el('error-msg').textContent = '';
        state.lastRetryFn = null;
    }

    function errorMessageFor(errObj) {
        if (!errObj) return t('err_GENERIC');
        var code = errObj.code || 'GENERIC';
        var key = 'err_' + code;
        var translated = t(key);
        return translated !== key ? translated : (errObj.message || t('err_GENERIC'));
    }

    function applyTexts() {
        document.documentElement.lang = window.CarWashI18n.getLang();
        document.title = t('app_title');
        el('hdr-title').textContent = t('app_title');
        el('btn-lang').textContent = t('lang_toggle');
        el('btn-logout').textContent = t('logout_btn');
        el('banner-offline').textContent = t('offline_banner');
        el('banner-update').textContent = t('update_banner');
        el('btn-error-retry').textContent = t('btn_retry');
        el('login-title').textContent = t('login_title');
        if (el('login-shop')) {
            if (state.businessName) {
                el('login-shop').textContent = state.businessName;
                el('login-shop').classList.remove('hidden');
            } else if (state.slug) {
                el('login-shop').textContent = state.slug;
                el('login-shop').classList.remove('hidden');
            }
        }
        el('lbl-login-name').textContent = t('login_name_label');
        el('login-name').placeholder = t('login_name_placeholder');
        el('lbl-login-pin').textContent = t('login_pin_label');
        el('login-pin').placeholder = t('login_pin_placeholder');
        el('btn-login').textContent = t('login_submit');
        el('btn-nav-today').textContent = t('nav_today');
        el('btn-nav-late').textContent = t('nav_late');
        el('btn-refresh').textContent = t('nav_refresh');
        el('late-badge').textContent = t('late_badge');
        el('lbl-search').textContent = t('search_label');
        el('search-input').placeholder = t('search_placeholder');
        el('problems-title').textContent = t('problems_title');
        el('btn-retry-now').textContent = t('btn_retry_now');
        el('empty-msg').textContent = t('empty_list');
        renderHeaderStats();
        renderVehicles();
        renderProblems();
    }

    function renderHeaderStats() {
        var loggedIn = Boolean(state.session && state.session.token);
        el('btn-logout').classList.toggle('hidden', !loggedIn);
        el('hdr-stats').classList.toggle('hidden', !loggedIn);
        if (!loggedIn) return;

        el('hdr-today').textContent = t('today_count', { count: state.myCount });
        var pendingCount = state.queueItems.filter(function (q) { return q.state === 'pending'; }).length;
        el('hdr-pending').textContent = t('pending_count', { count: pendingCount });
        el('hdr-pending').classList.toggle('hidden', pendingCount === 0);
        el('retry-bar').classList.toggle('hidden', pendingCount === 0);

        if (pendingCount > 50) {
            showError(t('queue_warn_50', { count: pendingCount }));
        }
    }

    function currentIstDayKey() {
        return state.dayMode === 'yesterday'
            ? window.CarWashFormat.istDayYesterday()
            : window.CarWashFormat.istDayToday();
    }

    function saveListCache(dayKey, vehicles, myCount) {
        try {
            window.CarWashStorage.setJson(state.slug, 'worker_list_' + state.dayMode, {
                dayKey: dayKey,
                vehicles: vehicles,
                myCount: myCount
            });
        } catch (e) { }
    }

    function loadListCache(dayKey) {
        try {
            var parsed = window.CarWashStorage.getJson(state.slug, 'worker_list_' + state.dayMode);
            return parsed && parsed.dayKey === dayKey ? parsed : null;
        } catch (e) {
            return null;
        }
    }

    function renderVehicles() {
        var listEl = el('vehicle-list');
        var query = (el('search-input').value || '').trim();
        var queuedByVehicle = {};
        state.queueItems.forEach(function (q) {
            if (q.day === state.dayMode && q.state === 'pending') {
                queuedByVehicle[q.vehicleId] = q;
            }
        });

        var filtered = state.vehicles.filter(function (v) {
            return !query || String(v.plate_last4).indexOf(query) !== -1;
        }).sort(function (a, b) {
            var aDone = Boolean(a.washed) || Boolean(queuedByVehicle[a.vehicle_id]) ? 1 : 0;
            var bDone = Boolean(b.washed) || Boolean(queuedByVehicle[b.vehicle_id]) ? 1 : 0;
            return aDone - bDone;
        });

        el('empty-msg').classList.toggle('hidden', filtered.length > 0);

        var html = '';
        for (var i = 0; i < filtered.length; i++) {
            var v = filtered[i];
            var qItem = queuedByVehicle[v.vehicle_id];
            var isQueued = Boolean(qItem);
            var isWashed = Boolean(v.washed) || isQueued;
            var cls = 'vehicle-btn' + (isQueued ? ' is-queued' : (v.washed ? ' is-washed' : ''));
            var statusText = isQueued
                ? '\u23F3 ' + t('status_queued')
                : (v.washed ? '\u2713 ' + t('status_washed_at', { time: window.CarWashFormat.formatIstTime(v.washed_at) }) : '');
            var pillCls = 'status-pill ' + (isQueued ? 'status-queued' : 'status-done');
            var typeLabel = v.type === 'bike' ? t('vehicle_bike') : t('vehicle_car');

            html += '<li class="vehicle-item">' +
                '<button type="button" class="' + cls + '" data-vid="' + esc(v.vehicle_id) + '" data-washed="' + (isWashed ? '1' : '0') + '" data-washed-at="' + esc(v.washed_at || '') + '">' +
                '<div><div class="plate-last4">' + esc(v.plate_last4) + '</div>' +
                '<div class="veh-meta">' + esc(typeLabel) + ' &middot; ' + esc(v.customer_display_name) + '</div></div>' +
                '<span class="' + pillCls + '">' + esc(statusText) + '</span>' +
                '</button></li>';
        }
        listEl.innerHTML = html;
    }

    function renderProblems() {
        var failed = state.queueItems.filter(function (q) { return q.state === 'failed'; });
        el('problems-box').classList.toggle('hidden', failed.length === 0);
        if (failed.length === 0) {
            el('problems-list').innerHTML = '';
            return;
        }
        var html = '';
        for (var i = 0; i < failed.length; i++) {
            var item = failed[i];
            html += '<li class="vehicle-item card problem-card">' +
                '<div><strong>' + esc(item.plate_last4 || item.vehicleId) + '</strong> — ' + esc(item.lastError || t('err_GENERIC')) + '</div>' +
                '<button type="button" class="danger mt-8" data-discard="' + esc(item.washId) + '">' + esc(t('btn_discard')) + '</button>' +
                '</li>';
        }
        el('problems-list').innerHTML = html;
    }

    async function refreshQueueState() {
        if (!state.slug) return;
        try {
            state.queueItems = await window.WorkerQueue.getAll(state.slug);
            renderHeaderStats();
            renderVehicles();
            renderProblems();
        } catch (e) {
            showError(t('idb_unavailable'));
        }
    }

    async function fetchList(showErrors) {
        if (!state.session) return;
        var cached = loadListCache(currentIstDayKey());
        if (cached && state.vehicles.length === 0) {
            state.vehicles = cached.vehicles || [];
            state.myCount = cached.myCount || 0;
            renderHeaderStats();
            renderVehicles();
        }

        var reqDay = state.dayMode;
        var res = await window.CarWashApi.call('worker.listToday', {
            token: state.session.token,
            day: reqDay
        });

        if (state.dayMode !== reqDay) return;

        if (!res.ok) {
            if (res.error && (res.error.code === 'UNAUTHENTICATED' || res.error.code === 'NOT_ALLOWED')) {
                handleAuthFailure(res.error);
                return;
            }
            if (showErrors) {
                showError(errorMessageFor(res.error), function () { fetchList(true); });
            }
            return;
        }

        clearError();
        state.vehicles = res.data.vehicles || [];
        if (reqDay === 'today') {
            state.myCount = res.data.my_count || 0;
        }
        saveListCache(res.data.day || currentIstDayKey(), state.vehicles, state.myCount);
        renderHeaderStats();
        renderVehicles();
    }

    function handleAuthFailure(errObj) {
        clearSessionOnly();
        showError(errorMessageFor(errObj));
        navigate('#/login');
    }

    async function flushQueue() {
        if (state.flushing || !state.session || !navigator.onLine) return;
        state.flushing = true;
        clearTimeout(state.retryTimer);

        try {
            while (state.session && navigator.onLine) {
                var items = await window.WorkerQueue.getAll(state.slug);
                var currentWorker = state.session ? state.session.workerName : '';
                var pending = items.filter(function (q) {
                    return q.state === 'pending' && (!q.workerName || !currentWorker || q.workerName === currentWorker);
                });
                if (pending.length === 0) {
                    state.backoffIdx = 0;
                    return;
                }

                var item = pending[0];
                var tSend0 = performance.now();
                var base64;
                try {
                    base64 = await window.WorkerCamera.blobToBase64(item.blob);
                } catch (blobErr) {
                    item.state = 'failed';
                    item.lastError = 'CORRUPT_PHOTO';
                    await window.WorkerQueue.update(item, state.slug);
                    await refreshQueueState();
                    continue;
                }
                var res = await window.CarWashApi.call('worker.logWash', {
                    token: state.session.token,
                    washId: item.washId,
                    vehicleId: item.vehicleId,
                    photoBase64: base64,
                    capturedAt: item.capturedAt,
                    day: item.day,
                    confirmAgain: Boolean(item.confirmAgain)
                });
                var uploadMs = Math.round(performance.now() - tSend0);

                if (res.ok) {
                    await window.WorkerQueue.remove(item.washId, state.slug);
                    state.backoffIdx = 0;
                    if (item.day === 'today' && typeof res.data.my_count === 'number') {
                        state.myCount = res.data.my_count;
                    }
                    if (state.debug) {
                        el('debug-footer').classList.remove('hidden');
                        el('debug-footer').textContent = 'Debug: compress=' + (item.compressMs || 0) + ' ms, upload=' + uploadMs + ' ms, total=' + ((item.compressMs || 0) + uploadMs) + ' ms';
                    }
                    await refreshQueueState();
                    fetchList(false);
                    continue;
                }

                var code = res.error ? res.error.code : 'SERVER_ERROR';
                if (code === 'UNAUTHENTICATED' || code === 'NOT_ALLOWED') {
                    handleAuthFailure(res.error);
                    return;
                }
                if (code === 'ALREADY_WASHED') {
                    await window.WorkerQueue.remove(item.washId, state.slug);
                    await refreshQueueState();
                    showError(t('confirm_already_washed', { time: res.error.message || '' }));
                    continue;
                }
                if (code === 'BAD_REQUEST' || code === 'NOT_FOUND') {
                    item.state = 'failed';
                    item.lastError = errorMessageFor(res.error);
                    await window.WorkerQueue.update(item, state.slug);
                    await refreshQueueState();
                    continue;
                }

                // Retryable: NETWORK_ERROR, TIMEOUT, BUSY, SERVER_ERROR
                item.attempts = (item.attempts || 0) + 1;
                item.lastError = errorMessageFor(res.error);
                await window.WorkerQueue.update(item, state.slug);
                await refreshQueueState();
                scheduleRetry();
                return;
            }
        } finally {
            state.flushing = false;
        }
    }

    function scheduleRetry() {
        clearTimeout(state.retryTimer);
        var delay = BACKOFF_MS[Math.min(state.backoffIdx, BACKOFF_MS.length - 1)];
        if (state.backoffIdx < BACKOFF_MS.length - 1) {
            state.backoffIdx++;
        }
        state.retryTimer = setTimeout(function () {
            flushQueue();
        }, delay);
    }

    function navigate(hash) {
        if (window.location.hash !== hash) {
            window.location.hash = hash;
        }
        renderRoute();
    }

    function renderRoute() {
        var h = window.location.hash || '#/list';
        if (!state.session) {
            h = '#/login';
        } else if (h === '#/login') {
            h = '#/list';
        }

        el('view-login').classList.toggle('hidden', h !== '#/login');
        el('view-main').classList.toggle('hidden', h === '#/login');
        if (h === '#/login') {
            renderHeaderStats();
            return;
        }

        state.dayMode = h === '#/late' ? 'yesterday' : 'today';
        el('late-badge').classList.toggle('hidden', state.dayMode !== 'yesterday');
        el('btn-nav-today').className = state.dayMode === 'today' ? '' : 'secondary';
        el('btn-nav-late').className = state.dayMode === 'yesterday' ? '' : 'secondary';
        state.vehicles = [];
        fetchList(true);
    }

    function setupEvents() {
        window.addEventListener('error', function () {
            showError(t('err_GENERIC'));
        });

        window.addEventListener('hashchange', renderRoute);
        window.addEventListener('online', function () {
            el('banner-offline').classList.add('hidden');
            flushQueue();
        });
        window.addEventListener('offline', function () {
            el('banner-offline').classList.remove('hidden');
        });

        el('btn-lang').addEventListener('click', function () {
            var next = window.CarWashI18n.getLang() === 'te' ? 'en' : 'te';
            window.CarWashI18n.setLang(next);
            applyTexts();
        });

        el('btn-logout').addEventListener('click', function () {
            clearSessionOnly();
            clearError();
            navigate('#/login');
        });

        el('login-form').addEventListener('submit', async function (e) {
            e.preventDefault();
            clearError();
            var name = el('login-name').value.trim();
            if (!name) {
                showError(t('login_name_label'));
                return;
            }
            var pin = el('login-pin').value.trim();
            el('btn-login').disabled = true;
            el('btn-login').textContent = t('login_signing_in');

            var res = await window.CarWashApi.call('login.worker', {
                name: name,
                pin: pin,
                deviceId: generateDeviceId()
            });

            el('btn-login').disabled = false;
            el('btn-login').textContent = t('login_submit');

            if (!res.ok) {
                showError(errorMessageFor(res.error));
                return;
            }

            saveSession({
                token: res.data.token,
                deviceId: generateDeviceId(),
                workerName: res.data.worker.name,
                savedAt: Date.now()
            });
            el('login-pin').value = '';
            navigate('#/list');
            flushQueue();
        });

        el('btn-nav-today').addEventListener('click', function () { navigate('#/list'); });
        el('btn-nav-late').addEventListener('click', function () { navigate('#/late'); });
        el('btn-refresh').addEventListener('click', function () { fetchList(true); });
        el('btn-retry-now').addEventListener('click', function () { flushQueue(); });
        var workerSearchTimer = null;
        el('search-input').addEventListener('input', function () {
            clearTimeout(workerSearchTimer);
            workerSearchTimer = setTimeout(renderVehicles, 120);
        });

        el('vehicle-list').addEventListener('click', function (e) {
            var btn = e.target.closest('button[data-vid]');
            if (!btn) return;
            var vid = btn.getAttribute('data-vid');
            var isWashed = btn.getAttribute('data-washed') === '1';
            var washedAt = btn.getAttribute('data-washed-at');
            var confirmAgain = false;

            if (isWashed) {
                var msg = t('confirm_wash_again', { time: window.CarWashFormat.formatIstTime(washedAt) || '-' });
                if (!window.confirm(msg)) return;
                confirmAgain = true;
            }

            var veh = state.vehicles.find(function (v) { return v.vehicle_id === vid; });
            state.pendingTarget = {
                vehicleId: vid,
                plate_last4: veh ? veh.plate_last4 : '',
                confirmAgain: confirmAgain
            };
            el('camera-input').value = '';
            el('camera-input').click();
        });

        el('camera-input').addEventListener('change', async function () {
            var file = el('camera-input').files && el('camera-input').files[0];
            var target = state.pendingTarget;
            var washDay = state.dayMode;
            state.pendingTarget = null;
            if (!file || !target) return;

            try {
                var compressed = await window.WorkerCamera.compressPhoto(file);
                var item = {
                    washId: generateWashId(),
                    vehicleId: target.vehicleId,
                    plate_last4: target.plate_last4,
                    day: washDay,
                    capturedAt: new Date().toISOString(),
                    blob: compressed.blob,
                    compressMs: compressed.compressMs,
                    confirmAgain: target.confirmAgain,
                    attempts: 0,
                    lastError: '',
                    workerName: state.session ? (state.session.workerName || '') : '',
                    state: 'pending'
                };
                await window.WorkerQueue.add(item, state.slug);
                await refreshQueueState();
                flushQueue();
            } catch (err) {
                if (err && err.code === 'PHOTO_TOO_LARGE') {
                    showError(t('err_PHOTO_TOO_LARGE'));
                } else {
                    showError(t('idb_unavailable'));
                }
            }
        });

        el('problems-list').addEventListener('click', async function (e) {
            var btn = e.target.closest('button[data-discard]');
            if (!btn) return;
            if (!window.confirm(t('confirm_discard'))) return;
            await window.WorkerQueue.remove(btn.getAttribute('data-discard'), state.slug);
            await refreshQueueState();
        });

        el('banner-update').addEventListener('click', function () {
            if (state.waitingWorker) {
                state.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
            }
        });
    }

    function registerServiceWorker() {
        if (!('serviceWorker' in navigator)) return;
        navigator.serviceWorker.register('/worker/sw.js', { scope: '/worker/' }).then(function (reg) {
            if (reg.waiting) {
                state.waitingWorker = reg.waiting;
                el('banner-update').classList.remove('hidden');
            }
            reg.addEventListener('updatefound', function () {
                var nw = reg.installing;
                if (!nw) return;
                nw.addEventListener('statechange', function () {
                    if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                        state.waitingWorker = nw;
                        el('banner-update').classList.remove('hidden');
                    }
                });
            });
        }).catch(function () { });

        navigator.serviceWorker.addEventListener('controllerchange', function () {
            var pendingCount = state.queueItems.filter(function (q) { return q.state === 'pending'; }).length;
            if (pendingCount === 0) {
                window.location.reload();
            }
        });
    }

    async function init() {
        state.slug = window.CarWashConfig.resolveOwnerSlug();
        try {
            await window.CarWashConfig.getApiUrl();
            if (!state.slug) {
                state.slug = window.CarWashConfig.resolveOwnerSlug();
            }
        } catch (cfgErr) {
            await window.CarWashI18n.load('/shared/lang/');
            applyTexts();
            showError(cfgErr && cfgErr.message ? cfgErr.message : 'This owner is not set up yet.');
            el('view-login').classList.add('hidden');
            el('view-main').classList.add('hidden');
            return;
        }
        if (!state.slug) {
            await window.CarWashI18n.load('/shared/lang/');
            applyTexts();
            showError('This owner is not set up yet.');
            return;
        }
        window.CarWashStorage.migrateLegacyKeys(state.slug);
        await window.CarWashI18n.load('/shared/lang/');
        state.session = loadSession();
        el('banner-offline').classList.toggle('hidden', navigator.onLine);
        setupEvents();
        applyTexts();
        await refreshQueueState();
        renderRoute();
        loadLoginInfo();
        registerServiceWorker();
        flushQueue();
    }

    function renderWorkerPicker(workers) {
        var picker = el('worker-picker');
        var nameInput = el('login-name');
        if (!picker || !nameInput) return;
        picker.textContent = '';
        if (!Array.isArray(workers) || workers.length === 0) {
            picker.classList.add('hidden');
            nameInput.classList.remove('hidden');
            return;
        }
        var current = nameInput.value.trim();
        workers.forEach(function (w) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'worker-pick-btn' + (current === w.name ? ' is-selected' : '');
            btn.textContent = w.name;
            btn.addEventListener('click', function () {
                nameInput.value = w.name;
                picker.querySelectorAll('.worker-pick-btn').forEach(function (b) {
                    b.classList.toggle('is-selected', b === btn);
                });
                el('login-pin').focus();
            });
            picker.appendChild(btn);
        });
        picker.classList.remove('hidden');
        nameInput.classList.add('hidden');
        if (workers.length === 1 && !current) {
            nameInput.value = workers[0].name;
            picker.querySelector('.worker-pick-btn').classList.add('is-selected');
        }
    }

    function loadLoginInfo() {
        window.CarWashApi.call('public.loginInfo', {}).then(function (res) {
            if (!res || !res.ok || !res.data) return;
            if (res.data.business_name) {
                state.businessName = res.data.business_name;
                if (el('login-shop')) {
                    el('login-shop').textContent = state.businessName;
                    el('login-shop').classList.remove('hidden');
                }
            }
            renderWorkerPicker(res.data.workers || []);
        }).catch(function () { });
    }

    init();
})();

