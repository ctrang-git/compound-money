// The history chart's maths (Net worth, Investments' Value, a holding's line):
// which range buttons exist, the default range, and points on a time axis.

import type { Point } from './accounts'

export const RANGES = ['1M', '3M', 'YTD', '1Y', 'All'] as const
export type Range = (typeof RANGES)[number]

/** Under this many days of data the chart says when history starts instead of offering ranges. */
export const SHORT_DAYS = 7

const shift = (date: string, months: number) => {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  t.setUTCDate(Math.min(d, last))
  return t.toISOString().slice(0, 10)
}

/** First day a range covers, ending at `end`; null for All. */
export function rangeStart(range: Range, end: string): string | null {
  switch (range) {
    case '1M': return shift(end, -1)
    case '3M': return shift(end, -3)
    case 'YTD': return `${end.slice(0, 4)}-01-01`
    case '1Y': return shift(end, -12)
    case 'All': return null
  }
}

/**
 * A range's button appears only once history goes back further than the ranges
 * before it (all of them, so a January YTD shorter than 3M doesn't let 1Y in
 * early). 1M is always there.
 */
export function availableRanges(series: Point[]): Range[] {
  if (!series.length) return ['1M']
  const first = series[0].date, end = series[series.length - 1].date
  return RANGES.filter((_, i) => RANGES.slice(0, i).every((prev) => first < rangeStart(prev, end)!))
}

/** The longest available range up to 3M. */
export const defaultRange = (avail: Range[]): Range => (avail.includes('3M') ? '3M' : '1M')

export function inRange(series: Point[], range: Range): Point[] {
  if (!series.length) return series
  const start = rangeStart(range, series[series.length - 1].date)
  return start ? series.filter((p) => p.date >= start) : series
}

/** Whole days from the first point to the last. */
export const spanDays = (series: Point[]) =>
  series.length < 2 ? 0 : Math.round((Date.parse(series[series.length - 1].date) - Date.parse(series[0].date)) / 86400_000)

/** Points on a time axis in a width × height box (top = high), with where the high and low sit. */
export function plot(series: Point[], width: number, height: number) {
  if (!series.length) return { pts: [] as { x: number; y: number }[], hi: 0, lo: 0, hiAt: 0, loAt: 0 }
  const t0 = Date.parse(series[0].date)
  const span = Date.parse(series[series.length - 1].date) - t0 || 1
  const vals = series.map((p) => p.net)
  const hi = Math.max(...vals), lo = Math.min(...vals)
  const vSpan = hi - lo || 1
  const pts = series.map((p) => ({
    x: series.length === 1 ? width : ((Date.parse(p.date) - t0) / span) * width,
    y: hi === lo ? height / 2 : height - ((p.net - lo) / vSpan) * height,
  }))
  return { pts, hi, lo, hiAt: vals.indexOf(hi), loAt: vals.indexOf(lo) }
}

/** The point nearest an x position on the chart. */
export function nearest(pts: { x: number }[], x: number): number {
  let best = 0
  for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].x - x) < Math.abs(pts[best].x - x)) best = i
  return best
}
