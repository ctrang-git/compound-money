// How a transaction reads as a row, on the phone's list and in the desktop's table:
// its icon, where it happened, what kind of row it is, and the desktop table's
// search, sort, totals and URL filter. Pure: no React, no database.

import { isIncome } from '../../../shared/money.ts'
import { round2 } from './goals'
import { countsAsSpendingBase, INCOME, monthOf, UNCATEGORIZED, type TxFilter } from './spending'
import type { Category, Txn } from './data'

/** Fixed icons for rows that have no category of their own. */
export const FIXED_ICON = { uncategorized: '❔', transfer: '🔁', p2p: '👤', moneyIn: '💵' } as const

/** "Nashville, TN" when Plaid knows where it happened. */
export const placeOf = (t: Pick<Txn, 'city' | 'region'>) => [t.city, t.region].filter(Boolean).join(', ')

/** A row's tile: its category's emoji, or a fixed icon when it has none. */
export function iconOf(t: Txn, cat: Category | undefined): { icon: string; color?: string } {
  if (t.is_transfer) return { icon: FIXED_ICON.transfer }
  if (cat) return { icon: cat.icon, color: cat.color }
  if (t.p2p) return { icon: FIXED_ICON.p2p }
  return { icon: t.amount < 0 ? FIXED_ICON.moneyIn : FIXED_ICON.uncategorized }
}

/** The toast after filing a row, when the merchant rule moved others with it. */
export const filedMessage = (moved: unknown, merchant: string, category: string) =>
  (Number(moved) > 1 ? `Filed ${moved} from ${merchant} as ${category}` : null)

// ---- The desktop table ------------------------------------------------------

/** What a row is, in the order the phone's subtitle decides it. */
export type RowKind = 'transfer' | 'income' | 'uncounted' | 'spend'
export const rowKind = (t: Txn, spendingAccounts: Set<string>): RowKind =>
  (t.is_transfer ? 'transfer' : isIncome(t) ? 'income' : !spendingAccounts.has(t.account_id) ? 'uncounted' : 'spend')

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** The bank's own line for the row, when it says something the merchant name doesn't. */
export function rawNameOf(t: Pick<Txn, 'merchant' | 'name'>): string | null {
  if (!t.merchant || !t.name) return null
  return plain(t.merchant) === plain(t.name) ? null : t.name
}

/** Everything a search can match on a row: merchant, bank line, category, account, trip, place and the amount as typed or as shown. */
export function searchText(t: Txn, names: { category?: string; account?: string; trip?: string }) {
  const abs = Math.abs(t.amount)
  return [
    t.merchant, t.name, names.category ?? (t.is_transfer ? 'transfer' : isIncome(t) ? 'income' : 'uncategorized'), names.account, names.trip, placeOf(t),
    abs.toFixed(2), abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    t.pending && 'pending', t.needs_review && 'review', t.from_fund && 'fund',
  ].filter(Boolean).join(' ').toLowerCase()
}

/** Every word of the query appears somewhere in the row's text. A leading $ is ignored, so "$23.75" finds the amount. */
export function matchesQuery(text: string, query: string) {
  const words = query.toLowerCase().replace(/\$/g, '').split(/\s+/).filter(Boolean)
  return words.every((w) => text.includes(w))
}

export type SortKey = 'date' | 'amount'
export interface Sort { key: SortKey; dir: 'asc' | 'desc' }
export const DEFAULT_SORT: Sort = { key: 'date', dir: 'desc' }

/** Clicking a column: the other way round if it is already the sort, else that column, newest or largest first. */
export const nextSort = (cur: Sort, key: SortKey): Sort => (cur.key === key ? { key, dir: cur.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' })

/** Sorted by date or by amount (money out is positive, so "largest first" leads with the biggest purchase). Ties keep the order they came in. */
export function sortRows<T extends { date: string; amount: number }>(rows: T[], sort: Sort): T[] {
  const sign = sort.dir === 'asc' ? 1 : -1
  return rows.map((r, i) => ({ r, i }))
    .sort((a, b) => (sort.key === 'date' ? a.r.date.localeCompare(b.r.date) : a.r.amount - b.r.amount) * sign || a.i - b.i)
    .map((x) => x.r)
}

/** The table's filter: the phone's, plus the Needs review queue. */
export type DeskFilter = TxFilter | 'review'

/** The filter as URL params. The phone reads the same ones (it ignores `review`), so a link works on both. */
export function filterParams(f: DeskFilter): Record<string, string> {
  if (f === 'all') return {}
  if (f === 'review') return { view: 'transactions', review: '1' }
  if (f === 'income') return { view: 'transactions', category: INCOME }
  if (f === 'none') return { view: 'transactions', category: UNCATEGORIZED }
  if ('trip' in f) return { view: 'transactions', trip: f.trip }
  if ('account' in f) return { view: 'transactions', account: f.account }
  return { view: 'transactions', category: f.category }
}

export interface ShownTotal { total: number; kind: 'spent' | 'in' | 'net' }

/**
 * What the rows on screen add up to, so a search narrows the total with the list.
 * Income is money in; an account is its net flow; a category, uncategorized or a
 * trip is what `filterTransactions` totals for the same rows. All and Needs review
 * are the money that left as spending among the rows shown, trips and fund
 * purchases included: with no search, All is the hero's number.
 */
export function shownTotal(rows: Txn[], filter: DeskFilter, spendingAccounts: Set<string>, currentMonth: string): ShownTotal {
  const sum = (pick: (t: Txn) => number) => round2(rows.reduce((s, t) => s + pick(t), 0))
  if (filter === 'income') return { kind: 'in', total: sum((t) => -t.amount) }
  if (typeof filter === 'object' && 'account' in filter) return { kind: 'net', total: sum((t) => t.amount) }
  if (typeof filter === 'object' && 'trip' in filter) return { kind: 'spent', total: sum((t) => (countsAsSpendingBase(t, spendingAccounts) ? t.amount : 0)) }
  if (filter === 'none' || (typeof filter === 'object' && 'category' in filter)) return { kind: 'spent', total: sum((t) => t.amount) }
  return { kind: 'spent', total: sum((t) => (countsAsSpendingBase(t, spendingAccounts) && !(t.pending && monthOf(t.date) < currentMonth) ? t.amount : 0)) }
}

/** The row to select when `id` leaves the list: the one after it, else the one before, else none. */
export function neighbourOf(ids: string[], id: string): string | null {
  const i = ids.indexOf(id)
  if (i < 0) return ids[0] ?? null
  return ids[i + 1] ?? ids[i - 1] ?? null
}

/** Moving the selection by a step, clamped to the list; from nothing selected it lands on the first row (or the last, going up). */
export function stepFrom(ids: string[], id: string | null, by: 1 | -1): string | null {
  if (!ids.length) return null
  const i = id ? ids.indexOf(id) : -1
  if (i < 0) return by > 0 ? ids[0] : ids[ids.length - 1]
  return ids[Math.max(0, Math.min(ids.length - 1, i + by))]
}
