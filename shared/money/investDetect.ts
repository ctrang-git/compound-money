// Invest goals: buys detected from the daily holdings snapshots, never stored.
//
// A buy shows as two signals: a position's share count goes up, and the account's cash
// goes down. Plaid may show the shares on the trade date and take the cash at settlement,
// so the two are paired when they fall within WINDOW business days of each other, and the
// smaller amount counts. A split (shares, no cash), a deposit or withdrawal (cash, no
// shares) and a reinvested dividend (shares, no cash) find no partner and don't count.
// Sells are ignored. A deposit and a buy on the same day net out and can be missed.

import { round2, type Goal } from './goals.ts'

export const WINDOW = 3

export interface HoldingRow {
  account_id: string
  security_id: string
  as_of: string
  quantity: number
  price: number | null
  value: number | null
  is_cash: boolean
  ticker?: string | null
  name?: string | null
}

export interface Buy { date: string; amount: number; tickers: string[] }

/** Business days from a to b (a ≤ b), counting b and not a. */
export function businessDaysBetween(a: string, b: string) {
  let n = 0
  const d = new Date(a + 'T12:00:00')
  const end = new Date(b + 'T12:00:00')
  while (d < end) {
    d.setDate(d.getDate() + 1)
    const w = d.getDay()
    if (w !== 0 && w !== 6) n++
  }
  return n
}
interface Event { date: string; left: number; tickers: string[] }

/**
 * Buys in one account's snapshots after `since` (the goal's start day). The baseline is the
 * last snapshot on or before `since`; each later snapshot is compared with the one before it.
 */
export function detectBuys(rows: HoldingRow[], since: string): Buy[] {
  const byDate = new Map<string, HoldingRow[]>()
  for (const r of rows) byDate.set(r.as_of, [...(byDate.get(r.as_of) ?? []), r])
  const dates = [...byDate.keys()].sort()
  const start = dates.filter((d) => d <= since).pop()
  const from = start ? dates.indexOf(start) : 0

  const adds: Event[] = []
  const drops: Event[] = []
  const buys = new Map<string, Buy>()
  const record = (date: string, amount: number, tickers: string[]) => {
    const b = buys.get(date) ?? { date, amount: 0, tickers: [] }
    b.amount = round2(b.amount + amount)
    for (const t of tickers) if (!b.tickers.includes(t)) b.tickers.push(t)
    buys.set(date, b)
  }
  // Pairs an event with the oldest partners still inside the window; returns what's left of it.
  const pair = (e: Event, partners: Event[], buyDate: (p: Event) => string, tickers: (p: Event) => string[]) => {
    for (const p of partners) {
      if (e.left <= 0) break
      if (p.left <= 0 || businessDaysBetween(p.date, e.date) > WINDOW) continue
      const m = round2(Math.min(e.left, p.left))
      e.left = round2(e.left - m); p.left = round2(p.left - m)
      record(buyDate(p), m, tickers(p))
    }
  }

  for (let i = from + 1; i < dates.length; i++) {
    const before = byDate.get(dates[i - 1])!
    const now = byDate.get(dates[i])!
    const date = dates[i]
    const qty = new Map(before.filter((r) => !r.is_cash).map((r) => [r.security_id, Number(r.quantity)]))
    let added = 0
    const tickers: string[] = []
    for (const r of now) {
      if (r.is_cash) continue
      const more = Number(r.quantity) - (qty.get(r.security_id) ?? 0)
      if (more > 1e-9 && r.price != null) {
        added += more * Number(r.price)
        tickers.push(r.ticker ?? r.name ?? r.security_id)
      }
    }
    const cash = (rs: HoldingRow[]) => rs.filter((r) => r.is_cash).reduce((s, r) => s + Number(r.value ?? 0), 0)
    const drop = round2(cash(before) - cash(now))
    // Cash first: a drop pairs with shares that appeared up to WINDOW days before it (settlement lag).
    if (drop > 0) {
      const e: Event = { date, left: drop, tickers: [] }
      pair(e, adds, (p) => p.date, (p) => p.tickers)
      if (e.left > 0) drops.push(e)
    }
    if (added > 0) {
      const e: Event = { date, left: round2(added), tickers }
      pair(e, drops, () => date, () => tickers)
      if (e.left > 0) adds.push(e)
    }
  }
  return [...buys.values()].filter((b) => b.amount > 0).sort((a, b) => a.date.localeCompare(b.date))
}

export interface InvestProgress { invested: number; remaining: number; buys: Buy[] }

/**
 * Applies an account's detected buys to its active Invest goals, oldest goal first. A buy counts
 * only for goals started before it; whatever is left over after every goal is at $0 is past plan.
 */
export function investProgress(goals: Goal[], rows: HoldingRow[]) {
  const mine = goals.filter((g) => g.type === 'invest' && !g.archivedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const out = new Map<string, InvestProgress>()
  for (const g of mine) out.set(g.id, { invested: 0, remaining: round2(g.target), buys: [] })
  let pastPlan = 0
  if (!mine.length) return { byGoal: out, pastPlan }
  const since = mine[0].createdAt.slice(0, 10)
  for (const buy of detectBuys(rows, since)) {
    let left = buy.amount
    for (const g of mine) {
      if (left <= 0) break
      const p = out.get(g.id)!
      if (g.createdAt.slice(0, 10) >= buy.date || p.remaining <= 0) continue
      const m = round2(Math.min(left, p.remaining))
      p.invested = round2(p.invested + m); p.remaining = round2(p.remaining - m)
      p.buys.push({ ...buy, amount: m })
      left = round2(left - m)
    }
    pastPlan = round2(pastPlan + left)
  }
  return { byGoal: out, pastPlan }
}
