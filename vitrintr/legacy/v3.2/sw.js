'use strict';

const CACHE_NAME = 'vitrintr-shell-v3.2';
const RUNTIME_CACHE = 'vitrintr-runtime-v3.2';
const APP_SHELL = [
    './',
    './index.html',
    './styles.css',
    './data.js',
    './app.js',
    './admin.js',
    './manifest.json'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(APP_SHELL))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys
                    .filter(k => k !== CACHE_NAME && k !== RUNTIME_CACHE)
                    .map(k => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);

    // Same-origin app shell: Network-first with cache fallback
    if (url.origin === self.location.origin) {
        event.respondWith(
            fetch(req)
                .then(res => {
                    if (res && res.status === 200) {
                        const clone = res.clone();
                        caches.open(CACHE_NAME).then(c => c.put(req, clone));
                    }
                    return res;
                })
                .catch(() => caches.match(req).then(cached => cached || caches.match('./index.html')))
        );
        return;
    }

    // External static assets (fonts, favicons, icons): Stale-while-revalidate
    if (
        url.hostname.includes('fonts.googleapis.com') ||
        url.hostname.includes('gstatic.com') ||
        url.hostname.includes('google.com') ||
        url.hostname.includes('unpkg.com') ||
        url.hostname.includes('cdn.jsdelivr.net')
    ) {
        event.respondWith(
            caches.open(RUNTIME_CACHE).then(cache =>
                cache.match(req).then(cached => {
                    const networkFetch = fetch(req).then(res => {
                        if (res && (res.status === 200 || res.type === 'opaque')) {
                            cache.put(req, res.clone());
                        }
                        return res;
                    }).catch(() => cached);
                    return cached || networkFetch;
                })
            )
        );
    }
});
