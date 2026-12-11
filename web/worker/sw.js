/**
 * File: web/worker/sw.js
 * Purpose: Service worker caching worker app shell only (N-5)
 * Owning phase: Phase 3 (v0.0.4)
 * Rule: Scope strictly limited to /worker/; never intercept cross-origin API or POST requests; never touch /owner/.
 */

'use strict';

var CACHE_NAME = 'cw-worker-v0.0.9';
var SHELL_ASSETS = [
    '/worker/',
    '/worker/index.html',
    '/worker/app.js',
    '/worker/app.css',
    '/worker/queue.js',
    '/worker/camera.js',
    '/worker/manifest.webmanifest',
    '/owners.json',
    '/shared/storage.js',
    '/shared/i18n.js',
    '/shared/format.js',
    '/shared/config.js',
    '/shared/api.js',
    '/shared/base.css',
    '/shared/lang/en.json',
    '/shared/lang/te.json',
    '/icons/icon-192.png',
    '/icons/icon-512.png'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            return Promise.all(
                SHELL_ASSETS.map(function (url) {
                    return cache.add(url).catch(function () {
                        // Skip missing optional icons during local dev before icons are added
                    });
                })
            );
        })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(
                keys.filter(function (k) { return k !== CACHE_NAME; })
                    .map(function (k) { return caches.delete(k); })
            );
        }).then(function () {
            return self.clients.claim();
        })
    );
});

self.addEventListener('message', function (event) {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('fetch', function (event) {
    var req = event.request;
    if (req.method !== 'GET') return;

    var url = new URL(req.url);
    if (url.origin !== self.location.origin) {
        // Never intercept cross-origin requests (Apps Script API)
        return;
    }

    if (url.pathname === '/owners.json') {
        // Network-first with cached fallback
        event.respondWith(
            fetch(req).then(function (res) {
                if (res && res.ok) {
                    var copy = res.clone();
                    caches.open(CACHE_NAME).then(function (c) { c.put(req, copy); });
                }
                return res;
            }).catch(function () {
                return caches.match(req, { ignoreSearch: true });
            })
        );
        return;
    }

    var isWorkerOrShared = url.pathname.indexOf('/worker/') === 0 ||
        SHELL_ASSETS.indexOf(url.pathname) !== -1;

    if (!isWorkerOrShared) {
        return;
    }

    // Cache-first with background refresh (stale-while-revalidate; ignoreSearch keeps ?o=<slug> working offline)
    event.respondWith(
        caches.match(req, { ignoreSearch: true }).then(function (cached) {
            var networkFetch = fetch(req).then(function (res) {
                if (res && res.ok) {
                    var copy = res.clone();
                    caches.open(CACHE_NAME).then(function (c) { c.put(req, copy); });
                }
                return res;
            }).catch(function () {
                return cached;
            });
            return cached || networkFetch;
        })
    );
});

