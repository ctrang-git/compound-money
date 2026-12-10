// Registers the app-shell service worker (built by the plugin in vite.config.ts)
// and reports when a newer build is waiting. The new worker never takes over by
// itself: an open page may still lazy-load chunks the old build shipped, so it
// waits until the person taps Reload.

type Listener = (ready: boolean) => void
let waiting: ServiceWorker | null = null
const listeners = new Set<Listener>()
const emit = () => listeners.forEach((l) => l(!!waiting))

export function onUpdateReady(l: Listener) {
  listeners.add(l)
  l(!!waiting)
  return () => { listeners.delete(l) }
}

export function applyUpdate() {
  if (!waiting) return location.reload()
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
  waiting.postMessage('skip-waiting')
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  const watch = (w: ServiceWorker | null) => {
    if (!w) return
    w.addEventListener('statechange', () => {
      // "installed" with a controller present = an update, not the first install.
      if (w.state === 'installed' && navigator.serviceWorker.controller) { waiting = w; emit() }
    })
  }
  if (reg.waiting && navigator.serviceWorker.controller) { waiting = reg.waiting; emit() }
  watch(reg.installing)
  reg.addEventListener('updatefound', () => watch(reg.installing))
  // A home-screen app resumes without navigating, so it would rarely check.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {})
  })
}
