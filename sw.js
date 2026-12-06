// Service worker: lets the home-screen app open with no signal, never serves stale scores.
// - Site files (page, JSON, icons): network first, cached copy only when offline.
// - Google Fonts: cache first (they never change).
// - ESPN and drand: not touched, always live.
const CACHE = 'squares-v1';
const SHELL = ['./', 'index.html', 'pool.json', 'bracket.json', 'results.json', 'overrides.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return r; })));
    return;
  }
  if (url.origin !== location.origin) return; // ESPN, drand: straight to the network
  e.respondWith(fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); const key = new Request(url.origin + url.pathname); caches.open(CACHE).then(c => c.put(key, copy)); }
    return r;
  }).catch(() => caches.match(new Request(url.origin + url.pathname)).then(hit => hit || caches.match('index.html'))));
});
