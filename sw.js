const CACHE = 'facet-v16';

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/main.js',
  './js/game.js',
  './js/render.js',
  './js/generator.js',
  './js/surface.js',
  './js/rotate.js',
  './js/rng.js',
  './js/audio.js',
  './js/pieces.js',
  './vendor/three.module.min.js',
  './vendor/LICENSE',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './sounds/p39.mp3',
  './sounds/p42.mp3',
  './sounds/p45.mp3',
  './sounds/p48.mp3',
  './sounds/p51.mp3',
  './sounds/p54.mp3',
  './sounds/p57.mp3',
  './sounds/p60.mp3',
  './sounds/p63.mp3',
  './sounds/p66.mp3',
  './sounds/p69.mp3',
  './sounds/p72.mp3',
  './sounds/p75.mp3',
  './sounds/p78.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // cache: 'reload' skips the HTTP cache so a new version never stores old files.
      .then((cache) => cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (e) {
        return cache.match('./index.html');
      }
    })
  );
});
