// iOS doesn't shrink the layout viewport when the keyboard opens; only the
// visual viewport shrinks. Flag <html data-kb> while the keyboard is up so the
// tab bar can step aside. Sheets size themselves (react-modal-sheet), so this
// no longer publishes any sizes.
export const KEYBOARD_PX = 80

export const keyboardUp = () => document.documentElement.dataset.kb !== undefined

export function trackKeyboard() {
  const vv = window.visualViewport
  if (!vv) return
  const root = document.documentElement
  const update = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
    if (kb > KEYBOARD_PX) root.dataset.kb = ''
    else delete root.dataset.kb
  }
  vv.addEventListener('resize', update)
  vv.addEventListener('scroll', update)
  window.addEventListener('orientationchange', () => setTimeout(update, 300))
  update()
}
