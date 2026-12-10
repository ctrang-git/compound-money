import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup, configure } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'

// Vitest runs without globals, so Testing Library can't register this itself.
afterEach(() => cleanup())

// jsdom has no layout. react-modal-sheet measures its panel (react-use-measure,
// on ResizeObserver) before it slides in, so give it one size to measure.
globalThis.ResizeObserver ??= class {
  constructor(private cb: ResizeObserverCallback) {}
  observe(el: Element) { queueMicrotask(() => this.cb([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver)) }
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
// Node-environment tests (the server's) have no DOM.
if (typeof Element !== 'undefined') {
  const rect = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('react-modal-sheet-container')) return DOMRect.fromRect({ x: 0, y: 168, width: 400, height: 600 })
    return rect.call(this)
  }
}

// A sheet opens once react-modal-sheet has found and measured it (50 ms polls);
// under a full parallel run that can pass the default 1 s wait.
configure({ asyncUtilTimeout: 4000 })

// Sheets slide in over 500 ms; tests read their content at once.
MotionGlobalConfig.skipAnimations = true
