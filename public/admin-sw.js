self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Réseau direct sans mise en cache des API sensibles d'administration
self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});
