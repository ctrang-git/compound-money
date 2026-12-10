// Next Dollar import: Profile → Export JSON (schema v17). Pure planning here; the
// app writes the plan (data.ts). What comes across:
//   - categories the owner used (in a transaction or with a budget), and their budgets
//     as limits with the month each took effect;
//   - goals and funds with every ledger entry, so balances match exactly;
//   - transactions are NOT imported as rows: each is matched to a Plaid row on
//     amount and date (2 days either side), which copies its category across and
//     seeds a merchant rule. A Plaid category that matched one of the owner's
//     consistently also becomes a Plaid-map rule.

import { goalSaved, round2 } from './goals'
import { shiftMonth } from './spending'

export const SUPPORTED_SCHEMA = 17
export const MATCH_DAYS = 2
const PLAID_RULE_MIN = 3
const PLAID_RULE_SHARE = 0.8

/** Category colours in the Midnight palette, assigned in order. */
/** A new category's icon until the owner picks one. */
export const DEFAULT_ICON = '📌'

/** Next Dollar's icon grid (store/categories.js ICON_CHOICES). */
export const ICON_CHOICES = [
  '🏠', '🛒', '🍽️', '🚗', '🎓', '📚', '📱', '💡', '✨', '👕', '🎬', '💪',
  '✈️', '❤️', '🎁', '💰', '💳', '🍔', '☕', '🐾', '🎮', '🎵', '📌', '🧾',
  '⛽', '🚌', '💊', '🧴', '🏋️', '🎟️', '💻', '🔌',
]

export const PALETTE = ['#5b8cff', '#a78bfa', '#f472b6', '#fb923c', '#4ade9b', '#22d3ee', '#facc15', '#f87171', '#818cf8', '#34d399', '#e879f9', '#94a3b8']

interface NdCategory { name: string; icon?: string; hidden?: boolean }
interface NdTx { id: string; date: string; payee?: string; category: string; amount: number }
interface NdEntry { id: string; date: string; amount: number; opening?: boolean }
interface NdGoal {
  id: string; name: string; type?: string; mode?: string; kind?: string; target?: number; targetDate?: string | null
  resets?: string | null; isRoth?: boolean; sortOrder?: number; createdAt?: string; archivedAt?: string | null; contributions?: NdEntry[]
}
export interface NdBackup {
  schemaVersion: number
  categories?: NdCategory[]
  defaultBudget?: Record<string, number>
  monthOverrides?: Record<string, { budget?: Record<string, number> }>
  transactions?: NdTx[]
  goals?: NdGoal[]
}

export interface PlaidRow {
  id: string
  date: string
  amount: number
  merchant_key: string
  plaid_category_detailed: string | null
  category_source: string | null
}

export interface ImportPlan {
  categories: { name: string; color: string; icon: string; sort_order: number }[]
  /** Next Dollar's icon per category name it knows, for filling pins on categories that already exist. */
  icons: { name: string; icon: string }[]
  limits: { category: string; effective_month: string; amount: number | null }[]
  goals: {
    next_dollar_id: string; name: string; type: 'savings' | 'fund'; mode: 'target' | 'open'; kind: 'need' | 'want'; target: number
    target_date: string | null; resets: 'annual' | null; earmarks_cash: boolean; sort_order: number; created_at: string; archived_at: string | null
    entries: { next_dollar_id: string; date: string; amount: number; opening: boolean }[]
    balance: number // Next Dollar's own goalSaved, to check against after writing
  }[]
  matches: { transaction_id: string; category: string }[]
  merchantRules: { match: string; category: string }[]
  plaidRules: { match: string; category: string }[]
  unmatched: number
}

export function parseBackup(text: string): NdBackup {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('That file isn’t valid JSON. Pick a Next Dollar backup.') }
  const b = data as NdBackup
  if (!b || typeof b !== 'object' || typeof b.schemaVersion !== 'number' || !Array.isArray(b.goals)) throw new Error('That isn’t a Next Dollar backup.')
  if (b.schemaVersion !== SUPPORTED_SCHEMA) throw new Error(`This backup is schema v${b.schemaVersion}; the import reads v${SUPPORTED_SCHEMA}. Export again from Next Dollar.`)
  return b
}

const dayNum = (d: string) => Date.parse(d + 'T00:00:00Z') / 86400_000
const cents = (n: number) => Math.round(n * 100)

/**
 * Next Dollar freezes a month's budget on its first activity (monthOverrides) and
 * uses the default for months it hasn't frozen. So: each frozen month in order, then
 * the default from the first month not yet frozen. Zero means no limit.
 */
function limitRows(b: NdBackup, used: Set<string>, currentMonth: string): ImportPlan['limits'] {
  const months = Object.keys(b.monthOverrides ?? {}).filter((m) => /^\d{4}-\d{2}$/.test(m) && m <= currentMonth).sort()
  const defaultFrom = months.includes(currentMonth) ? shiftMonth(currentMonth, 1) : currentMonth
  const steps: [string, Record<string, number>][] = [
    ...months.map((m) => [m, b.monthOverrides![m].budget ?? {}] as [string, Record<string, number>]),
    [defaultFrom, b.defaultBudget ?? {}],
  ]
  const out: ImportPlan['limits'] = []
  for (const cat of used) {
    let last: number | null | undefined
    for (const [m, budget] of steps) {
      const v = Number(budget[cat]) > 0 ? round2(Number(budget[cat])) : null
      if (v === (last ?? null) && last !== undefined) continue
      if (last === undefined && v === null) { last = null; continue } // nothing to remove yet
      out.push({ category: cat, effective_month: `${m}-01`, amount: v })
      last = v
    }
  }
  return out
}

/** Pairs each Next Dollar transaction with the closest unused Plaid row of the same amount within MATCH_DAYS. */
export function matchTransactions(nd: NdTx[], plaid: PlaidRow[]): { nd: NdTx; row: PlaidRow }[] {
  const byAmount = new Map<number, PlaidRow[]>()
  for (const r of plaid) byAmount.set(cents(r.amount), [...(byAmount.get(cents(r.amount)) ?? []), r])
  const used = new Set<string>()
  const out: { nd: NdTx; row: PlaidRow }[] = []
  for (const t of [...nd].sort((a, b) => a.date.localeCompare(b.date))) {
    const row = (byAmount.get(cents(t.amount)) ?? [])
      .filter((r) => !used.has(r.id) && Math.abs(dayNum(r.date) - dayNum(t.date)) <= MATCH_DAYS)
      .sort((x, y) => Math.abs(dayNum(x.date) - dayNum(t.date)) - Math.abs(dayNum(y.date) - dayNum(t.date)))[0]
    if (!row) continue
    used.add(row.id)
    out.push({ nd: t, row })
  }
  return out
}

/** Most common category per key; ties go to the most recent match. */
function majority(pairs: { key: string; category: string }[]) {
  const votes = new Map<string, Map<string, number>>()
  for (const p of pairs) {
    if (!p.key) continue
    const v = votes.get(p.key) ?? new Map()
    v.set(p.category, (v.get(p.category) ?? 0) + 1)
    votes.set(p.key, v)
  }
  return [...votes.entries()].map(([key, v]) => {
    const total = [...v.values()].reduce((a, b) => a + b, 0)
    const [category, count] = [...v.entries()].reduce((best, cur) => (cur[1] >= best[1] ? cur : best))
    return { key, category, count, share: count / total }
  })
}

export function planImport(b: NdBackup, opts: { plaidRows: PlaidRow[]; existingCategories: string[]; currentMonth: string }): ImportPlan {
  const txs = (b.transactions ?? []).filter((t) => t && typeof t.amount === 'number' && t.category && t.date)
  const budgeted = (budget?: Record<string, number>) => Object.entries(budget ?? {}).filter(([, v]) => Number(v) > 0).map(([k]) => k)
  const used = new Set<string>([
    ...txs.map((t) => t.category),
    ...budgeted(b.defaultBudget),
    ...Object.values(b.monthOverrides ?? {}).flatMap((o) => budgeted(o.budget)),
  ])
  // Keep Next Dollar's order for the ones it knows, then any stragglers.
  const ordered = [...(b.categories ?? []).map((c) => c.name).filter((n) => used.has(n)), ...[...used].filter((n) => !(b.categories ?? []).some((c) => c.name === n))]
  const have = new Set(opts.existingCategories.map((n) => n.toLowerCase()))
  const iconOf = new Map((b.categories ?? []).filter((c) => c.icon?.trim()).map((c) => [c.name, c.icon!.trim()]))
  const categories = ordered.filter((n) => !have.has(n.toLowerCase())).map((name, i) => ({
    name, color: PALETTE[(opts.existingCategories.length + i) % PALETTE.length], icon: iconOf.get(name) ?? DEFAULT_ICON, sort_order: opts.existingCategories.length + i,
  }))
  const icons = ordered.filter((n) => iconOf.has(n)).map((name) => ({ name, icon: iconOf.get(name)! }))

  const goals: ImportPlan['goals'] = (b.goals ?? []).map((g, i) => {
    const target = Number(g.target) > 0 ? round2(Number(g.target)) : 0
    const mode = g.mode === 'open' || !(target > 0) ? 'open' : 'target'
    const entries = (g.contributions ?? []).filter((c) => Number(c.amount) !== 0).map((c) => ({ next_dollar_id: c.id, date: c.date, amount: round2(Number(c.amount)), opening: !!c.opening }))
    return {
      next_dollar_id: g.id,
      name: g.name.slice(0, 60),
      type: g.type === 'fund' ? 'fund' : 'savings',
      mode,
      kind: g.kind === 'need' ? 'need' : 'want',
      target: mode === 'open' ? 0 : target,
      target_date: g.targetDate ?? null,
      resets: g.resets === 'annual' ? 'annual' : null,
      earmarks_cash: !g.isRoth, // a Roth's money sits in the Roth, not in cash
      sort_order: g.sortOrder ?? i,
      created_at: g.createdAt ?? new Date().toISOString(),
      archived_at: g.archivedAt ?? null,
      entries,
      balance: goalSaved({ contributions: (g.contributions ?? []).map((c) => ({ id: c.id, date: c.date, amount: Number(c.amount) })) }),
    }
  })

  const pairs = matchTransactions(txs, opts.plaidRows)
  const matches = pairs.filter((p) => p.row.category_source !== 'user').map((p) => ({ transaction_id: p.row.id, category: p.nd.category }))
  const merchantRules = majority(pairs.map((p) => ({ key: p.row.merchant_key, category: p.nd.category }))).map((v) => ({ match: v.key, category: v.category }))
  const plaidRules = majority(pairs.map((p) => ({ key: p.row.plaid_category_detailed ?? '', category: p.nd.category })))
    .filter((v) => v.count >= PLAID_RULE_MIN && v.share >= PLAID_RULE_SHARE).map((v) => ({ match: v.key, category: v.category }))

  return { categories, icons, limits: limitRows(b, used, opts.currentMonth), goals, matches, merchantRules, plaidRules, unmatched: txs.length - pairs.length }
}
