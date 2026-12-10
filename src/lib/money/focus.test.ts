import { describe, expect, it } from 'vitest'
import { holdsEnter } from './focus'

describe('holdsEnter', () => {
  it('nothing, the window and plain content never hold Enter', () => {
    const div = document.createElement('div')
    expect(holdsEnter(null)).toBe(false)
    expect(holdsEnter(window)).toBe(false)
    expect(holdsEnter(div)).toBe(false)
  })

  it('a button holds Enter only while the keyboard is on it, and so does anything inside it', () => {
    const button = document.createElement('button')
    const label = document.createElement('span')
    button.append(label)
    document.body.append(button)
    expect(holdsEnter(button)).toBe(false) // not focused at all
    expect(holdsEnter(label)).toBe(false)
    // The browser decides what counts as the keyboard's focus; the helper asks it, for the control and its contents alike.
    button.matches = ((sel: string): boolean => sel === ':focus-visible') as unknown as typeof button.matches
    expect(holdsEnter(button)).toBe(true)
    expect(holdsEnter(label)).toBe(true)
    // An engine that doesn't know the selector leaves Enter with the control.
    button.matches = (() => { throw new SyntaxError('unknown pseudo-class') }) as unknown as typeof button.matches
    expect(holdsEnter(button)).toBe(true)
    button.remove()
  })
})
