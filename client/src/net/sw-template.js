/* global self, caches, fetch, Request, URL, setTimeout */
// Service worker template. NOT bundled: the 'allnighter-pwa' plugin in client/vite.config.ts
// fills in VERSION and PRECACHE at build time and writes client/dist/sw.js.
//
// - Precaches the player page (index.html + its hashed JS/CSS + icons + manifest), so a second
//   play, or a reload after the signal dropped, loads from the phone.
// - Hashed /assets/* never change: cache first. The page itself: network first (3 s), then cache,
//   so a new build shows up on the next online load.
// - Never touches /api/* or /ws (scores, revival, board): those always go to the network.
// - Updates: a new build has a new VERSION, so the browser installs the new worker on the next
//   visit; it activates at once (skipWaiting + clients.claim) and deletes the old cache. The page
//   that is already open keeps running its loaded code (no surprise reload mid-game).

const VERSION = '__SW_VERSION__';
const PRECACHE = ['__SW_PRECACHE__'];
const CACHE = `allnighter-${VERSION}`;
const SHELL = '/index.html';
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('allnighter-') && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isNeverCached(url) {
  return url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws');
}

function isPlayerPage(url) {
  return url.pathname === '/' || url.pathname === '/index.html';
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest'
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isNeverCached(url)) return;
  if (request.mode === 'navigate') {
    if (isPlayerPage(url)) event.respondWith(networkFirst(request));
    return; // /board and /admin: plain network, they run on the booth laptop.
  }
  if (isStaticAsset(url)) event.respondWith(cacheFirst(request));
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}

async function networkFirst(request) {
  const network = fetch(request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(SHELL, copy));
    }
    return response;
  });
  const offline = network.catch(() => null); // Offline: fall through to the cache.
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
  const fast = await Promise.race([offline, timeout]);
  if (fast) return fast;
  const cached = await caches.match(SHELL);
  return cached ?? network; // Nothing cached yet: keep waiting for the network.
}
