// Offline cache (works where the page is served over HTTPS or on localhost).
const CACHE = 'bodyforecast-v25';
const FILES = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/model.js', 'js/store.js', 'js/health.js', 'js/body3d.js',
  'js/sample.js', 'js/foodsearch.js', 'js/photo.js', 'js/voice.js', 'js/coach.js', 'js/goal.js', 'js/game.js', 'js/watchsync.js', 'js/watchsetup.js', 'js/video.js', 'js/bodyphoto.js', 'js/bodyvideo.js', 'js/exercises.js', 'vendor/makehuman/body.json', 'vendor/makehuman/body.bin', 'vendor/zxing.min.js', 'vendor/three.module.js', 'vendor/three.core.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'no-cache' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Network first (so edits show up), cache as fallback when offline.
// no-cache = always ask the site if the file changed; else a phone can mix new and old files for 10 minutes after an update.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;   // food search goes straight to the internet
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
