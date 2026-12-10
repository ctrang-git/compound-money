// Money → Investments (spec: projects/life-app/budgeting → S3). Pure selectors
// over the daily holdings snapshots: the snapshot for a month, return, day change
// by price date, allocation and weights, and value series for the charts.

import type { Point } from './accounts.ts'

export interface Holding {
  account_id: string
  security_id: string
  as_of: string
  ticker: string | null
  name: string | null
  security_type: string | null
  quantity: number
  price: number | null
  value: number | null
  cost_basis: number | null
  is_cash: boolean
  price_as_of: string | null
}

export interface InvAccount { id: string; name: string; mask: string | null; kind: string; plaid_subtype: string | null }

const round2 = (n: number) => Math.round(n * 100) / 100
const val = (h: Holding) => h.value ?? 0
export const key = (h: Pick<Holding, 'account_id' | 'security_id'>) => `${h.account_id}|${h.security_id}`

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
}

/** Brokerage before Roth, and a short label for the switch and the card. */
export function accountLabel(a: InvAccount): string {
  if (a.kind !== 'ira') return 'Brokerage'
  return /roth/i.test(`${a.plaid_subtype ?? ''} ${a.name}`) ? 'Roth' : 'IRA'
}
export const sortAccounts = (list: InvAccount[]) => [...list].sort((a, b) => (a.kind === 'ira' ? 1 : 0) - (b.kind === 'ira' ? 1 : 0) || a.name.localeCompare(b.name))

/**
 * The holdings as of a month: each account's last snapshot on or before the
 * month's end (the current month: the latest). `has` is false for a past month
 * with no snapshot inside it, which the screen greys out.
 */
export function snapshotAt(holdings: Holding[], month: string, currentMonth: string): { rows: Holding[]; asOf: string | null; has: boolean } {
  const end = month >= currentMonth ? '9999-12-31' : monthEnd(month)
  const has = month >= currentMonth ? holdings.length > 0 : holdings.some((h) => h.as_of.slice(0, 7) === month)
  const lastDay = new Map<string, string>()
  for (const h of holdings) {
    if (h.as_of > end) continue
    const d = lastDay.get(h.account_id)
    if (!d || h.as_of > d) lastDay.set(h.account_id, h.as_of)
  }
  const rows = has ? holdings.filter((h) => lastDay.get(h.account_id) === h.as_of) : []
  const asOf = rows.reduce<string | null>((m, h) => (!m || h.as_of > m ? h.as_of : m), null)
  return { rows, asOf, has }
}

/** Return on one position: null for cash and for a position without a basis. */
export function positionReturn(h: Holding): { gain: number; pct: number | null } | null {
  if (h.is_cash || h.cost_basis == null || h.value == null) return null
  const gain = round2(h.value - h.cost_basis)
  return { gain, pct: h.cost_basis > 0 ? gain / h.cost_basis : null }
}

/** Basis ÷ shares (Plaid's cost_basis is a total, not per share). */
export const avgCost = (h: Holding) => (h.is_cash || h.cost_basis == null || !h.quantity ? null : h.cost_basis / h.quantity)

export interface Totals { value: number; invested: number; cash: number; basis: number; gain: number; pct: number | null; excluded: number }

/** Value, invested and cash, and the all-time return over positions with a basis (cash and no-basis positions left out). */
export function totals(rows: Holding[]): Totals {
  let value = 0, invested = 0, cash = 0, basis = 0, counted = 0, excluded = 0
  for (const h of rows) {
    value += val(h)
    if (h.is_cash) { cash += val(h); continue }
    invested += val(h)
    if (h.cost_basis == null || h.value == null) { excluded++; continue }
    basis += h.cost_basis
    counted += h.value
  }
  const gain = round2(counted - basis)
  return { value: round2(value), invested: round2(invested), cash: round2(cash), basis: round2(basis), gain, pct: basis > 0 ? gain / basis : null, excluded }
}

/**
 * Day change by price date: per position, (latest price − its price on the
 * previous distinct price date) × current shares. Never a value difference, since
 * a deposit would read as a gain. `history` is every snapshot up to the view's
 * date. Null until some position has two distinct price dates.
 */
export function dayChange(rows: Holding[], history: Holding[]): { change: number; since: string; byKey: Map<string, number> } | null {
  const prior = new Map<string, Holding>() // per position: the row on the latest price date before its current one
  const current = new Map(rows.filter((h) => !h.is_cash && h.price_as_of && h.price != null).map((h) => [key(h), h]))
  for (const h of history) {
    const now = current.get(key(h))
    if (!now || !h.price_as_of || h.price == null || h.price_as_of >= now.price_as_of!) continue
    const p = prior.get(key(h))
    if (!p || h.price_as_of > p.price_as_of! || (h.price_as_of === p.price_as_of && h.as_of > p.as_of)) prior.set(key(h), h)
  }
  if (!prior.size) return null
  const byKey = new Map<string, number>()
  let change = 0
  const sinceCount = new Map<string, number>()
  for (const [k, p] of prior) {
    const now = current.get(k)!
    const c = round2((now.price! - p.price!) * now.quantity)
    byKey.set(k, c)
    change += c
    sinceCount.set(p.price_as_of!, (sinceCount.get(p.price_as_of!) ?? 0) + 1)
  }
  // Positions normally share a price date; if not, label with the one most of them use.
  const since = [...sinceCount.entries()].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0][0]
  return { change: round2(change), since, byKey }
}

/** Day change for a subset of positions (one account), from dayChange's per-position figures. */
export function changeFor(rows: Holding[], byKey: Map<string, number>): number | null {
  const hits = rows.map((h) => byKey.get(key(h))).filter((c): c is number => c != null)
  return hits.length ? round2(hits.reduce((s, c) => s + c, 0)) : null
}

export interface Slice { key: string; label: string; value: number; pct: number }

/** Allocation by holding: each position's share of value (same ticker across accounts merged), cash as one segment; largest first. */
export function allocation(rows: Holding[]): Slice[] {
  const total = rows.reduce((s, h) => s + val(h), 0)
  if (total <= 0) return []
  const by = new Map<string, Slice>()
  for (const h of rows) {
    const k = h.is_cash ? 'cash' : h.ticker ?? h.security_id
    const s = by.get(k) ?? { key: k, label: h.is_cash ? 'Cash' : h.ticker ?? h.name ?? 'Unknown', value: 0, pct: 0 }
    s.value += val(h)
    by.set(k, s)
  }
  return [...by.values()].map((s) => ({ ...s, value: round2(s.value), pct: s.value / total })).sort((a, b) => b.value - a.value)
}

/** A position's share of a set of rows' value (its account, or everything). */
export function weight(h: Holding, rows: Holding[]): number {
  const total = rows.reduce((s, r) => s + val(r), 0)
  return total > 0 ? val(h) / total : 0
}

/** Daily sum of holdings value, for the Value chart; optionally one account's, or one position's. */
export function valueSeries(holdings: Holding[], filter?: (h: Holding) => boolean): Point[] {
  const by = new Map<string, number>()
  for (const h of holdings) {
    if (filter && !filter(h)) continue
    by.set(h.as_of, (by.get(h.as_of) ?? 0) + val(h))
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, net]) => ({ date, net: round2(net) }))
}

/** Non-cash positions largest first, then the account's cash as one figure. */
export function cardRows(rows: Holding[]): { positions: Holding[]; cash: number | null } {
  const positions = rows.filter((h) => !h.is_cash).sort((a, b) => val(b) - val(a))
  const cashRows = rows.filter((h) => h.is_cash)
  return { positions, cash: cashRows.length ? round2(cashRows.reduce((s, h) => s + val(h), 0)) : null }
}

/** "1 position" / "2 positions". */
export const positions = (n: number) => `${n} position${n === 1 ? '' : 's'}`
