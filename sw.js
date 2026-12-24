// Service worker: lets the home-screen app open with no signal, never serves stale scores.
// - Site files (page, JSON, icons): network first, cached copy only when offline.
// - Google Fonts: cache first (they never change).
// - ESPN and drand: not touched, always live.
const CACHE = 'squares-v2';
const SHELL = ['./', 'index.html', 'pool.json', 'bracket.json', 'results.json', 'overrides.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('squares-') && k !== CACHE) /* only our own: other sites share this origin */.map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return r; })));
    return;
  }
  if (url.origin !== location.origin) return; // ESPN, drand: straight to the network
  // cache: 'no-cache' revalidates with GitHub Pages (a quick 304 when unchanged), so an update shows on the next load, not 10 minutes later.
  e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
    if (r.ok) { const copy = r.clone(); const key = new Request(url.origin + url.pathname); caches.open(CACHE).then(c => c.put(key, copy)); }
    return r;
  }).catch(() => caches.match(new Request(url.origin + url.pathname)).then(hit => hit || caches.match('index.html'))));
});

// Close-call alerts: show the message, and open that game when it is tapped.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch (x) { /* show the plain fallback below */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Playoff Squares', { body: d.body || 'You have a close call. Tap to see it.', tag: d.tag || 'squares', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { slot: d.slot || '' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const u = new URL('./', self.registration.scope); if (/^[A-Z0-9-]+$/.test(e.notification.data.slot)) u.hash = '#/game/' + e.notification.data.slot;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async cs => {  // already open: bring it forward on that game
    for (const c of cs) try { await c.focus(); if (c.url !== u.href) await c.navigate(u.href); return; } catch (x) { /* open a new one below */ }
    await self.clients.openWindow(u.href);
  }));
});
