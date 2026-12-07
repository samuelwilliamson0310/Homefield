/* Homefield service worker (template: the build injects the precache list and version).
 *
 * - App shell: precached at install. Navigations check the network first and
 *   fall back to the cached app when offline. A new deploy installs alongside the old one and
 *   waits; the app shows an "Update" banner and activates it on request.
 * - Team logos/headshots from ESPN's image CDN: cache-first with a size cap.
 *   Only CORS responses are stored (opaque responses waste storage quota).
 * - Score, schedule and news requests are NOT intercepted. The app caches
 *   those itself (IndexedDB) with freshness labels, so stale data is never
 *   presented as live.
 */
const PRECACHE = __PRECACHE_MANIFEST__;
const VERSION = __CACHE_VERSION__;
const SHELL_CACHE = `homefield-shell-${VERSION}`;
const IMAGE_CACHE = 'homefield-img-v1';
const IMAGE_MAX_ENTRIES = 600;
const IMAGE_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const IMAGE_HOSTS = new Set(['a.espncdn.com']);

const scopeUrl = new URL(self.registration.scope);
const shellUrls = PRECACHE.map((p) => new URL(p, scopeUrl).href);
const shellSet = new Set(shellUrls);
const indexUrl = new URL('index.html', scopeUrl).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      // cache: 'reload' bypasses the HTTP cache so a deploy is picked up whole.
      cache.addAll(shellUrls.map((url) => new Request(url, { cache: 'reload' }))),
    ),
  );
  // First install has nothing to replace: take over immediately.
  if (!self.registration.active) self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('homefield-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'GET_VERSION' && event.source) event.source.postMessage({ type: 'VERSION', version: VERSION });
});

async function shellResponse(request) {
  const cache = await caches.open(SHELL_CACHE);
  return (await cache.match(request)) || fetch(request);
}

async function appNavigation(request) {
  try {
    // Preserve the browser's navigation request, including Sites sign-in redirects.
    return await fetch(request);
  } catch (error) {
    const cache = await caches.open(SHELL_CACHE);
    const index = await cache.match(indexUrl);
    if (index && !index.redirected) return index;
    throw error;
  }
}

async function trimImages(cache) {
  const keys = await cache.keys();
  if (keys.length <= IMAGE_MAX_ENTRIES) return;
  // Cache keys come back in insertion order: drop the oldest.
  await Promise.all(keys.slice(0, keys.length - IMAGE_MAX_ENTRIES).map((k) => cache.delete(k)));
}

async function imageResponse(event) {
  const request = event.request;
  const cache = await caches.open(IMAGE_CACHE);
  const hit = await cache.match(request);
  if (hit) {
    const stored = Number(hit.headers.get('sw-stored-at') || 0);
    if (Date.now() - stored < IMAGE_MAX_AGE_MS) return hit;
  }
  try {
    const res = await fetch(request);
    if (res.ok && res.type === 'cors') {
      const headers = new Headers(res.headers);
      headers.set('sw-stored-at', String(Date.now()));
      const body = await res.clone().blob();
      event.waitUntil(cache.put(request, new Response(body, { status: res.status, statusText: res.statusText, headers })).then(() => trimImages(cache)));
    }
    return res;
  } catch (err) {
    if (hit) return hit; // expired copy beats a broken image offline
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === scopeUrl.origin) {
    const bare = url.origin + url.pathname;
    if (request.mode === 'navigate') {
      if (bare === scopeUrl.href || bare === indexUrl) {
        event.respondWith(appNavigation(request));
      }
      return;
    }
    if (shellSet.has(bare)) event.respondWith(shellResponse(request));
    return;
  }

  if (IMAGE_HOSTS.has(url.hostname) && request.mode === 'cors') {
    event.respondWith(imageResponse(event));
  }
  // Everything else (provider APIs) goes straight to the network.
});

self.addEventListener('push', event => {
  const n = event.data.json();
  const route = /^#\/(game\/[a-z]+\/\d+|settings)$/.test(n.route) ? n.route : '#/';
  event.waitUntil(self.registration.showNotification(n.title, {
    body: n.body, tag: n.tag, icon: new URL('icons/icon-192.png', scopeUrl).href, data: { route }
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = indexUrl + event.notification.data.route;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window'});
    const client = windows.find(w => w.url.startsWith(scopeUrl.href));
    if (!client) return self.clients.openWindow(url);
    await client.focus();
    client.postMessage({type:'OPEN_ALERT',route:event.notification.data.route});
  })());
});
