// Money's reads and writes, run on the server. The app calls these by name
// through /api/money (src/lib/money/data.ts proxies them), so each export here is
// an operation the signed-in owner may run. Ported from Compound's data.ts: the
// queries are unchanged; the owner is the deployment's one fixed user.
//
// Every export's first argument is the database; the proxy fills it in.

import type { Db } from './qb.js'
import { OWNER } from './owner.js'
import { round2 } from '../shared/money/goals.ts'
import type { Goal } from '../shared/money/goals.ts'
import * as L from '../shared/money/load.ts'
import { check, toTxn, TX_COLS, type Category, type Txn } from '../shared/money/load.ts'

export type { Card, Category, SpendAccount, Txn } from '../shared/money/load.ts'

const DEFAULT_ICON = '📌'

// --- Reads ---

export const loadCategories = (db: Db) => L.loadCategories(db, OWNER)
export const loadSpending = (db: Db, month: string) => L.loadSpending(db, OWNER, month)
export const loadRange = (db: Db, fromMonth: string, toMonth: string) => L.loadRange(db, OWNER, fromMonth, toMonth)
export const loadGoals = (db: Db) => L.loadGoals(db, OWNER)
export const loadHoldingsSince = (db: Db, accountIds: string[], since: string) => L.loadHoldingsSince(db, OWNER, accountIds, since)
export const loadCash = (db: Db) => L.loadCash(db, OWNER)
export const loadCards = (db: Db) => L.loadCards(db, OWNER)
export const loadNetWorthAccounts = (db: Db) => L.loadNetWorthAccounts(db, OWNER)
export const loadSnapshots = (db: Db, throughMonth: string) => L.loadSnapshots(db, OWNER, throughMonth)
export const loadInvestments = (db: Db, throughMonth: string) => L.loadInvestments(db, OWNER, throughMonth)
export const loadTrips = (db: Db) => L.loadTrips(db, OWNER)
export const loadTripTxns = (db: Db, tripId: string) => L.loadTripTxns(db, OWNER, tripId)
export const loadTxnsBetween = (db: Db, from: string, to: string) => L.loadTxnsBetween(db, OWNER, from, to)
export const loadSpendingAccountIds = (db: Db) => L.loadSpendingAccountIds(db, OWNER)
export const loadAllTripTxns = (db: Db) => L.loadAllTripTxns(db, OWNER)

/** Each bank login's health, logo and colour. Never the token or cursor. */
export async function loadLogins(db: Db) {
  return check(await db.from('fin_items')
    .select('id, institution_name, status, error_code, history_complete, last_synced_at, logo, primary_color, created_at')
    .order('created_at')) as {
    id: string; institution_name: string; status: 'ok' | 'login_required' | 'error'; error_code: string | null
    history_complete: boolean; last_synced_at: string | null; logo: string | null; primary_color: string | null
  }[]
}

export interface Liability {
  account_id: string; kind: string; purchase_apr: number | null; interest_rate: number | null; minimum_payment: number | null
  next_payment_due_date: string | null; last_statement_balance: number | null; is_overdue: boolean | null
}

/** APRs, minimum payments and due dates for cards and loans (Plaid Liabilities). */
export async function loadLiabilities(db: Db): Promise<Liability[]> {
  return check(await db.from('fin_liabilities')
    .select('account_id, kind, purchase_apr, interest_rate, minimum_payment, next_payment_due_date, last_statement_balance, is_overdue')) as Liability[]
}

// --- Transactions ---

/** Files a transaction and teaches the merchant rule; returns how many rows moved. */
export async function recategorize(db: Db, txId: string, categoryId: string | null) {
  return check(await db.rpc('fin_recategorize', { p_transaction: txId, p_category: categoryId })) as number
}

/** Marking by hand sticks: the categorizer never overrides a transfer the owner set. */
export async function setTransfer(db: Db, txId: string, isTransfer: boolean) {
  check(await db.from('fin_transactions').update({
    is_transfer: isTransfer, transfer_source: 'user', transfer_pair_id: null, needs_review: false,
    ...(isTransfer ? { category_id: null, category_source: null } : {}), categorized_at: new Date().toISOString(),
  }).eq('id', txId))
}

export async function tagTransaction(db: Db, txId: string, goalId: string | null, fromFund: boolean) {
  check(await db.rpc('fin_tag_transaction', { p_transaction: txId, p_goal: goalId, p_from_fund: fromFund }))
}

export async function setIncludeInSpending(db: Db, accountId: string, on: boolean) {
  check(await db.from('fin_accounts').update({ include_in_spending: on }).eq('id', accountId))
}

/** The cash account a card is paid from; a pick here is never overwritten by the sync's guess. */
export async function setCardPaidFrom(db: Db, cardId: string, accountId: string) {
  check(await db.from('fin_accounts').update({ paid_from: accountId }).eq('id', cardId))
}

// --- Categories and limits ---

export async function addCategory(db: Db, name: string, color: string, sortOrder: number) {
  return check(await db.from('fin_categories').insert({ user_id: OWNER, name: name.trim(), color, icon: DEFAULT_ICON, sort_order: sortOrder }).select('id').single()) as { id: string }
}

export async function updateCategory(db: Db, id: string, patch: Partial<Pick<Category, 'name' | 'color' | 'icon' | 'hidden' | 'sort_order'>>) {
  const allowed = ['name', 'color', 'icon', 'hidden', 'sort_order'] as const
  const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => (allowed as readonly string[]).includes(k)))
  check(await db.from('fin_categories').update(clean).eq('id', id))
}

export async function deleteCategory(db: Db, id: string) {
  // Its rows go back to the categorizer instead of sitting uncategorized for good.
  check(await db.from('fin_transactions').update({ categorized_at: null, category_source: null, needs_review: false }).eq('category_id', id))
  check(await db.from('fin_categories').delete().eq('id', id))
}

/** A limit set now takes effect this month; earlier months keep theirs. */
export async function setLimit(db: Db, categoryId: string, month: string, amount: number | null) {
  check(await db.from('fin_category_limits').upsert(
    { category_id: categoryId, effective_month: `${month}-01`, user_id: OWNER, amount },
    { onConflict: 'category_id,effective_month' },
  ))
}

/** The monthly income budget, set like a limit: from this month on; earlier months keep theirs. */
export async function setIncomeBudget(db: Db, month: string, amount: number | null) {
  check(await db.from('fin_income_budget').upsert(
    { user_id: OWNER, effective_month: `${month}-01`, amount },
    { onConflict: 'user_id,effective_month' },
  ))
}

// --- Goals ---

export interface GoalInput {
  name: string; type: Goal['type']; kind: Goal['kind']; target: number; targetDate: string | null; resets: Goal['resets']; earmarksCash: boolean
  /** The cash account it sits in; undefined leaves the stored one alone. */
  accountId?: string | null
  icon?: string | null
}

const goalCols = (g: GoalInput) => ({
  name: g.name.trim(), type: g.type, kind: g.kind, mode: g.target > 0 ? 'target' : 'open', target: g.target > 0 ? round2(g.target) : 0,
  target_date: g.targetDate || null, resets: g.resets, earmarks_cash: g.earmarksCash,
  ...(g.accountId !== undefined ? { account_id: g.earmarksCash ? g.accountId : null } : {}),
  ...(g.icon !== undefined ? { icon: g.icon } : {}),
})

export async function createGoal(db: Db, g: GoalInput, sortOrder: number, alreadySaved: number, today: string) {
  const row = check(await db.from('fin_goals').insert({ ...goalCols(g), user_id: OWNER, sort_order: sortOrder }).select('id').single()) as { id: string }
  if (alreadySaved > 0) await addEntry(db, row.id, today, alreadySaved, true)
  return row.id
}

export async function saveGoal(db: Db, id: string, g: GoalInput) {
  check(await db.from('fin_goals').update(goalCols(g)).eq('id', id))
}

export async function archiveGoal(db: Db, id: string, archived: boolean) {
  check(await db.from('fin_goals').update({ archived_at: archived ? new Date().toISOString() : null }).eq('id', id))
}

export async function deleteGoal(db: Db, id: string) {
  check(await db.from('fin_goals').delete().eq('id', id))
}

/** Positive deposits, negative withdraws. An opening entry replaces any earlier one (never stacks). */
export async function addEntry(db: Db, goalId: string, date: string, amount: number, opening = false) {
  if (opening) check(await db.from('fin_goal_entries').delete().eq('goal_id', goalId).eq('opening', true))
  if (round2(amount) === 0) return
  check(await db.from('fin_goal_entries').insert({ goal_id: goalId, user_id: OWNER, date, amount: round2(amount), opening }))
}

export async function deleteEntry(db: Db, entryId: string) {
  check(await db.from('fin_goal_entries').delete().eq('id', entryId))
}

// --- Bank CSV history ---

/** The first day Plaid has for an account; CSV rows on or after it are skipped as overlap. */
export async function plaidStart(db: Db, accountId: string): Promise<string | null> {
  const r = check(await db.from('fin_transactions').select('date').eq('account_id', accountId).eq('source', 'plaid').order('date').limit(1)) as { date: string }[]
  return r[0]?.date ?? null
}

export interface CsvImportResult { rows: number; inserted: number; already_there: number; overlap_skipped: number; plaid_starts: string | null }

export async function importCsvRows(db: Db, accountId: string, rows: Record<string, unknown>[]): Promise<CsvImportResult> {
  const total: CsvImportResult = { rows: 0, inserted: 0, already_there: 0, overlap_skipped: 0, plaid_starts: null }
  for (let i = 0; i < rows.length; i += 500) {
    const r = check(await db.rpc('fin_import_csv', { p_account: accountId, p_rows: rows.slice(i, i + 500) })) as CsvImportResult
    total.rows += r.rows; total.inserted += r.inserted; total.already_there += r.already_there; total.overlap_skipped += r.overlap_skipped
    total.plaid_starts = r.plaid_starts
  }
  return total
}

// --- Trips ---

/**
 * One page of the Add transactions full list, newest first, older than `before`
 * (keyset on date then id). The database drops transfers, other accounts and other
 * trips' rows; the app drops income.
 */
export async function loadTxnPage(db: Db, accountIds: string[], tripId: string, before: { date: string; id: string } | null, limit = 50): Promise<Txn[]> {
  const uuid = /^[0-9a-f-]{36}$/i, day = /^\d{4}-\d{2}-\d{2}$/
  if (!uuid.test(tripId) || (before && (!day.test(before.date) || !uuid.test(before.id)))) throw new Error('Bad page')
  let q = db.from('fin_transactions').select(TX_COLS).is('removed_at', null).eq('is_transfer', false).in('account_id', accountIds)
    .or(`trip_id.is.null,trip_id.eq.${tripId}`)
  if (before) q = q.or(`date.lt.${before.date},and(date.eq.${before.date},id.lt.${before.id})`)
  const rows = check(await q.order('date', { ascending: false }).order('id', { ascending: false }).limit(Math.min(limit, 200))) as Record<string, unknown>[]
  return rows.map(toTxn)
}

/** One row, fresh (the transaction sheet reloads a row that left the month's list). */
export async function loadTxn(db: Db, id: string): Promise<Txn | null> {
  const rows = check(await db.from('fin_transactions').select(TX_COLS).eq('id', id).limit(1)) as Record<string, unknown>[]
  return rows[0] ? toTxn(rows[0]) : null
}

export interface TripInput {
  name: string; icon: string; start_date: string; end_date: string; budget: number | null
  budgets: { category_id: string; amount: number }[]
  /** An existing fund, a new one to make (target = the trip's budget, start spending on the first day), or none. */
  fund: { id: string } | 'new' | null
}

async function writeBudgets(db: Db, tripId: string, budgets: TripInput['budgets']) {
  check(await db.from('fin_trip_budgets').delete().eq('trip_id', tripId))
  const rows = budgets.filter((b) => b.amount >= 0).map((b) => ({ trip_id: tripId, category_id: b.category_id, user_id: OWNER, amount: round2(b.amount) }))
  if (rows.length) check(await db.from('fin_trip_budgets').insert(rows))
}

async function fundIdFor(db: Db, t: TripInput, sortOrder: number) {
  if (t.fund !== 'new') return t.fund?.id ?? null
  const target = t.budget ?? t.budgets.reduce((s, b) => s + b.amount, 0)
  const row = check(await db.from('fin_goals').insert({
    user_id: OWNER, name: t.name.trim(), type: 'fund', kind: 'want', mode: target > 0 ? 'target' : 'open', target: target > 0 ? round2(target) : 0,
    target_date: t.start_date, sort_order: sortOrder,
  }).select('id').single()) as { id: string }
  return row.id
}

export async function createTrip(db: Db, t: TripInput, fundSortOrder: number) {
  const fund_id = await fundIdFor(db, t, fundSortOrder)
  const row = check(await db.from('fin_trips').insert({
    user_id: OWNER, name: t.name.trim(), icon: t.icon, start_date: t.start_date, end_date: t.end_date, budget: t.budget, fund_id,
  }).select('id').single()) as { id: string }
  await writeBudgets(db, row.id, t.budgets)
  return row.id
}

/** Changing the fund re-draws every row already on the trip (the database does it). */
export async function saveTrip(db: Db, id: string, t: TripInput, fundSortOrder: number) {
  const fund_id = await fundIdFor(db, t, fundSortOrder)
  check(await db.from('fin_trips').update({ name: t.name.trim(), icon: t.icon, start_date: t.start_date, end_date: t.end_date, budget: t.budget, fund_id }).eq('id', id))
  await writeBudgets(db, id, t.budgets)
}

/** Its rows stay, untagged; an open trip's fund draws go with it. */
export async function deleteTrip(db: Db, id: string) {
  check(await db.from('fin_trips').delete().eq('id', id))
}

/** Tags rows to a trip (or untags them from it); returns how many changed. */
export async function tagTrip(db: Db, txIds: string[], tripId: string | null, untag = false) {
  return check(await db.rpc('fin_tag_trip', { p_transactions: txIds, p_trip: tripId, p_untag: untag })) as number
}

/** Releases what's left in the trip's fund and archives both; returns the amount released. `today` is the phone's date. */
export async function closeTrip(db: Db, id: string, today?: string) {
  const day = today && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : new Date().toISOString().slice(0, 10)
  return Number(check(await db.rpc('fin_close_trip', { p_trip: id, p_today: day })))
}
