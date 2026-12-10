// The Spending tab's math: what counts, what each category spent in a month,
// and the limit that applied that month.

import { isIncome } from '../money.ts'
import { round2 } from './goals.ts'

export interface SpendTx {
  id: string
  account_id: string
  date: string
  amount: number // positive is money out
  pending: boolean
  is_transfer: boolean
  from_fund: boolean
  /** A trip's rows leave every monthly limit (S3.5). */
  trip_id?: string | null
  category_id: string | null
  plaid_category_primary: string | null
  merchant?: string | null
  name?: string | null
}

export interface Limit { category_id: string; effective_month: string; amount: number | null }

/** Money that left (or came back) as spending: on a spending account, not a transfer, not income. Friend paybacks net. */
export const countsAsSpendingBase = (t: SpendTx, spendingAccounts: Set<string>) =>
  spendingAccounts.has(t.account_id) && !t.is_transfer && !isIncome(t)

/**
 * Monthly spending: counted once, on the account it was spent from. Transfers, income,
 * fund purchases and trip rows aren't (a fund or a trip is planned money, outside the limits).
 */
export function countsAsSpending(t: SpendTx, spendingAccounts: Set<string>) {
  return countsAsSpendingBase(t, spendingAccounts) && !t.from_fund && !t.trip_id
}

export const monthOf = (date: string) => date.slice(0, 7)

/** Counts toward the month's spending: in the month, spending, and posted unless it's the current month. */
export const countsInMonth = (t: SpendTx, month: string, spendingAccounts: Set<string>, currentMonth: string) =>
  monthOf(t.date) === month && countsAsSpending(t, spendingAccounts) && !(t.pending && month < currentMonth)

/**
 * Spent per category in a month (key null = no category yet). Refunds net against
 * their category. Pending rows count only in the current month; a closed month is posted rows only.
 */
export function monthTotals(txs: SpendTx[], month: string, spendingAccounts: Set<string>, currentMonth: string) {
  const byCat = new Map<string | null, number>()
  let total = 0
  for (const t of txs) {
    if (!countsInMonth(t, month, spendingAccounts, currentMonth)) continue
    byCat.set(t.category_id, round2((byCat.get(t.category_id) ?? 0) + t.amount))
    total += t.amount
  }
  return { byCat, total: round2(total) }
}

/** The limit in force for a month: the latest row on or before it. Null means no limit. */
export function limitFor(limits: Limit[], categoryId: string, month: string): number | null {
  const first = `${month}-01`
  let best: Limit | null = null
  for (const l of limits) {
    if (l.category_id !== categoryId || l.effective_month > first) continue
    if (!best || l.effective_month > best.effective_month) best = l
  }
  return best?.amount ?? null
}

export interface IncomeBudget { effective_month: string; amount: number | null }

/** The income budget in force for a month, like a limit: the latest row on or before it. Null (or 0) means none. */
export function incomeBudgetFor(rows: IncomeBudget[], month: string): number | null {
  const first = `${month}-01`
  let best: IncomeBudget | null = null
  for (const r of rows) if (r.effective_month <= first && (!best || r.effective_month > best.effective_month)) best = r
  return best?.amount ? best.amount : null
}

/** Red only when strictly over (Next Dollar's rule); spending exactly the limit is on target. */
export const isOver = (spent: number, limit: number | null) => limit != null && spent > limit

export function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + by, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export const monthLabel = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

export interface CategoryCard { id: string; spent: number; limit: number | null }

/** Share of the limit used; a $0 limit with any spending is over. */
const usedShare = (c: CategoryCard) => (c.limit! > 0 ? c.spent / c.limit! : c.spent > 0 ? Infinity : 0)

/**
 * Next Dollar's sortDashboardCategories: over the limit → highest share of its
 * limit → no limit, by spend → limited with nothing spent. A category with no
 * limit and no spending is dropped. Uncategorized isn't a category; it's shown last.
 */
export function sortCategoryCards<T extends CategoryCard>(cards: T[]): T[] {
  const rank = (c: T) => {
    if (c.limit != null) return isOver(c.spent, c.limit) ? 0 : c.spent > 0 ? 1 : 3
    return 2
  }
  return cards
    .filter((c) => c.limit != null || c.spent !== 0)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const ra = rank(a.c), rb = rank(b.c)
      if (ra !== rb) return ra - rb
      if (ra <= 1) return usedShare(b.c) - usedShare(a.c) || a.i - b.i
      return b.c.spent - a.c.spent || a.i - b.i
    })
    .map(({ c }) => c)
}

/** Income, as the Income chip lists it: money in that isn't a transfer between the owner's accounts. Marking a stray as a transfer removes it. */
export const isMoneyIn = (t: SpendTx) => !t.is_transfer && isIncome(t)

/** The Transactions filter: everything, one category, rows with no category yet, income, one trip (?trip=) or one account (?account=). */
export type TxFilter = 'all' | 'income' | 'none' | { category: string } | { trip: string } | { account: string }

export const UNCATEGORIZED = 'none'
export const INCOME = 'income'

/** Reads ?category= : a category id, "none" for uncategorized, "income", or nothing for All. ?trip= wins when it names a trip. */
export function parseFilter(param: string | null, categoryIds: Set<string>, trip?: string | null, tripIds?: Set<string>, account?: string | null, accountIds?: Set<string>): TxFilter {
  if (trip && tripIds?.has(trip)) return { trip }
  if (account && accountIds?.has(account)) return { account }
  if (param === INCOME) return 'income'
  if (param === UNCATEGORIZED) return 'none'
  if (param && categoryIds.has(param)) return { category: param }
  return 'all'
}

/**
 * The rows a filter shows and what they add up to. A category (or uncategorized)
 * lists exactly the rows its card totals, so the two always agree. All lists
 * every row with the month's spending as its total; Income totals money in.
 */
export function filterTransactions<T extends SpendTx>(txs: T[], filter: TxFilter, month: string, spendingAccounts: Set<string>, currentMonth: string) {
  const inMonth = txs.filter((t) => monthOf(t.date) === month)
  if (filter === 'all') return { rows: inMonth, total: monthTotals(inMonth, month, spendingAccounts, currentMonth).total }
  if (filter === 'income') {
    const rows = inMonth.filter((t) => isMoneyIn(t))
    return { rows, total: round2(rows.reduce((s, t) => s - t.amount, 0)) }
  }
  if (typeof filter === 'object' && 'trip' in filter) {
    // A trip isn't a month: every row on it, totalled as its spent (purchases less money back).
    const rows = txs.filter((t) => t.trip_id === filter.trip)
    return { rows, total: round2(rows.reduce((s, t) => (countsAsSpendingBase(t, spendingAccounts) ? s + t.amount : s), 0)) }
  }
  if (typeof filter === 'object' && 'account' in filter) {
    // One account's month, every row on it; the total is its net flow (out positive, in negative).
    const rows = inMonth.filter((t) => t.account_id === filter.account)
    return { rows, total: round2(rows.reduce((s, t) => s + t.amount, 0)) }
  }
  const id = filter === 'none' ? null : (filter as { category: string }).category
  const rows = inMonth.filter((t) => t.category_id === id && countsInMonth(t, month, spendingAccounts, currentMonth))
  return { rows, total: round2(rows.reduce((s, t) => s + t.amount, 0)) }
}
