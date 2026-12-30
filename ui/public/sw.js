// Network-only for all project and pairing data. Cache only the reconnect screen.
const fallback = 'frameweave-reconnect-v1'
self.addEventListener('install', event => {
  event.waitUntil(caches.open(fallback).then(cache => cache.add('/offline.html')))
})
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})
self.addEventListener('fetch', event => {
  const { request } = event
  if (request.mode !== 'navigate' || new URL(request.url).pathname !== '/') return
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(fallback)
    return await cache.match('/offline.html') || Response.error()
  }))
})
