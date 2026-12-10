// Trips (S3.5): a trip is its own tag, outside every monthly limit. Its rows keep
// their category, so a trip has its own breakdown and its own budgets.
// Trip spent = tagged purchases − tagged money back from friends.

import { round2 } from './goals.ts'
import { countsAsSpendingBase, monthOf, type SpendTx } from './spending.ts'

export interface TripBudget { category_id: string; amount: number }

export interface Trip {
  id: string
  name: string
  icon: string
  start_date: string
  end_date: string
  /** The optional total. */
  budget: number | null
  fund_id: string | null
  closed_at: string | null
  created_at?: string
  budgets: TripBudget[]
}

/** A row counts toward its trip when it would otherwise be spending: a spending account, not a transfer, not income. Friend paybacks net. */
export const countsOnTrip = (t: SpendTx, spendingAccounts: Set<string>) => !!t.trip_id && countsAsSpendingBase(t, spendingAccounts)

/** What a trip spent, in all and per category (null = uncategorized), across every month it touches. */
export function tripSpent(txs: SpendTx[], tripId: string, spendingAccounts: Set<string>) {
  const byCat = new Map<string | null, number>()
  let total = 0
  for (const t of txs) {
    if (t.trip_id !== tripId || !countsOnTrip(t, spendingAccounts)) continue
    byCat.set(t.category_id, round2((byCat.get(t.category_id) ?? 0) + t.amount))
    total += t.amount
  }
  return { total: round2(total), byCat }
}

/** Trip rows in a month (same pending rule as the month's spending): the Categories line and Summary's "incl. $x trips". */
export function tripsInMonth(txs: SpendTx[], month: string, spendingAccounts: Set<string>, currentMonth: string) {
  return round2(txs.reduce((s, t) => (
    monthOf(t.date) === month && countsOnTrip(t, spendingAccounts) && !(t.pending && month < currentMonth) ? s + t.amount : s
  ), 0))
}

/** The budget in force: the total when set, otherwise the sum of category budgets, otherwise none. */
export function tripTotalBudget(trip: Pick<Trip, 'budget' | 'budgets'>): number | null {
  if (trip.budget != null) return round2(trip.budget)
  return trip.budgets.length ? round2(trip.budgets.reduce((s, b) => s + b.amount, 0)) : null
}

export interface BudgetLine { category_id: string | null; budget: number | null; spent: number; over: boolean }

export interface TripLines {
  total: { budget: number | null; spent: number; over: boolean }
  /** Categories with a budget, in the order they were given. */
  budgeted: BudgetLine[]
  /** The total less the category budgets, when both are set; spent is everything outside the budgeted categories. */
  everythingElse: BudgetLine | null
  /** Spend in categories without a budget, biggest first (no bar). Inside "Everything else" when there is one. */
  unbudgeted: BudgetLine[]
}

/** Red only when strictly over. */
const over = (spent: number, budget: number | null) => budget != null && spent > budget

/**
 * A trip's budget lines. Example: $500 total with Lodging $300 and Food $150 leaves
 * Everything else $50. With category budgets only, the total is their sum.
 */
export function tripLines(trip: Pick<Trip, 'budget' | 'budgets'>, byCat: Map<string | null, number>): TripLines {
  const spent = round2([...byCat.values()].reduce((s, v) => s + v, 0))
  const totalBudget = tripTotalBudget(trip)
  const budgetedIds = new Set(trip.budgets.map((b) => b.category_id))
  const budgeted = trip.budgets.map((b) => {
    const s = byCat.get(b.category_id) ?? 0
    return { category_id: b.category_id, budget: round2(b.amount), spent: s, over: over(s, b.amount) }
  })
  const unbudgeted = [...byCat.entries()]
    .filter(([id, v]) => !(id != null && budgetedIds.has(id)) && v !== 0)
    .map(([id, v]) => ({ category_id: id, budget: null, spent: v, over: false }))
    .sort((a, b) => b.spent - a.spent)
  let everythingElse: BudgetLine | null = null
  if (trip.budget != null && trip.budgets.length) {
    const rest = round2(Math.max(0, trip.budget - trip.budgets.reduce((s, b) => s + b.amount, 0)))
    const s = round2(unbudgeted.reduce((sum, l) => sum + l.spent, 0))
    everythingElse = { category_id: null, budget: rest, spent: s, over: over(s, rest) }
  }
  return { total: { budget: totalBudget, spent, over: over(spent, totalBudget) }, budgeted, everythingElse, unbudgeted }
}

const PICKER_DAYS = 60

/** Trips the transaction sheet offers: open ones, and ones closed in the last 60 days (late repayments). Newest first. */
export function pickerTrips<T extends Pick<Trip, 'closed_at' | 'start_date'>>(trips: T[], now = new Date()): T[] {
  const cutoff = now.getTime() - PICKER_DAYS * 86400_000
  return trips
    .filter((t) => !t.closed_at || Date.parse(t.closed_at) >= cutoff)
    .sort((a, b) => b.start_date.localeCompare(a.start_date))
}

/** Open trips first (soonest start last → newest first), then closed. */
export function sortTrips<T extends Pick<Trip, 'closed_at' | 'start_date'>>(trips: T[]): { open: T[]; closed: T[] } {
  const by = (a: T, b: T) => b.start_date.localeCompare(a.start_date)
  return { open: trips.filter((t) => !t.closed_at).sort(by), closed: trips.filter((t) => t.closed_at).sort(by) }
}

/** "Nov 7 – 9", "Nov 30 – Dec 2", "Dec 30, 2026 – Jan 2, 2027". */
export function tripDates(start: string, end: string) {
  const d = (s: string) => new Date(s + 'T12:00:00')
  const a = d(start), b = d(end)
  const md = (x: Date) => x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  if (start === end) return md(a)
  if (a.getFullYear() !== b.getFullYear()) {
    const full = (x: Date) => x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    return `${full(a)} – ${full(b)}`
  }
  if (a.getMonth() === b.getMonth()) return `${md(a)} – ${b.getDate()}`
  return `${md(a)} – ${md(b)}`
}

// --- S3.6: Add transactions on a trip ---

/** Newest first, as the Transactions tab lists rows: by date, then id. */
const newestFirst = (a: { date: string; id: string }, b: { date: string; id: string }) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)

/** Can go on a trip from the checklist: spending (money back from friends in; transfers, income, other accounts out), and not on another trip. */
export const canTagTo = (t: SpendTx, tripId: string, spendingAccounts: Set<string>) =>
  (!t.trip_id || t.trip_id === tripId) && countsAsSpendingBase(t, spendingAccounts)

/**
 * What the Add transactions checklist lists, newest first.
 * - selected: every ticked row plus every row already on the trip (an unticked one
 *   stays here so it can be ticked back), whatever its date, so the count always matches what shows.
 * - days: the other rows, grouped by day: the trip's own dates (`range`), or everything loaded (null).
 */
export function tripChecklist<T extends SpendTx>(txs: T[], trip: Pick<Trip, 'id'>, spendingAccounts: Set<string>, ticked: Set<string>, range: { from: string; to: string } | null) {
  const seen = new Set<string>()
  const selected: T[] = []
  const byDay = new Map<string, T[]>()
  for (const t of [...txs].sort(newestFirst)) {
    if (seen.has(t.id)) continue
    seen.add(t.id)
    if (t.trip_id === trip.id || ticked.has(t.id)) { selected.push(t); continue }
    if (!canTagTo(t, trip.id, spendingAccounts)) continue
    if (range && (t.date < range.from || t.date > range.to)) continue
    byDay.set(t.date, [...(byDay.get(t.date) ?? []), t])
  }
  return { selected, days: [...byDay.entries()].map(([date, rows]) => ({ date, rows })) }
}

/** Where the next page of the full list starts: strictly older than the last row loaded (date, then id), so a new sync can't shift pages. */
export const pageCursor = (rows: { date: string; id: string }[]) => {
  const last = [...rows].sort(newestFirst).at(-1)
  return last ? { date: last.date, id: last.id } : null
}

/** The 📍 hint: Plaid's city is in the trip's name ("Nashville" for a trip named Nashville). A hint only. */
export function cityMatches(t: { city?: string | null }, trip: Pick<Trip, 'name'>) {
  const city = t.city?.trim().toLowerCase()
  return !!city && trip.name.toLowerCase().includes(city)
}

/** The pinned button's running net: ticked rows as the trip will count them (purchases less money back). */
export function tickedNet(rows: SpendTx[], ticked: Set<string>, spendingAccounts: Set<string>) {
  return round2(rows.reduce((s, t) => (ticked.has(t.id) && countsAsSpendingBase(t, spendingAccounts) ? s + t.amount : s), 0))
}

/** What Save writes: rows newly ticked go on the trip, rows that were on it and are now unticked come off. */
export function tripSaveDiff(onTrip: { id: string }[], ticked: Set<string>) {
  const was = new Set(onTrip.map((t) => t.id))
  return { add: [...ticked].filter((id) => !was.has(id)), remove: [...was].filter((id) => !ticked.has(id)) }
}
