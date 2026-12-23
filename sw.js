const CACHE_NAME = 'junior-sound-shell-v1.3.2';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles/main.css',
  './manifest.webmanifest',
  './version.json',
  './catalogo-familiar.json',
  './security/blocked-hashes.json',
  './assets/icon-192.svg',
  './assets/icon-512.svg',
  './src/ui/app.js',
  './src/security/scanner.js',
  './src/storage/library-db.js',
  './src/usb/usb-transfer.js',
  './src/search/music-sources.js',
  './src/search/lyrics-finder.js',
  './src/audio/video-to-audio.js',
  './src/audio/karaoke-sync.js',
  './src/audio/dsp-engine.js',
  './src/pwa/updater.js',
];

const DYNAMIC_JSON_FILES = [
  '/version.json',
  '/catalogo-familiar.json',
  '/security/blocked-hashes.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' }))
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Las descargas externas de canciones pasan directo por el escáner en la app
    return;
  }

  const isDynamicJson = DYNAMIC_JSON_FILES.some((suffix) => url.pathname.endsWith(suffix));
  if (isDynamicJson) {
    event.respondWith(
      fetch(req)
        .then((networkResp) => {
          if (networkResp && networkResp.ok) {
            const clone = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkResp;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((networkResp) => {
          if (networkResp && networkResp.ok) {
            const clone = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkResp;
        })
        .catch(() => cached);

      return cached || fetchPromise;
    })
  );
});
