'use strict';
// Page files: the network first (so a deploy shows at once and nothing goes stale), the saved copy when there is no connection.
// Never touches /api/: the data and the queue of offline changes are handled by offline.js.
const CACHE = 'saulaya-shell-v1';
// keep in step with the scripts in index.html
const SHELL = ['./', 'index.html', 'style.css', 'config.js', 'sortable.min.js', 'recipe.js', 'offline-core.js', 'outbox.js', 'offline.js', 'offline-ui.js',
  'sell.js', 'users.js', 'library.js', 'plans.js', 'plugins.js', 'website.js', 'media.js', 'calendar.js', 'search.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting())); // one missing file must not stop the rest
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, url = new URL(r.url);
  if (r.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
    return res;
  }).catch(() => caches.match(r).then(hit => hit || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
