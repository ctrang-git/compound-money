// Runs Money's categorizer over the rows it hasn't looked at yet (categorized_at null):
// pairs transfers, then applies the owner's merchant rules, then Plaid's category mapped
// to the owner's (the 'plaid' rules). No AI: whatever is left lands in Needs review, and
// filing one row there teaches a merchant rule for the rest.
// Ported from Compound's money-categorize.ts minus the Claude step.

import type { Db } from './qb.js'
import { applyRules, findTransfers, type Acct, type Decision, type Rule, type Tx } from '../shared/money.ts'
import { OWNER } from './owner.js'

const PAGE = 1000
const PAIR_WINDOW_DAYS = 5
const TX_COLS = 'id, account_id, date, amount, merchant, name, merchant_key, plaid_category_primary, plaid_category_detailed, pending, is_transfer, transfer_source, category_id, category_source, categorized_at'

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await q(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if ((data ?? []).length < PAGE) return out
  }
}

const shift = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10)

export interface CategorizeResult { looked: number; transfers: number; rule: number; plaid: number; llm: number; review: number; waiting: number }

export async function categorize(db: Db): Promise<CategorizeResult> {
  const res: CategorizeResult = { looked: 0, transfers: 0, rule: 0, plaid: 0, llm: 0, review: 0, waiting: 0 }
  const fresh = (await all<Tx>((a, b) => db.from('fin_transactions').select(TX_COLS).eq('user_id', OWNER).is('categorized_at', null).is('removed_at', null).order('date').order('id').range(a, b)))
    .map((t) => ({ ...t, amount: Number(t.amount) }))
  if (!fresh.length) return res
  res.looked = fresh.length

  const [{ data: accounts, error: e1 }, { data: rules, error: e2 }] = await Promise.all([
    db.from('fin_accounts').select('id, kind, include_in_spending').eq('user_id', OWNER),
    db.from('fin_rules').select('kind, match, category_id').eq('user_id', OWNER),
  ])
  for (const e of [e1, e2]) if (e) throw new Error(e.message)
  const accts = (accounts ?? []) as Acct[]
  const now = new Date().toISOString()

  // Transfers: new rows against everything near them, so a payment that posts a day after its other side still pairs.
  const from = shift(fresh[0].date, -PAIR_WINDOW_DAYS), to = shift(fresh[fresh.length - 1].date, PAIR_WINDOW_DAYS)
  const nearby = (await all<Tx>((a, b) => db.from('fin_transactions').select(TX_COLS).eq('user_id', OWNER).is('removed_at', null).eq('is_transfer', false).gte('date', from).lte('date', to).order('id').range(a, b)))
    .map((t) => ({ ...t, amount: Number(t.amount) }))
  const freshIds = new Set(fresh.map((t) => t.id))
  const marks = findTransfers(nearby, accts).filter((m) => freshIds.has(m.id) || (m.pair_id && freshIds.has(m.pair_id)))
  for (const m of marks) {
    const { error } = await db.from('fin_transactions').update({
      is_transfer: true, transfer_pair_id: m.pair_id, transfer_source: 'auto', category_id: null, category_source: null, needs_review: false, categorized_at: now,
    }).eq('id', m.id).or('transfer_source.is.null,transfer_source.neq.user')
    if (error) throw new Error(error.message)
  }
  res.transfers = marks.length
  const transferIds = new Set(marks.map((m) => m.id))

  // Rows the owner already filed keep their category; they just get stamped as looked at.
  const todo = fresh.filter((t) => !transferIds.has(t.id))
  const settled = todo.filter((t) => t.category_source === 'user' || t.category_source === 'import')
  const { decided, unknown } = applyRules(todo.filter((t) => !settled.includes(t)), accts, (rules ?? []) as Rule[])

  // No rule and no mapped Plaid category: the owner files it in Needs review.
  const review: Decision[] = unknown.map((t) => ({ id: t.id, category_id: null, source: null, needs_review: true }))

  // One update per distinct outcome, not per row: the first run after linking touches two years of history.
  const groups = new Map<string, { d: Decision; ids: string[] }>()
  for (const d of [...decided, ...review]) {
    const k = `${d.category_id}|${d.source}|${d.needs_review}`
    const g = groups.get(k) ?? { d, ids: [] }
    g.ids.push(d.id)
    groups.set(k, g)
    if (d.source === 'rule') res.rule++
    else if (d.source === 'plaid') res.plaid++
    if (d.needs_review) res.review++
  }
  const update = async (patch: Record<string, unknown>, ids: string[]) => {
    for (let i = 0; i < ids.length; i += 500) {
      const { error } = await db.from('fin_transactions').update(patch).in('id', ids.slice(i, i + 500)).is('categorized_at', null)
      if (error) throw new Error(error.message)
    }
  }
  for (const { d, ids } of groups.values()) {
    await update({ category_id: d.category_id, category_source: d.source, needs_review: d.needs_review, categorized_at: now }, ids)
  }
  await update({ categorized_at: now }, settled.map((t) => t.id))
  return res
}

// --- A starting set of categories, so a new install sorts spending on its first sync ---

/** Category, icon, colour, and the Plaid categories (primary, or detailed for a finer split) that file into it. */
export const DEFAULT_CATEGORIES: { name: string; icon: string; color: string; plaid: string[] }[] = [
  { name: 'Groceries', icon: '🛒', color: '#22c55e', plaid: ['FOOD_AND_DRINK_GROCERIES'] },
  { name: 'Dining out', icon: '🍽️', color: '#f97316', plaid: ['FOOD_AND_DRINK'] },
  { name: 'Shopping', icon: '🛍️', color: '#ec4899', plaid: ['GENERAL_MERCHANDISE'] },
  { name: 'Housing & utilities', icon: '🏠', color: '#5b8cff', plaid: ['RENT_AND_UTILITIES', 'HOME_IMPROVEMENT'] },
  { name: 'Transportation', icon: '🚗', color: '#14b8a6', plaid: ['TRANSPORTATION'] },
  { name: 'Travel', icon: '✈️', color: '#0ea5e9', plaid: ['TRAVEL'] },
  { name: 'Health', icon: '❤️', color: '#ef4444', plaid: ['MEDICAL'] },
  { name: 'Personal care', icon: '✨', color: '#a855f7', plaid: ['PERSONAL_CARE'] },
  { name: 'Entertainment', icon: '🎬', color: '#eab308', plaid: ['ENTERTAINMENT'] },
  { name: 'Services', icon: '🧰', color: '#64748b', plaid: ['GENERAL_SERVICES'] },
  { name: 'Loan payments', icon: '🏦', color: '#fb923c', plaid: ['LOAN_PAYMENTS'] },
  { name: 'Fees', icon: '🧾', color: '#94a3b8', plaid: ['BANK_FEES'] },
  { name: 'Taxes & giving', icon: '🎁', color: '#84cc16', plaid: ['GOVERNMENT_AND_NON_PROFIT'] },
]

/** Seeds the starting categories once, the first time the app opens with none. Returns whether it did. */
export async function seedCategories(db: Db): Promise<boolean> {
  const { data: existing, error } = await db.from('fin_categories').select('id').limit(1)
  if (error) throw new Error(error.message)
  if ((existing as unknown[]).length) return false
  const { data: cats, error: e2 } = await db.from('fin_categories')
    .insert(DEFAULT_CATEGORIES.map((c, i) => ({ name: c.name, icon: c.icon, color: c.color, sort_order: i })))
    .select('id, name')
  if (e2) throw new Error(e2.message)
  const idOf = new Map((cats as { id: string; name: string }[]).map((c) => [c.name, c.id]))
  const rules = DEFAULT_CATEGORIES.flatMap((c) => c.plaid.map((match) => ({ kind: 'plaid', match, category_id: idOf.get(c.name), source: 'default' })))
  const { error: e3 } = await db.from('fin_rules').upsert(rules, { onConflict: 'user_id,kind,match' })
  if (e3) throw new Error(e3.message)
  return true
}
