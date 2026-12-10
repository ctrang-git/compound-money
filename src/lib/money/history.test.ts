import { describe, expect, it } from 'vitest'
import { availableRanges, defaultRange, inRange, nearest, plot, rangeStart, spanDays } from './history'

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(from) + i * 86400_000).toISOString().slice(0, 10), net: 100 + i }))

describe('ranges', () => {
  it('starts with 1M only, defaulting to it', () => {
    const s = days('2026-11-09', 2)
    expect(availableRanges(s)).toEqual(['1M'])
    expect(defaultRange(availableRanges(s))).toBe('1M')
  })
  it('adds 3M once history is longer than a month, and defaults to 3M', () => {
    const s = days('2026-11-09', 40)
    expect(availableRanges(s)).toEqual(['1M', '3M'])
    expect(defaultRange(availableRanges(s))).toBe('3M')
  })
  it('adds YTD past 3 months, 1Y past YTD, All past a year', () => {
    expect(availableRanges(days('2026-03-01', 100))).toEqual(['1M', '3M', 'YTD'])
    // Ending in February, YTD is shorter than 3M; 1Y needs history longer than both, which a start in November has.
    expect(availableRanges(days('2026-11-09', 100))).toEqual(['1M', '3M', 'YTD', '1Y'])
    expect(availableRanges(days('2026-12-20', 50))).toEqual(['1M', '3M']) // 3M only needs more than a month; YTD needs more than 3M
    expect(availableRanges(days('2026-11-09', 400))).toEqual(['1M', '3M', 'YTD', '1Y', 'All'])
    expect(defaultRange(availableRanges(days('2026-11-09', 400)))).toBe('3M')
  })
  it('computes starts by calendar month', () => {
    expect(rangeStart('1M', '2027-03-31')).toBe('2027-02-28')
    expect(rangeStart('YTD', '2027-03-31')).toBe('2027-01-01')
    expect(rangeStart('1Y', '2027-03-31')).toBe('2026-03-31')
    expect(rangeStart('All', '2027-03-31')).toBeNull()
  })
  it('filters to a range ending at the last point', () => {
    const s = days('2026-11-09', 60)
    expect(inRange(s, '1M')[0].date).toBe('2026-12-07')
    expect(inRange(s, 'All')).toHaveLength(60)
  })
  it('measures span in days', () => {
    expect(spanDays(days('2026-11-09', 2))).toBe(1)
    expect(spanDays(days('2026-11-09', 1))).toBe(0)
  })
})

describe('plot', () => {
  it('places points on a time axis with the high at the top', () => {
    const p = plot([{ date: '2026-11-01', net: 10 }, { date: '2026-11-02', net: 30 }, { date: '2026-11-11', net: 20 }], 100, 50)
    expect(p.pts.map((x) => x.x)).toEqual([0, 10, 100])
    expect(p.pts[1].y).toBe(0)
    expect(p.pts[0].y).toBe(50)
    expect([p.hi, p.lo, p.hiAt, p.loAt]).toEqual([30, 10, 1, 0])
    expect(nearest(p.pts, 60)).toBe(2)
    expect(nearest(p.pts, 4)).toBe(0)
  })
  it('draws a flat line through the middle', () => {
    const p = plot([{ date: '2026-11-01', net: 5 }, { date: '2026-11-02', net: 5 }], 100, 50)
    expect(p.pts.every((x) => x.y === 25)).toBe(true)
  })
})
