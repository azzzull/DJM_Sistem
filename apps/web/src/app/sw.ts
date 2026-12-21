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

// Push notification dari Edge Function push-dispatch: { title, body, link, tag }.
type PushPayload = { title?: unknown; body?: unknown; link?: unknown; tag?: unknown }
const internalLink = (value: unknown) => typeof value === 'string' && /^\/(?![/\\])[A-Za-z0-9/_?=&.-]*$/.test(value) ? value : '/'

self.addEventListener('push', (event) => {
  let payload: PushPayload = {}
  try { payload = event.data?.json() as PushPayload ?? {} } catch { payload = { body: event.data?.text() } }
  const title = typeof payload.title === 'string' && payload.title ? payload.title : 'Diant Jaya Motor'
  event.waitUntil((async () => {
    await self.registration.showNotification(title, {
      body: typeof payload.body === 'string' ? payload.body : '',
      icon: '/djm-192.png',
      badge: '/djm-192.png',
      tag: typeof payload.tag === 'string' ? payload.tag : undefined,
      data: { url: internalLink(payload.link) },
    })
    // Tab yang terbuka memuat ulang jumlah di lonceng.
    for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage('DJM_NOTIFICATION')
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(internalLink((event.notification.data as { url?: unknown } | null)?.url), scope).href
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const tab = tabs.find((client) => new URL(client.url).origin === new URL(scope).origin)
    if (tab) {
      await tab.focus()
      await tab.navigate(target).catch(() => undefined)
      return
    }
    await self.clients.openWindow(target)
  })())
})
