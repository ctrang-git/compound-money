// The Plan tab's numbers in one place, so the app and Claude's get_plan show the same thing (S4).
// Inputs are what the loaders return; nothing here reads the database.

import {
  cashByAccount, goalSaved, investGoals, isInvest, reserveGoals, round2, savingsGoals, spendingFunds, unassignedCash,
  type CashAccount, type Goal, type Held,
} from './goals.ts'
import { investProgress, type HoldingRow, type InvestProgress } from './investDetect.ts'
import type { Card } from './load.ts'

export const isChecking = (a: Pick<CashAccount, 'kind'>) => a.kind === 'checking'

const shiftDay = (d: string, n: number) => {
  const x = new Date(d + 'T12:00:00')
  x.setDate(x.getDate() + n)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

/**
 * Which holdings snapshots Invest goals need: their accounts, from a few days before the oldest
 * goal started (the baseline is the last snapshot before it). Null when there are no Invest goals.
 */
export function investHoldingsQuery(goals: Goal[]): { accountIds: string[]; since: string } | null {
  const inv = investGoals(goals).filter((g) => g.accountId)
  if (!inv.length) return null
  return { accountIds: [...new Set(inv.map((g) => g.accountId!))], since: shiftDay(inv[0].createdAt.slice(0, 10), -10) }
}

export function buildPlan(goals: Goal[], cash: CashAccount[] | null, holdings: HoldingRow[], today = new Date(), cards: Card[] = []) {
  const saving = savingsGoals(goals, today)
  const reserves = reserveGoals(goals)
  const investing = investGoals(goals)
  const funds = spendingFunds(goals, today)

  // Invest progress per account, and what each goal holds in cash.
  const progress = new Map<string, InvestProgress>()
  const pastPlan = new Map<string, number>()
  for (const acct of new Set(investing.map((g) => g.accountId).filter(Boolean) as string[])) {
    const r = investProgress(investing.filter((g) => g.accountId === acct), holdings.filter((h) => h.account_id === acct))
    for (const [id, p] of r.byGoal) progress.set(id, p)
    if (r.pastPlan > 0) pastPlan.set(acct, r.pastPlan)
  }
  const held: Held = (g) => (isInvest(g) ? progress.get(g.id)?.remaining ?? Math.max(0, g.target) : Math.max(0, goalSaved(g)))

  // Retirement cash (the Roth) is a reminder to invest, never available cash.
  const plain = (cash ?? []).filter((a) => !a.retirement)
  const retirement = (cash ?? []).filter((a) => a.retirement && a.cash > 0)

  // What a card owes is already spent: it comes off the account that pays it, before goals.
  const ids = new Set(plain.map((a) => a.id))
  const cardsByAccount = new Map<string, Card[]>()
  for (const c of cards) if (c.paidFrom && ids.has(c.paidFrom)) cardsByAccount.set(c.paidFrom, [...(cardsByAccount.get(c.paidFrom) ?? []), c])
  const unlinkedCards = cash != null ? cards.filter((c) => c.owed > 0 && !(c.paidFrom && ids.has(c.paidFrom))) : []
  const owedBy = (id: string) => round2((cardsByAccount.get(id) ?? []).reduce((s, c) => s + c.owed, 0))
  const cashAccts = plain.map((a) => (cardsByAccount.has(a.id) ? { ...a, owed: owedBy(a.id) } : a))
  const cardDebt = round2(cashAccts.reduce((s, a) => s + (a.owed ?? 0), 0))

  const cashLine = cash != null ? unassignedCash(round2(cashAccts.reduce((s, a) => s + a.cash, 0) - cardDebt), goals, held) : null
  const byAccount = cash != null ? cashByAccount(cashAccts, goals, held) : null
  // Spending money is checking's leftover after its cards; unassigned is every other account's leftover.
  const spendingMoney = round2((byAccount?.cards ?? []).filter((c) => isChecking(c.account)).reduce((s, c) => s + c.unassigned, 0))
  const unassigned = cashLine ? round2(cashLine.unassigned - spendingMoney) : 0
  const investLeft = round2(investing.reduce((s, g) => s + held(g), 0))
  const retirementCash = round2(retirement.reduce((s, a) => s + a.cash, 0))
  const setAside = cashLine ? round2(cashLine.earmarked - investing.filter((g) => g.earmarksCash).reduce((s, g) => s + held(g), 0)) : 0
  const total = (gs: Goal[]) => round2(gs.reduce((s, g) => s + goalSaved(g), 0))

  return {
    saving, reserves, investing, funds,
    progress, pastPlan, held,
    cashAccts, retirement, cashLine, byAccount,
    cards: { byAccount: cardsByAccount, unlinked: unlinkedCards, owed: cardDebt },
    hero: { available: cashLine?.unassigned ?? null, spending: spendingMoney, unassigned, setAside, toInvest: round2(investLeft + retirementCash) },
    investLeft, retirementCash,
    totals: { saving: total(saving), reserves: total(reserves), toInvest: round2(investLeft + retirementCash), funds: total(funds) },
  }
}

export type Plan = ReturnType<typeof buildPlan>
