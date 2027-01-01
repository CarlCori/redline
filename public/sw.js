// REDLINE service worker — только свой origin, только GET, API/ws — всегда сеть.
const CACHE = 'redline-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(async () => {
    const keys = await Promise.all([...self.caches.keys()]);
    for (const k of keys) if (k !== CACHE) await self.caches.delete(k);
    self.clients.claim();
  });
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin !== self.origin) return;
  const p = url.pathname.replace(/^\//, '');
  if (p.startsWith('ws') || p.startsWith('api')) return; // API и WebSocket — всегда сеть
  const isNav = p === '' || p === 'index.html';
  const isAsset = p.startsWith('assets/');
  if (isNav) {
    const cacheReq = new Request(url, { method: 'GET' });
    fetch(e.request.clone()).then((res) => {
      if (res.ok) self.caches.open(CACHE).then((c) => c.put(cacheReq, res.clone()));
    }).catch(() => {});
    fetch(e.request).then((res) => {
      if (res.ok) self.caches.open(CACHE).then((c) => c.put(cacheReq, res.clone()));
      return res;
    }).catch(() => {
      return self.caches.open(CACHE).then((c) => c.match(cacheReq));
    });
    return;
  }
  if (isAsset) {
    return self.caches.open(CACHE).then((c) => c.match(e.request)).then((res) => {
      if (res) return res;
      return fetch(e.request).then((r) => {
        if (r.ok) self.caches.open(CACHE).then((c) => c.put(e.request, r.clone()));
        return r;
      });
    });
  }
  return fetch(e.request).then((res) => {
    if (res.ok) self.caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
    return res;
  }).catch(() => self.caches.open(CACHE).then((c) => c.match(e.request)));
});
