import { keyboardUp } from './viewport'

// The window must never stay scrolled. In the home-screen app #root is 100lvh
// (the iOS 26 workaround in index.css) while the layout viewport is shorter
// by about the top safe-area inset, so the document has ~59px of scroll range.
// iOS uses it on its own: revealing a focused field, resuming with a stale
// viewport, a momentum touch the shell lock can't cancel. Nothing scrolled it
// back, so the column stayed shifted with the tab bar half off screen.
//
// Snap to 0 on any window scroll (while the keyboard is down: with it up, iOS
// is revealing a page field and gets it back when the keyboard closes), when
// the keyboard closes, on resume, and after rotating.

const snap = () => {
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0)
}

/** Snap now and again once iOS has finished settling the viewport. */
const settle = () => {
  snap()
  requestAnimationFrame(snap)
  setTimeout(snap, 350)
}

export function pinWindow() {
  window.addEventListener('scroll', () => { if (!keyboardUp()) snap() }, { passive: true })

  let wasUp = keyboardUp()
  window.visualViewport?.addEventListener('resize', () => {
    const up = keyboardUp()
    if (wasUp && !up) settle()
    wasUp = up
  })
  // A field losing focus to nothing is the keyboard going down.
  document.addEventListener('focusout', (e) => {
    if (!e.relatedTarget) setTimeout(() => { if (!keyboardUp()) settle() }, 50)
  })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') settle() })
  window.addEventListener('pageshow', settle)
  window.addEventListener('focus', settle)
  window.addEventListener('orientationchange', () => setTimeout(settle, 300))
  screen.orientation?.addEventListener?.('change', () => setTimeout(settle, 300))
  settle()
}
