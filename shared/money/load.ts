// Money's reads, shared by the app and Claude's money tools (S4), so both apply the same filters
// (removed rows out, net-worth accounts only, latest cash snapshot). Every query filters on
// user_id = owner: the app also has row-level security, but the MCP server reads with the
// service role, which bypasses it.

import { round2, type CashAccount, type Goal } from './goals.ts'
import type { IncomeBudget, Limit, SpendTx } from './spending.ts'
import type { Account, Snapshot } from './accounts.ts'
import type { Holding, InvAccount } from './investments.ts'
import type { Trip } from './trips.ts'
import type { HoldingRow } from './investDetect.ts'

/** A Supabase client: the web's and Deno's differ in type, so only `from` is relied on. */
// deno-lint-ignore no-explicit-any
export interface Db { from(table: string): any }

export interface Category { id: string; name: string; color: string; icon: string; hidden: boolean; sort_order: number }
export interface SpendAccount { id: string; name: string; mask: string | null; kind: string; include_in_spending: boolean }
export interface Txn extends SpendTx {
  merchant: string | null
  name: string | null
  merchant_key: string
  plaid_category_detailed: string | null
  category_source: string | null
  needs_review: boolean
  transfer_source: string | null
  goal_id: string | null
  /** A payment between people (fin_is_p2p): never a transfer, never teaches a rule. */
  p2p?: boolean
  /** Plaid's location (S3.5); CSV rows and online purchases have none. */
  city?: string | null
  region?: string | null
}

export const num = (v: unknown) => (v == null ? null : Number(v))
export const check = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message)
  return r.data as T
}

export const TX_COLS = 'id, account_id, date, amount, pending, is_transfer, from_fund, category_id, plaid_category_primary, plaid_category_detailed, merchant, name, merchant_key, category_source, needs_review, transfer_source, goal_id, p2p, trip_id, city, region'
export const SUMMARY_COLS = 'id, account_id, date, amount, pending, is_transfer, from_fund, trip_id, category_id, plaid_category_primary, merchant, name'
export const toTxn = (r: Record<string, unknown>) => ({ ...r, amount: Number(r.amount) }) as Txn
const PAGE = 1000

export const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
}

/** A table's rows for one user: every shared read starts here. */
const mine = (db: Db, owner: string, table: string, cols: string) => db.from(table).select(cols).eq('user_id', owner)

export async function loadCategories(db: Db, owner: string) {
  const [c, l, i] = await Promise.all([
    mine(db, owner, 'fin_categories', 'id, name, color, icon, hidden, sort_order').order('sort_order').order('name'),
    mine(db, owner, 'fin_category_limits', 'category_id, effective_month, amount'),
    mine(db, owner, 'fin_income_budget', 'effective_month, amount'),
  ])
  return {
    categories: check(c) as Category[],
    limits: (check(l) as Limit[]).map((x) => ({ ...x, amount: num(x.amount) })),
    income: (check(i) as IncomeBudget[]).map((x) => ({ ...x, amount: num(x.amount) })),
  }
}

export async function loadSpending(db: Db, owner: string, month: string) {
  const [cats, a, t, r] = await Promise.all([
    loadCategories(db, owner),
    mine(db, owner, 'fin_accounts', 'id, name, mask, kind, include_in_spending').order('name'),
    mine(db, owner, 'fin_transactions', TX_COLS).is('removed_at', null).gte('date', `${month}-01`).lte('date', lastDay(month)).order('date', { ascending: false }).limit(2000),
    mine(db, owner, 'fin_transactions', TX_COLS).is('removed_at', null).eq('needs_review', true).order('date', { ascending: false }).limit(200),
  ])
  return {
    ...cats,
    accounts: check(a) as SpendAccount[],
    txns: (check(t) as Record<string, unknown>[]).map(toTxn),
    review: (check(r) as Record<string, unknown>[]).map(toTxn),
  }
}

/**
 * Every transaction from the start of `fromMonth` through the end of `toMonth`, for
 * the Summary's pace and trends. Paged, so the API's row cap never cuts it short.
 */
export async function loadRange(db: Db, owner: string, fromMonth: string, toMonth: string): Promise<SpendTx[]> {
  const out: SpendTx[] = []
  for (let from = 0; ; from += PAGE) {
    const rows = check(await mine(db, owner, 'fin_transactions', SUMMARY_COLS).is('removed_at', null)
      .gte('date', `${fromMonth}-01`).lte('date', lastDay(toMonth)).order('date').order('id').range(from, from + PAGE - 1)) as Record<string, unknown>[]
    out.push(...rows.map((r) => ({ ...r, amount: Number(r.amount) }) as SpendTx))
    if (rows.length < PAGE) return out
  }
}

// --- Goals and cash ---

interface GoalRow {
  id: string; name: string; type: Goal['type']; mode: Goal['mode']; kind: Goal['kind']; target: number; target_date: string | null
  resets: Goal['resets']; earmarks_cash: boolean; account_id: string | null; icon: string | null; sort_order: number; created_at: string; archived_at: string | null
  fin_goal_entries: { id: string; date: string; amount: number; opening: boolean; transaction_id: string | null }[]
}

const toGoal = (r: GoalRow): Goal => ({
  id: r.id, name: r.name, type: r.type, mode: r.mode, kind: r.kind, target: Number(r.target), targetDate: r.target_date, resets: r.resets,
  earmarksCash: r.earmarks_cash, accountId: r.account_id ?? null, icon: r.icon ?? null, sortOrder: r.sort_order, createdAt: r.created_at, archivedAt: r.archived_at,
  contributions: (r.fin_goal_entries ?? []).map((e) => ({ id: e.id, date: e.date, amount: Number(e.amount), opening: e.opening, transactionId: e.transaction_id }))
    .sort((a, b) => b.date.localeCompare(a.date)),
})

export async function loadGoals(db: Db, owner: string): Promise<Goal[]> {
  const rows = check(await mine(db, owner, 'fin_goals', '*, fin_goal_entries(id, date, amount, opening, transaction_id)').order('sort_order')) as GoalRow[]
  return rows.map(toGoal)
}

const RETIREMENT_KINDS = new Set(['ira', '401k', 'roth'])
const HOLDINGS_KINDS = new Set(['brokerage', ...RETIREMENT_KINDS])

/** One account's holdings snapshots from a day on, for Invest goals' buy detection. */
export async function loadHoldingsSince(db: Db, owner: string, accountIds: string[], since: string): Promise<HoldingRow[]> {
  if (!accountIds.length) return []
  const rows = check(await mine(db, owner, 'fin_holdings', 'account_id, security_id, as_of, quantity, price, value, is_cash, ticker, name')
    .in('account_id', accountIds).gte('as_of', since).order('as_of').limit(5000)) as HoldingRow[]
  return rows.map((r) => ({ ...r, quantity: Number(r.quantity), price: num(r.price), value: num(r.value) }))
}

/**
 * Cash per account: checking and savings balances, plus cash positions in the brokerage
 * (a brokerage's sweep or savings fund) and retirement accounts. Retirement cash comes back flagged:
 * Plan shows it as To invest, never as available cash.
 */
export async function loadCash(db: Db, owner: string): Promise<CashAccount[]> {
  const [a, h] = await Promise.all([
    mine(db, owner, 'fin_accounts', 'id, name, mask, kind, current_balance').eq('include_in_net_worth', true).order('name'),
    mine(db, owner, 'fin_holdings', 'account_id, as_of, value').eq('is_cash', true).order('as_of', { ascending: false }).limit(500),
  ])
  const accounts = (check(a) as { id: string; name: string; mask: string | null; kind: string; current_balance: number | null }[])
    .filter((x) => x.kind === 'checking' || x.kind === 'savings' || HOLDINGS_KINDS.has(x.kind))
  const byId = new Map(accounts.map((x) => [x.id, {
    id: x.id, name: x.name, mask: x.mask, kind: x.kind, cash: HOLDINGS_KINDS.has(x.kind) ? 0 : Number(x.current_balance ?? 0), retirement: RETIREMENT_KINDS.has(x.kind),
  }]))
  const latest = new Map<string, string>()
  for (const r of check(h) as { account_id: string; as_of: string; value: number | null }[]) {
    const acct = byId.get(r.account_id)
    if (!acct || !HOLDINGS_KINDS.has(acct.kind)) continue
    if (!latest.has(r.account_id)) latest.set(r.account_id, r.as_of)
    if (latest.get(r.account_id) === r.as_of) acct.cash += Number(r.value ?? 0)
  }
  return [...byId.values()].map((x) => ({ ...x, cash: round2(x.cash) }))
}

/** A credit card the Plan nets out: what it owes (a credit balance counts as $0) and the account that pays it. */
export interface Card { id: string; name: string; mask: string | null; owed: number; paidFrom: string | null }

/** Credit cards in net worth, with the cash account each is paid from (fin_accounts.paid_from). */
export async function loadCards(db: Db, owner: string): Promise<Card[]> {
  const rows = check(await mine(db, owner, 'fin_accounts', 'id, name, mask, current_balance, paid_from')
    .eq('kind', 'credit').eq('include_in_net_worth', true).order('name')) as { id: string; name: string; mask: string | null; current_balance: number | null; paid_from: string | null }[]
  return rows.map((r) => ({ id: r.id, name: r.name, mask: r.mask, owed: round2(Math.max(0, Number(r.current_balance ?? 0))), paidFrom: r.paid_from }))
}

// --- Net worth and investments (S3) ---

/** The accounts Net worth adds up. */
export async function loadNetWorthAccounts(db: Db, owner: string): Promise<Account[]> {
  const rows = check(await mine(db, owner, 'fin_accounts', 'id, item_id, name, mask, kind, current_balance, balance_at').eq('include_in_net_worth', true).order('name')) as Record<string, unknown>[]
  return rows.map((r) => ({ ...r, current_balance: num(r.current_balance) })) as Account[]
}

/** Every balance snapshot through a month's end (all history, for the chart's ranges), paged past the row cap. */
export async function loadSnapshots(db: Db, owner: string, throughMonth: string): Promise<Snapshot[]> {
  const out: Snapshot[] = []
  for (let from = 0; ; from += PAGE) {
    const rows = check(await mine(db, owner, 'fin_balance_snapshots', 'account_id, as_of, current')
      .lte('as_of', lastDay(throughMonth)).order('as_of').order('account_id').range(from, from + PAGE - 1)) as Record<string, unknown>[]
    out.push(...rows.map((r) => ({ ...r, current: num(r.current) }) as Snapshot))
    if (rows.length < PAGE) return out
  }
}

const HOLDING_COLS = 'account_id, security_id, as_of, ticker, name, security_type, quantity, price, value, cost_basis, is_cash, price_as_of'

/** Investment accounts and every holdings snapshot through a month's end, paged. */
export async function loadInvestments(db: Db, owner: string, throughMonth: string): Promise<{ accounts: InvAccount[]; holdings: Holding[] }> {
  const accounts = check(await mine(db, owner, 'fin_accounts', 'id, name, mask, kind, plaid_subtype')
    .in('kind', ['brokerage', 'ira']).eq('include_in_net_worth', true)) as InvAccount[]
  const holdings: Holding[] = []
  for (let from = 0; ; from += PAGE) {
    const rows = check(await mine(db, owner, 'fin_holdings', HOLDING_COLS)
      .lte('as_of', lastDay(throughMonth)).order('as_of').order('account_id').order('security_id').range(from, from + PAGE - 1)) as Record<string, unknown>[]
    holdings.push(...rows.map((r) => ({
      ...r, quantity: Number(r.quantity), price: num(r.price), value: num(r.value), cost_basis: num(r.cost_basis),
    }) as Holding))
    if (rows.length < PAGE) return { accounts, holdings }
  }
}

// --- Trips (S3.5) ---

interface TripRow extends Omit<Trip, 'budget' | 'budgets'> { budget: number | null; fin_trip_budgets: { category_id: string; amount: number }[] }

export async function loadTrips(db: Db, owner: string): Promise<Trip[]> {
  const rows = check(await mine(db, owner, 'fin_trips', 'id, name, icon, start_date, end_date, budget, fund_id, closed_at, created_at, fin_trip_budgets(category_id, amount)')
    .order('start_date', { ascending: false })) as TripRow[]
  return rows.map(({ fin_trip_budgets, ...r }) => ({
    ...r, budget: num(r.budget), budgets: (fin_trip_budgets ?? []).map((b) => ({ category_id: b.category_id, amount: Number(b.amount) })),
  }))
}

/** Every row on a trip, whatever the month (a trip can cross one). */
export async function loadTripTxns(db: Db, owner: string, tripId: string): Promise<Txn[]> {
  const rows = check(await mine(db, owner, 'fin_transactions', TX_COLS).is('removed_at', null).eq('trip_id', tripId).order('date', { ascending: false }).limit(2000)) as Record<string, unknown>[]
  return rows.map(toTxn)
}

/** Rows between two dates, any account (the Add transactions checklist filters them). */
export async function loadTxnsBetween(db: Db, owner: string, from: string, to: string): Promise<Txn[]> {
  const rows = check(await mine(db, owner, 'fin_transactions', TX_COLS).is('removed_at', null).gte('date', from).lte('date', to).order('date').limit(2000)) as Record<string, unknown>[]
  return rows.map(toTxn)
}

/** The accounts that count toward spending (a trip's spent uses the same ones). */
export async function loadSpendingAccountIds(db: Db, owner: string): Promise<Set<string>> {
  return new Set((check(await mine(db, owner, 'fin_accounts', 'id').eq('include_in_spending', true)) as { id: string }[]).map((a) => a.id))
}

/** Every trip row (for the Trips cards' spent). Small: only tagged rows. */
export async function loadAllTripTxns(db: Db, owner: string): Promise<SpendTx[]> {
  const rows = check(await mine(db, owner, 'fin_transactions', SUMMARY_COLS).is('removed_at', null).not('trip_id', 'is', null).limit(5000)) as Record<string, unknown>[]
  return rows.map((r) => ({ ...r, amount: Number(r.amount) }) as SpendTx)
}

// --- For Claude's money tools (S4) ---

export interface AccountRow { id: string; name: string; mask: string | null; kind: string; include_in_spending: boolean; include_in_net_worth: boolean }

/** Every account, for resolving names and labelling rows. */
export async function loadAccounts(db: Db, owner: string): Promise<AccountRow[]> {
  return check(await mine(db, owner, 'fin_accounts', 'id, name, mask, kind, include_in_spending, include_in_net_worth').order('name')) as AccountRow[]
}

export interface LoginRow { id: string; institution_name: string; status: string; error_code: string | null; last_synced_at: string | null }

/** Each bank login's health. Never the token or cursor columns. */
export async function loadLogins(db: Db, owner: string): Promise<LoginRow[]> {
  return check(await mine(db, owner, 'fin_items', 'id, institution_name, status, error_code, last_synced_at').order('created_at')) as LoginRow[]
}

/** Specific rows by id (a tagging or recategorizing preview). */
export async function loadTxnsByIds(db: Db, owner: string, ids: string[]): Promise<(Txn & { merchant_key: string })[]> {
  if (!ids.length) return []
  const rows = check(await mine(db, owner, 'fin_transactions', TX_COLS).is('removed_at', null).in('id', ids)) as Record<string, unknown>[]
  return rows.map(toTxn)
}

/** Rows a merchant rule would refile: same merchant, not removed, not a transfer or person-to-person, not filed by hand. */
export async function loadRuleTargets(db: Db, owner: string, merchantKey: string): Promise<Txn[]> {
  const rows = check(await mine(db, owner, 'fin_transactions', TX_COLS).is('removed_at', null).eq('merchant_key', merchantKey)
    .eq('is_transfer', false).eq('p2p', false).limit(2000)) as Record<string, unknown>[]
  return rows.map(toTxn).filter((t) => t.category_source !== 'user')
}
