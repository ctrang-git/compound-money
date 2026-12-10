// The home-screen app's status bar is opaque (index.html: black) from the next time
// Compound is added to the Home Screen; iOS keeps an existing install's see-through bar.
// Under a see-through bar the app runs edge to edge (top inset > 0) and needs its
// iOS 26 workarounds (index.css: html.translucent-bar). Under an opaque one the inset is 0.

/** A see-through status bar: the home-screen app with a top inset. */
export const isTranslucentBar = (standalone: boolean, topInsetPx: number) => standalone && topInsetPx > 0

/** Reads the top inset and flags html.translucent-bar before the first render. */
export function markStatusBar(doc: Document = document, win: Window = window) {
  const probe = doc.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top)'
  doc.documentElement.appendChild(probe)
  const inset = parseFloat(win.getComputedStyle(probe).paddingTop) || 0
  probe.remove()
  const standalone = win.matchMedia?.('(display-mode: standalone)').matches ?? false
  doc.documentElement.classList.toggle('translucent-bar', isTranslucentBar(standalone, inset))
}
