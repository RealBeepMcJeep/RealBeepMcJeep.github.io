// Retire the old cache-first worker so existing bookmarks reach the redirect.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  await self.clients.claim();
  await self.registration.unregister();
  await caches.delete("aardwolf-help-6");
})()));
