// Plan on the desktop: the cash statement beside the hero (every dollar in the
// accounts, less what is spoken for, down to available cash) and how one
// account's cash splits between its jobs. Pure; built on buildPlan's output.

import {
  contributedThisMonth, effectiveSaved, fundDeposits, goalAsOf, goalProgress, goalSaved, goalVerdict, isFund, isInvest, isOpenGoal, metMonthlyTarget, monthAsOf,
  monthlyTarget, round2, type AccountCash, type Goal,
} from './goals'
import { isChecking, type Plan } from './plan'

export const GOAL_COLOR = '#34d399'
export const FUND_COLOR = '#efd9a0'
export const CARD_COLOR = '#93c5fd'

/** A goal's icon: the one picked, else 🎯 for a goal, 💰 for a fund and 📈 for Invest. */
export const goalIcon = (g: Pick<Goal, 'icon' | 'type'>) => g.icon || (isInvest(g) ? '📈' : isFund(g) ? '💰' : '🎯')
/** Green for goals, gold for money leaving cash (funds and Invest goals). */
export const goalTint = (g: Pick<Goal, 'type'>) => (isFund(g) || isInvest(g) ? FUND_COLOR : GOAL_COLOR)

export interface CashStatement {
  /** Every non-retirement cash account's balance. */
  inAccounts: number
  /** What the linked cards owe: spent already. */
  cards: number
  /** Held for goals, reserves and funds. */
  setAside: number
  /** Held by Invest goals until the buys land. */
  toInvest: number
  /** What is left: the hero's number. */
  available: number
  /** Checking's share of what is left. */
  spending: number
  /** The rest: cash with no job. */
  unassigned: number
}

/** The hero's number, worked out line by line. Null until the cash accounts have loaded. */
export function cashStatement(plan: Plan): CashStatement | null {
  if (!plan.cashLine) return null
  const inAccounts = round2(plan.cashAccts.reduce((s, a) => s + a.cash, 0))
  const setAside = plan.hero.setAside
  return {
    inAccounts, cards: plan.cards.owed, setAside, toInvest: round2(plan.cashLine.earmarked - setAside),
    available: plan.cashLine.unassigned, spending: plan.hero.spending, unassigned: plan.hero.unassigned,
  }
}

export interface SplitPart { kind: 'card' | 'goal' | 'fund' | 'invest' | 'left'; label: string; value: number; pct: number }

/**
 * One account's cash as a bar: what its cards owe, each goal held in it, then what is left
 * (spending money in checking, unassigned elsewhere). When more is promised than the account
 * holds, the bar is scaled to the promises and `short` says by how much.
 */
export function accountSplit(c: AccountCash): { parts: SplitPart[]; short: number } {
  const left = Math.max(0, c.unassigned)
  const raw: Omit<SplitPart, 'pct'>[] = [
    ...(c.owed > 0 ? [{ kind: 'card' as const, label: 'Card balances', value: c.owed }] : []),
    ...c.goals.filter((x) => x.held > 0).map((x) => ({ kind: isInvest(x.goal) ? 'invest' as const : isFund(x.goal) ? 'fund' as const : 'goal' as const, label: x.goal.name, value: x.held })),
    ...(left > 0 ? [{ kind: 'left' as const, label: isChecking(c.account) ? 'Spending money' : 'Unassigned', value: left }] : []),
  ]
  const scale = raw.reduce((s, p) => s + p.value, 0)
  return { parts: raw.map((p) => ({ ...p, pct: scale > 0 ? p.value / scale : 0 })), short: c.unassigned < 0 ? round2(-c.unassigned) : 0 }
}

/** A spending fund: what is left of what was put in. */
export function fundLeft(g: Pick<Goal, 'contributions'>): { left: number; putIn: number; pct: number } {
  const left = goalSaved(g), putIn = fundDeposits(g)
  return { left, putIn, pct: putIn > 0 ? Math.max(0, Math.min(1, left / putIn)) : 0 }
}

export const acctName = (a: { name: string; mask: string | null }) => `${a.name}${a.mask ? ` ··${a.mask}` : ''}`
export const acctNameById = (accts: { id: string; name: string; mask: string | null }[], id: string) => { const a = accts.find((x) => x.id === id); return a ? acctName(a) : '' }
export const cardName = acctName

/**
 * A goal's card: its balance is lifetime (this year's for a yearly-reset goal); the verdict,
 * the pace due and what was added are as of the header's month, as on the phone's row.
 */
export function goalStatus(g: Goal, month: string, today = new Date()) {
  const asOf = monthAsOf(month, today)
  const then = goalAsOf(g, month)
  const open = isOpenGoal(g)
  return {
    open,
    saved: open ? goalSaved(g) : effectiveSaved(g, today),
    pct: goalProgress(g, today),
    verdict: goalVerdict(then, asOf),
    met: metMonthlyTarget(then, asOf),
    pace: monthlyTarget(then, asOf),
    added: contributedThisMonth(then, asOf),
  }
}
