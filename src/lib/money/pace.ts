// The desktop Summary's extra reads off the pace curves, and round gridlines
// for its charts. Pure: the curves come from lib/money/summary.

import { round2 } from './goals'
import type { DayPoint } from './summary'

/**
 * Where the month lands if the rest of it goes as the usual month does from
 * today on: spent so far plus what the usual curve still adds by the month's
 * last day. Null without history, with nothing to go on yet, or once the month
 * has run its length.
 */
export function projectedMonthEnd(cum: DayPoint[], ref: DayPoint[], daysInMonth: number): number | null {
  if (!cum.length || !ref.length || cum.length >= daysInMonth) return null
  const at = (day: number) => ref[Math.min(day, ref.length) - 1].cum
  return round2(cum[cum.length - 1].cum + at(daysInMonth) - at(cum.length))
}

/** Round gridline values from 0 up to `max`: about `count` steps of 1, 2, 2.5 or 5 times a power of ten. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0) || !Number.isFinite(max)) return [0]
  const raw = max / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw - 1e-9)!
  const out: number[] = []
  for (let i = 0; i * step <= max + step * 1e-9; i++) out.push(round2(i * step))
  return out
}
