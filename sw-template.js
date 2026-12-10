// App-shell service worker. Built by the plugin in vite.config.ts, which fills
// in the build id and the list of files; do not register this file in dev.
//
// - Navigations: network first (a fresh deploy loads when online), the cached
//   index.html when the network fails or stalls, so the app opens offline.
// - Built files: cache first; their names carry a content hash.
// - Other origins (Supabase) and /classic are never touched.
// It waits to take over until the page says so (see src/lib/sw.ts).

const BUILD = __BUILD__
const PRECACHE = __PRECACHE__
const CACHE = `ob-shell-${BUILD}`
const NAV_TIMEOUT_MS = 3500

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)))
})

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('ob-shell-') && key !== CACHE) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

const shell = () => caches.open(CACHE).then((c) => c.match('/index.html', { ignoreVary: true }))

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/classic')) return

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const timeout = new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS))
      try {
        const res = await Promise.race([fetch(req), timeout])
        if (res && res.ok) return res
      } catch { /* offline */ }
      return (await shell()) ?? fetch(req)
    })())
    return
  }

  // By URL, ignoring Vary: module scripts are requested with an Origin header
  // the precache fetch didn't send, and a Vary: Origin reply would never match.
  e.respondWith(caches.open(CACHE).then((c) => c.match(req.url, { ignoreVary: true })).then((hit) => hit ?? fetch(req)))
})

// Web push (life app reminders): { title, body, url, tag }. Tapping opens or
// focuses the app at url.
self.addEventListener('push', (e) => {
  let data = {}
  try { data = e.data ? e.data.json() : {} } catch { data = { body: e.data && e.data.text() } }
  e.waitUntil(self.registration.showNotification(data.title || 'Open Brain', {
    body: data.body || '',
    tag: data.tag,
    data: { url: data.url || '/' },
    icon: '/icons/icon-192.png',
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = (e.notification.data && e.notification.data.url) || '/'
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of all) {
      if ('focus' in c) {
        await c.focus()
        if ('navigate' in c) await c.navigate(url).catch(() => {})
        return
      }
    }
    await self.clients.openWindow(url)
  })())
})
