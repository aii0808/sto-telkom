// Lightweight Network-First PWA Service Worker (STO Telkom Akses Payakumbuh)
// Tidak pernah meng-cache API/Supabase agar data operasional selalu 100% realtime.
const CACHE_NAME = 'sto-pwa-shell-v1';
const SHELL_ASSETS = ['/', '/index.html', '/logoTelkom.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Lewati semua request lintas origin (Supabase, tile peta OSM/Leaflet, API backend)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api')) {
    return;
  }

  // Network-first untuk navigasi & aset lokal, fallback cache hanya saat offline
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('/index.html')))
  );
});
