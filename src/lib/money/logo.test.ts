import { describe, expect, it } from 'vitest'
import { touchesEdge } from './logo'

const img = (w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]) => {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(paint(x, y), (y * w + x) * 4)
  return d
}
const RED: [number, number, number, number] = [204, 0, 0, 255]
const WHITE: [number, number, number, number] = [255, 255, 255, 255]
const CLEAR: [number, number, number, number] = [0, 0, 0, 0]

describe('logo edge check', () => {
  it('flags a bullseye drawn to the edge (Target)', () => {
    const r = 8
    expect(touchesEdge(img(16, 16, (x, y) => (Math.hypot(x - 7.5, y - 7.5) <= r ? RED : CLEAR)), 16, 16)).toBe(true)
  })
  it('leaves a logo with its own white or clear margin alone (Capital One, Venmo)', () => {
    const inner = (x: number, y: number) => x > 2 && x < 13 && y > 2 && y < 13
    expect(touchesEdge(img(16, 16, (x, y) => (inner(x, y) ? RED : WHITE)), 16, 16)).toBe(false)
    expect(touchesEdge(img(16, 16, (x, y) => (inner(x, y) ? RED : CLEAR)), 16, 16)).toBe(false)
  })
})
