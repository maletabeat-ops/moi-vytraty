// Offline support. Bump VERSION when files change so phones drop the old cache.
const VERSION = 'vytraty-v13';
const FILES = ['./', './index.html', './css/app.css', './js/app.js', './js/money.js', './js/store.js', './manifest.json',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
const TIMEOUT = 3000; // on a weak connection, open from cache after 3 s

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Only good responses are cached: never a 404, 500 or redirect page.
function remember(req, res) {
  if (res && res.ok && res.type !== 'opaqueredirect') {
    const copy = res.clone();
    caches.open(VERSION).then(c => c.put(req, copy));
  }
  return res;
}

// Own files: network first (so updates arrive together), cache if offline or slow.
function networkFirst(req) {
  return new Promise(resolve => {
    let done = false;
    const fromCache = () => caches.match(req, { ignoreSearch: true }).then(hit => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));
    const timer = setTimeout(() => fromCache().then(hit => { if (hit && !done) { done = true; resolve(hit); } }), TIMEOUT);
    fetch(req).then(res => {
      clearTimeout(timer);
      if (!res.ok) return fromCache().then(hit => hit || res);
      return remember(req, res);
    }).catch(() => { clearTimeout(timer); return fromCache().then(hit => hit || Response.error()); })
      .then(res => { if (!done) { done = true; resolve(res); } });
  });
}

// Fonts from Google: cache first, they never change.
function cacheFirst(req) {
  return caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  }));
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) e.respondWith(networkFirst(req));
  else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) e.respondWith(cacheFirst(req));
});
