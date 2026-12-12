/* SiDANDI Field Service Worker — Scoped strictly to /field/
 * Security & Caching Policy:
 * 1. NEVER cache /api/* or any path outside /field/.
 * 2. NEVER cache non-GET requests or requests carrying Authorization headers.
 * 3. NEVER cache cross-origin responses.
 * 4. Precache only static app shell & versioned assets under /field/.
 */

const CACHE_VERSION = '__SIDANDI_FIELD_CACHE_VERSION__';
const CACHE_NAME =
  CACHE_VERSION === '__SIDANDI_FIELD_CACHE_VERSION__'
    ? 'sidandi-field-dev'
    : CACHE_VERSION;

const FIELD_BASE = '/field/';
const MODELS_CACHE_NAME = 'sidandi-field-models-v1';
const APP_SHELL_URL = '/field/index.html';
const OFFLINE_FALLBACK_URL = '/field/offline.html';

const INJECTED_PRECACHE = ["__SIDANDI_FIELD_PRECACHE_PLACEHOLDER__"];
const PRECACHE_URLS =
  INJECTED_PRECACHE.length === 1 &&
  INJECTED_PRECACHE[0] === '__SIDANDI_FIELD_PRECACHE_PLACEHOLDER__'
    ? [
        FIELD_BASE,
        OFFLINE_FALLBACK_URL,
        '/field/offline.css',
        '/field/manifest.webmanifest',
        '/field/icons/favicon.svg',
        '/field/icons/icon-192.png',
        '/field/icons/icon-512.png',
        '/field/icons/icon-maskable-512.png',
      ]
    : INJECTED_PRECACHE;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)),
  );
});

function isObsoleteShellCacheKey(key) {
  return (
    typeof key === 'string' &&
    key.startsWith('sidandi-field-') &&
    key !== CACHE_NAME &&
    key !== MODELS_CACHE_NAME
  );
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(isObsoleteShellCacheKey)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (data.type === 'CLEAR_SHELL_CACHE') {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith('sidandi-field-') && key !== MODELS_CACHE_NAME)
              .map((key) => caches.delete(key)),
          ),
        ),
    );
  }
});

function isCacheableStaticFieldAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (!url.pathname.startsWith(FIELD_BASE)) return false;
  if (url.pathname.startsWith('/api/')) return false;
  return (
    url.pathname.startsWith('/field/assets/') ||
    url.pathname.startsWith('/field/icons/') ||
    url.pathname === '/field/manifest.webmanifest' ||
    url.pathname === '/field/offline.css' ||
    url.pathname === OFFLINE_FALLBACK_URL
  );
}

function isCacheableBiometricModel(url) {
  return (
    url.origin === self.location.origin &&
    url.pathname.startsWith('/field/models/')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Strict bypass: non-GET, authenticated requests, cross-origin, or outside /field/
  if (request.method !== 'GET') return;
  if (request.headers.has('Authorization')) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (!url.pathname.startsWith(FIELD_BASE)) return;

  // Navigation requests under /field/*: Network-first with app shell -> offline.html fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(APP_SHELL_URL, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const shell = (await cache.match(APP_SHELL_URL)) || (await cache.match(FIELD_BASE));
          if (shell) return shell;
          const offline = await cache.match(OFFLINE_FALLBACK_URL);
          if (offline) return offline;
          return new Response('Offline', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }),
    );
    return;
  }

  // Local biometric model weights under /field/models/: cache-first in persistent model store
  if (isCacheableBiometricModel(url)) {
    event.respondWith(
      caches.open(MODELS_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          await cache.put(request, response.clone());
        }
        return response;
      }),
    );
    return;
  }

  // Static assets under /field/*: Cache-first, populate cache on miss
  if (isCacheableStaticFieldAsset(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          await cache.put(request, response.clone());
        }
        return response;
      }),
    );
  }
});
