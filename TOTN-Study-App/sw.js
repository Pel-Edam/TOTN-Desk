self.addEventListener('install', event => { self.skipWaiting(); });
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.clients.claim();
    // navigate() settles only after activation ends, so do not await it.
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      client.navigate(client.url).catch(() => {});
    }
  })());
});
// Pass-through fetch listener: keeps the app installable and the install prompt eligible.
// It never responds, so requests always go to the local server as usual.
self.addEventListener('fetch', () => {});
