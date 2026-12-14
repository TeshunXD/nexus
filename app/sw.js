// Offline support for the web version: network-first, falling back to the last cached copy.
// Installed Scratch games live in IndexedDB. Installed Godot games live in the 'nexus-games' cache
// and are served from play/<id>/<version>/ below, so they run offline.
const CACHE = 'txd-shell-v3';
const GAMES = 'nexus-games';
const PLAY = new URL('play/', self.registration.scope).pathname;
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('txd-shell-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith(PLAY)) {
    e.respondWith(caches.open(GAMES).then((c) => c.match(url.origin + url.pathname)).then((res) => res || new Response(
      '<!doctype html><meta charset="utf-8"><body style="background:#000;color:#ccc;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0">This game isn’t installed. Install it in Nexus first.',
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
    return;
  }
  if (/\/games\/[^/]+\/build\//.test(url.pathname)) return; // Godot game downloads: stored by the installer
  if (/\.(sb3|webm|mp4)(\.\d+)?$/.test(url.pathname)) return; // large files: never cache here
  if (url.pathname.includes('/api/')) return;           // account data: always live, never cached
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
