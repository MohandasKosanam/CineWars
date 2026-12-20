// CineWars Minimal Service Worker (CW-009)
// Caches static shell and immutable hashed assets only; NEVER intercepts /api/* or Socket.IO.
const CACHE_NAME = 'cinewars-shell-v6';
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/assets/card-back.webp',
  '/assets/card-back.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never intercept API endpoints or Socket.IO real-time transport
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io')) return;

  // Network-first for HTML navigation & manifest so new deployments arrive immediately
  if (
    req.mode === 'navigate' ||
    req.headers.get('accept')?.includes('text/html') ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(url.pathname === '/manifest.webmanifest' ? req : '/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(url.pathname === '/manifest.webmanifest' ? req : '/'))
    );
    return;
  }

  // Cache-first for immutable static assets (hashed JS/CSS, fonts, portraits, card back)
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
