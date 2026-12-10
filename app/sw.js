// Offline support for the web version: network-first, falling back to the last cached copy.
// (Installed games themselves live in IndexedDB, not here.)
const CACHE = 'txd-shell-v2';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (/\.(sb3|webm|mp4)$/.test(url.pathname)) return; // large files: never cache here
  if (url.pathname.includes('/api/')) return;           // account data: always live, never cached
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
