import { useEffect } from 'react'

// Two locks keep the page behind still. Both are ref-counted, so stacked
// layers (a confirm over a sheet) share one.
//
// useScrollLock: the shell's lock, on for the whole phone app. iOS ignores
// overflow:hidden for touch, so a drag that no inner list can take would pan
// the document and slide the column, tab bar included. It cancels exactly
// those touchmoves.
//
// useSheetLock: Next Dollar's sheet lock (~/Documents/tally BottomSheet.jsx),
// a replica of react-modal-sheet's preventScrollMobileSafari minus the
// touchend that force-focused any field under a lifted finger (a scroll that
// ended on a field opened the keyboard). While it holds, the shell lock steps
// aside so the two never disagree.
//   - window freeze (overflow hidden + marginTop offset + pinned to 0,0): the
//     page behind can't move, and iOS can't auto-scroll the window on focus;
//   - touchmove preventDefault for touches no scroller owns and at scroller
//     boundaries, so native scroll can't steal the sheet drag; a scroller that
//     can't scroll vertically (a horizontal chip row) is left alone so
//     horizontal panning stays native;
//   - focus handler: a -2000px transform hides the field's position from iOS's
//     auto-reveal for one frame, then scrollIntoView puts it above the keyboard
//     once the keyboard has settled, instead of iOS guessing and overshooting.

let shellLocks = 0
let releaseShell: (() => void) | null = null
let sheetLocks = 0
let releaseSheet: (() => void) | null = null

function canScroll(el: Element, axis: 'x' | 'y', delta: number): boolean {
  const s = getComputedStyle(el)
  const overflow = axis === 'y' ? s.overflowY : s.overflowX
  if (overflow !== 'auto' && overflow !== 'scroll') return false
  if (axis === 'y') {
    if (el.scrollHeight <= el.clientHeight) return false
    // Finger moving down (delta > 0) scrolls toward the top.
    return delta > 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1
  }
  if (el.scrollWidth <= el.clientWidth) return false
  return delta > 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}

function lockShell() {
  const html = document.documentElement
  const prev = html.style.overflow
  html.style.overflow = 'hidden'
  let x = 0
  let y = 0
  const onStart = (e: TouchEvent) => { x = e.touches[0].clientX; y = e.touches[0].clientY }
  const onMove = (e: TouchEvent) => {
    if (sheetLocks > 0) return // the sheet lock owns touches while a sheet is up
    if (e.touches.length > 1 || !e.cancelable) return // leave pinch-zoom alone
    if (getSelection()?.isCollapsed === false) return // dragging a text-selection handle
    const dx = e.touches[0].clientX - x
    const dy = e.touches[0].clientY - y
    x = e.touches[0].clientX
    y = e.touches[0].clientY
    const axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    const delta = axis === 'x' ? dx : dy
    for (let el = e.target instanceof Element ? e.target : null; el && el !== document.body; el = el.parentElement) {
      if (canScroll(el, axis, delta)) return
    }
    e.preventDefault()
  }
  document.addEventListener('touchstart', onStart, { passive: true, capture: true })
  document.addEventListener('touchmove', onMove, { passive: false, capture: true })
  return () => {
    html.style.overflow = prev
    document.removeEventListener('touchstart', onStart, { capture: true })
    document.removeEventListener('touchmove', onMove, { capture: true })
  }
}

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'image', 'button', 'submit', 'reset'])
const KEYBOARD_BUFFER = 24

export const willOpenKeyboard = (t: EventTarget | null | undefined): t is HTMLElement =>
  (t instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(t.type)) ||
  t instanceof HTMLTextAreaElement ||
  (t instanceof HTMLElement && t.isContentEditable)

const isScrollable = (node: Element | null | undefined) => {
  if (!node || !(node instanceof Element)) return false
  const s = window.getComputedStyle(node)
  return /(auto|scroll)/.test(s.overflow + s.overflowX + s.overflowY) &&
    (node.scrollHeight !== node.clientHeight || node.scrollWidth !== node.clientWidth)
}

const getScrollParent = (node: Element | null | undefined): Element => {
  let n = isScrollable(node) ? node!.parentElement : node
  while (n && !isScrollable(n)) n = n.parentElement
  return n || document.scrollingElement || document.documentElement
}

function scrollFocusedIntoView(start: Element) {
  const root = document.scrollingElement || document.documentElement
  let target: Element | null = start
  while (target && target !== root) {
    const scrollable = getScrollParent(target)
    if (scrollable !== document.documentElement && scrollable !== document.body && scrollable !== target) {
      const scrollableTop = scrollable.getBoundingClientRect().top
      const targetTop = target.getBoundingClientRect().top
      const targetBottom = target.getBoundingClientRect().bottom
      const keyboardHeight = scrollable.getBoundingClientRect().bottom + KEYBOARD_BUFFER
      if (targetBottom > keyboardHeight) scrollable.scrollTop += targetTop - scrollableTop
    }
    target = scrollable.parentElement
  }
}

function lockSheet() {
  let scrollable: Element | null = null
  let lastY = 0
  const onTouchStart = (e: TouchEvent) => {
    scrollable = getScrollParent(e.composedPath()?.[0] as Element)
    lastY = e.changedTouches[0].pageY
  }
  const onTouchMove = (e: TouchEvent) => {
    if (!e.cancelable) return
    if (!scrollable || scrollable === document.documentElement || scrollable === document.body) {
      e.preventDefault()
      return
    }
    const y = e.changedTouches[0].pageY
    const scrollTop = scrollable.scrollTop
    const bottom = scrollable.scrollHeight - scrollable.clientHeight
    if (bottom === 0) return
    if ((scrollTop <= 0 && y > lastY) || (scrollTop >= bottom && y < lastY)) e.preventDefault()
    lastY = y
  }
  const onFocus = (e: FocusEvent) => {
    const target = e.composedPath()?.[0]
    if (!willOpenKeyboard(target)) return
    target.style.transform = 'translateY(-2000px)'
    requestAnimationFrame(() => {
      target.style.transform = ''
      const vv = window.visualViewport
      if (!vv) return
      if (vv.height < window.innerHeight) requestAnimationFrame(() => scrollFocusedIntoView(target))
      else vv.addEventListener('resize', () => scrollFocusedIntoView(target), { once: true })
    })
  }
  const onWindowScroll = () => window.scrollTo(0, 0)
  const docEl = document.documentElement
  const saved = {
    x: window.scrollX, y: window.scrollY,
    pad: docEl.style.paddingRight, overflow: docEl.style.overflow, marginTop: document.body.style.marginTop,
  }
  docEl.style.paddingRight = `${window.innerWidth - docEl.clientWidth}px`
  docEl.style.overflow = 'hidden'
  document.body.style.marginTop = `-${saved.y}px`
  window.scrollTo(0, 0)
  document.addEventListener('touchstart', onTouchStart, { passive: false, capture: true })
  document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true })
  document.addEventListener('focus', onFocus, true)
  window.addEventListener('scroll', onWindowScroll)
  return () => {
    docEl.style.paddingRight = saved.pad
    docEl.style.overflow = saved.overflow
    document.body.style.marginTop = saved.marginTop
    document.removeEventListener('touchstart', onTouchStart, { capture: true })
    document.removeEventListener('touchmove', onTouchMove, { capture: true })
    document.removeEventListener('focus', onFocus, true)
    window.removeEventListener('scroll', onWindowScroll)
    // Next Dollar restores the old offset; the shell never wants one (pinWindow).
    window.scrollTo(0, 0)
  }
}

/** The shell's lock: only inner lists move, never the document. */
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return
    if (shellLocks++ === 0) releaseShell = lockShell()
    return () => {
      if (--shellLocks === 0) { releaseShell?.(); releaseShell = null }
    }
  }, [active])
}

/** Next Dollar's background lock and focus handler, while a sheet or top panel is open. */
export function useSheetLock(active: boolean) {
  useEffect(() => {
    if (!active) return
    if (sheetLocks++ === 0) releaseSheet = lockSheet()
    return () => {
      if (--sheetLocks === 0) { releaseSheet?.(); releaseSheet = null }
    }
  }, [active])
}
