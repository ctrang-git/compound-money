// The Summary segment's math, ported from Next Dollar's store/selectors.js
// (recentMonthKeys, categorySpendForMonth, biggestMovers, monthlyTrend,
// categoryTrend, cumulativeSpendByDay, avgCumulativeByDay, averageMonthlySpend)
// with Money's definitions swapped in: spending is countsInMonth (refunds net,
// transfers, income and fund purchases out, pending only in the current month),
// income is isMoneyIn, and a category is its id (null = uncategorized).

import { round2 } from './goals.ts'
import { countsInMonth, isMoneyIn, monthOf, type SpendTx } from './spending.ts'

/** The rows and settings every Summary function reads. `today` decides the current month and its cutoff day. */
export interface Ledger {
  txs: SpendTx[]
  spendingAccounts: Set<string>
  today: Date
}

const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

/** n months ending at endKey, oldest first. */
export function recentMonthKeys(endKey: string, n: number): string[] {
  const [y, m] = endKey.split('-').map(Number)
  const keys: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const total = y * 12 + (m - 1) - i
    keys.push(`${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`)
  }
  return keys
}

/** The month's spending rows, by the same rule as the Categories totals. */
export function spendingFor(l: Ledger, month: string) {
  return l.txs.filter((t) => countsInMonth(t, month, l.spendingAccounts, keyOf(l.today)))
}

const sum = (rows: { amount: number }[]) => round2(rows.reduce((s, t) => s + t.amount, 0))

/** Category id (null = uncategorized) → spent in the month, optionally through a day of it. */
export function categorySpendForMonth(l: Ledger, month: string, throughDay?: number): Map<string | null, number> {
  const cutoff = throughDay != null ? `${month}-${String(throughDay).padStart(2, '0')}` : null
  const map = new Map<string | null, number>()
  for (const t of spendingFor(l, month)) {
    if (cutoff && t.date > cutoff) continue
    map.set(t.category_id, (map.get(t.category_id) ?? 0) + t.amount)
  }
  for (const [k, v] of map) map.set(k, round2(v))
  return map
}

export interface Mover { category: string | null; current: number; baseline: number; delta: number }

/**
 * Per-category change against a baseline, largest swing first. In the current
 * month both sides compare spending through today's day of the month; closed
 * months compare whole months. The baseline is the average of the prior n months.
 */
export function biggestMovers(l: Ledger, month: string, { baselineMonths = 1 } = {}): { movers: Mover[]; cutoffDay: number | null } {
  const partial = month === keyOf(l.today)
  const cutoffDay = partial ? l.today.getDate() : null
  const spendFor = (mk: string) => categorySpendForMonth(l, mk, cutoffDay ?? undefined)
  const cur = spendFor(month)
  const priorMaps = recentMonthKeys(month, baselineMonths + 1).slice(0, baselineMonths).map(spendFor)
  const cats = new Set<string | null>([...cur.keys(), ...priorMaps.flatMap((m) => [...m.keys()])])
  const movers = [...cats]
    .map((category) => {
      const current = cur.get(category) ?? 0
      const baseline = round2(priorMaps.reduce((s, m) => s + (m.get(category) ?? 0), 0) / baselineMonths)
      return { category, current, baseline, delta: round2(current - baseline) }
    })
    .filter((m) => m.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
  return { movers, cutoffDay }
}

/** Money in for a month: rows the Income chip lists. */
export function incomeFor(l: Ledger, month: string) {
  return round2(l.txs.filter((t) => monthOf(t.date) === month && isMoneyIn(t)).reduce((s, t) => s - t.amount, 0))
}

export interface TrendRow { monthKey: string; spent: number; income: number; net: number }

/** Spent, income and net (income − spent) per month over the window. */
export function monthlyTrend(l: Ledger, endKey: string, n = 6): TrendRow[] {
  return recentMonthKeys(endKey, n).map((mk) => {
    const spent = sum(spendingFor(l, mk))
    const income = incomeFor(l, mk)
    return { monthKey: mk, spent, income, net: round2(income - spent) }
  })
}

/** Average spend across months that had any, so empty months don't drag it down. */
export function averageMonthlySpend(trend: { spent: number }[]) {
  const active = trend.filter((t) => t.spent > 0)
  return active.length ? round2(active.reduce((s, t) => s + t.spent, 0) / active.length) : 0
}

/** One category's spend per month over the window, and its average over months with spending. */
export function categoryTrend(l: Ledger, category: string | null, endKey: string, n = 6) {
  const rows = recentMonthKeys(endKey, n).map((mk) => ({ monthKey: mk, spent: categorySpendForMonth(l, mk).get(category) ?? 0 }))
  const active = rows.filter((r) => r.spent > 0)
  return { rows, avg: active.length ? round2(active.reduce((s, r) => s + r.spent, 0) / active.length) : 0 }
}

export interface DayPoint { day: number; cum: number }

/**
 * Cumulative spending per day, 1..D, carried forward on days with none. D is
 * today's day in the current month, the whole month for a closed one, and a
 * future month is empty.
 */
export function cumulativeSpendByDay(l: Ledger, month: string): DayPoint[] {
  const cur = keyOf(l.today)
  if (month > cur) return []
  const [y, m] = month.split('-').map(Number)
  const last = month === cur ? l.today.getDate() : new Date(y, m, 0).getDate()
  const byDay = new Array<number>(last + 1).fill(0)
  for (const t of spendingFor(l, month)) {
    const d = Number(t.date.slice(8, 10))
    if (d >= 1 && d <= last) byDay[d] += t.amount
  }
  const out: DayPoint[] = []
  let cum = 0
  for (let d = 1; d <= last; d++) { cum += byDay[d]; out.push({ day: d, cum: round2(cum) }) }
  return out
}

/**
 * The "usual" pace: per day, the average cumulative spending of the prior k
 * months that had any spending. Shorter months carry their last value forward.
 * Empty when there is no history.
 */
export function avgCumulativeByDay(l: Ledger, month: string, k = 3): DayPoint[] {
  const curves = recentMonthKeys(month, k + 1).slice(0, k)
    .map((mk) => cumulativeSpendByDay(l, mk))
    .filter((c) => c.length && c[c.length - 1].cum > 0)
  if (!curves.length) return []
  const maxLen = Math.max(...curves.map((c) => c.length))
  const out: DayPoint[] = []
  for (let d = 1; d <= maxLen; d++) {
    out.push({ day: d, cum: round2(curves.reduce((s, c) => s + c[Math.min(d, c.length) - 1].cum, 0) / curves.length) })
  }
  return out
}

/** The pace card's headline: spent so far against the usual by the same day; null without history. */
export function paceVsUsual(cum: DayPoint[], ref: DayPoint[]) {
  if (!cum.length || !ref.length) return null
  const spent = cum[cum.length - 1].cum
  const usual = ref[Math.min(cum.length, ref.length) - 1].cum
  return { spent, usual, diff: round2(spent - usual) }
}
