import { describe, expect, it } from 'vitest'
import { isTranslucentBar, markStatusBar } from './statusBar'

describe('status bar', () => {
  it('is see-through only in the home-screen app with a top inset', () => {
    expect(isTranslucentBar(true, 62)).toBe(true) // today's install: black-translucent
    expect(isTranslucentBar(true, 0)).toBe(false) // re-added: opaque bar, pages start below it
    expect(isTranslucentBar(false, 47)).toBe(false) // Safari: no home-screen workarounds
  })
  it('leaves no probe behind and sets no flag in a plain browser', () => {
    markStatusBar()
    expect(document.documentElement.classList.contains('translucent-bar')).toBe(false)
    expect(document.documentElement.childElementCount).toBe(2) // head and body
  })
})
