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
// iPhones bring the open app forward but ignore navigate() and the new address (seen Dec 23). So the tapped game is left in a
// small cache and also sent as a message; the page (src/app.js, "tapped alert") goes there itself, whichever reaches it first.
self.addEventListener('notificationclick', e => {
  e.notification.close(); const slot = String((e.notification.data || {}).slot || ''), u = new URL('./', self.registration.scope);
  const ok = /^[A-Z0-9-]+$/.test(slot); if (ok) u.hash = '#/game/' + slot;
  e.waitUntil((async () => {
    if (ok) try { await (await caches.open('tapped-alert')).put('tapped', new Response(JSON.stringify({ slot, at: Date.now() }))); } catch (x) { /* the message below still works */ }
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of cs) { if (ok) c.postMessage({ tapped: slot }); try { await c.focus(); return; } catch (x) { /* open a window below */ } }
    await self.clients.openWindow(u.href);
  })());
});
