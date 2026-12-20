/// <reference lib="webworker" />
import { PrecacheController, PrecacheRoute } from 'workbox-precaching'
import type { PrecacheEntry } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | PrecacheEntry)[] }

const scope = self.registration.scope
const legacyCache = `workbox-precache-v2-${scope}`
const cacheName = `djm-release-${scope}`
const marker = new URL('.djm-release-active', scope).href
const precache = new PrecacheController({ cacheName })

// Preserve the legacy cache during the first migration so open tabs can finish their work.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (self.registration.active && await caches.has(legacyCache) && !await caches.match(marker, { cacheName: legacyCache })) {
      await self.skipWaiting()
    }
  })())
})

// Register navigation before precache so even / and /index.html prefer the edge shell.
registerRoute(({ request, sameOrigin, url }) => sameOrigin && request.mode === 'navigate' && !/^\/api(?:\/|$)/.test(url.pathname),
  async ({ request }) => {
    try {
      return await fetch(request, { cache: 'no-store' })
    } catch {
      return await precache.matchPrecache('/index.html') ?? Response.error()
    }
  })
registerRoute(({ url, sameOrigin }) => sameOrigin && url.pathname === '/release.json',
  ({ request }) => fetch(request, { cache: 'no-store' }))

precache.precache(self.__WB_MANIFEST)
registerRoute(new PrecacheRoute(precache, { cleanURLs: false }))
registerRoute(({ url, sameOrigin }) => sameOrigin && /^\/assets\/.+-[\w-]{8,}\.[\w.]+$/.test(url.pathname),
  async ({ request }) => await caches.match(request, { cacheName: legacyCache, ignoreSearch: true }) ?? fetch(request))

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // A legacy cache retained by the bridge carries its own cleanup marker.
    if (await caches.has(legacyCache)) {
      const cache = await caches.open(legacyCache)
      if (await cache.match(marker)) await caches.delete(legacyCache)
      else await cache.put(marker, new Response('retained'))
    }
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  const port = event.ports[0]
  if (!port) return
  if (event.data === 'DJM_RELEASE') {
    event.waitUntil((async () => {
      const release = await precache.matchPrecache('/release.json')
      port.postMessage(release ? (await release.json()).id : null)
    })())
  }
  if (event.data === 'DJM_ACTIVATE') {
    event.waitUntil((async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      // A second tab may still need the old release's precached assets.
      if (tabs.length !== 1 || !event.source || !('id' in event.source) || tabs[0]?.id !== event.source.id) {
        port.postMessage('other-tabs')
        return
      }
      await self.skipWaiting()
      port.postMessage('activating')
    })())
  }
})
