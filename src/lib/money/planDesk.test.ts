import { describe, expect, it } from 'vitest'
import type { CashAccount, Goal } from './goals'
import { buildPlan } from './plan'
import { accountSplit, acctName, acctNameById, cashStatement, FUND_COLOR, fundLeft, GOAL_COLOR, goalIcon, goalStatus, goalTint } from './planDesk'

const goal = (over: Partial<Goal>): Goal => ({
  id: 'g', name: 'Goal', type: 'savings', mode: 'target', kind: 'want', target: 1000, targetDate: null, resets: null, earmarksCash: true, accountId: 'sav',
  icon: null, sortOrder: 0, createdAt: '2026-06-01T00:00:00Z', archivedAt: null, contributions: [], ...over,
})
const entry = (amount: number, date = '2026-06-04') => ({ id: `${date}${amount}`, date, amount })
const cash: CashAccount[] = [
  { id: 'chk', name: 'Checking', mask: '9', kind: 'checking', cash: 1000 },
  { id: 'sav', name: 'Savings', mask: null, kind: 'savings', cash: 3000 },
  { id: 'brk', name: 'Brokerage', mask: '6627', kind: 'brokerage', cash: 800 },
  { id: 'roth', name: 'Roth', mask: '6389', kind: 'ira', cash: 412, retirement: true },
]
const goals = [
  goal({ id: 'ef', name: 'Emergency', kind: 'need', target: 1500, contributions: [entry(1500)] }),
  goal({ id: 'fund', name: 'Trip fund', type: 'fund', target: 500, targetDate: '2026-11-07', sortOrder: 1, contributions: [entry(500), entry(-120, '2026-11-08')] }),
  goal({ id: 'inv', name: 'Invest', type: 'invest', target: 600, accountId: 'brk', sortOrder: 2 }),
]
const cards = [{ id: 'visa', name: 'Visa', mask: '1177', owed: 400, paidFrom: 'chk' }, { id: 'store', name: 'Store', mask: null, owed: 25, paidFrom: null }]
const today = new Date(2026, 11, 8, 12)

describe('cashStatement', () => {
  it('works the hero’s number out line by line', () => {
    const plan = buildPlan(goals, cash, [], today, cards)
    const s = cashStatement(plan)!
    expect(s).toEqual({ inAccounts: 4800, cards: 400, setAside: 1880, toInvest: 600, available: 1920, spending: 600, unassigned: 1320 })
    expect(s.inAccounts - s.cards - s.setAside - s.toInvest).toBe(s.available) // the lines reconcile
    expect(s.spending + s.unassigned).toBe(s.available)
    expect(s.available).toBe(plan.hero.available) // retirement cash and the unlinked card stay out
  })
  it('is null until the cash accounts have loaded', () => {
    expect(cashStatement(buildPlan(goals, null, [], today))).toBeNull()
  })
})

describe('accountSplit', () => {
  const plan = buildPlan(goals, cash, [], today, cards)
  const card = (id: string) => plan.byAccount!.cards.find((c) => c.account.id === id)!
  it('splits an account between its cards, its goals and what is left', () => {
    expect(accountSplit(card('chk'))).toEqual({ short: 0, parts: [{ kind: 'card', label: 'Card balances', value: 400, pct: 0.4 }, { kind: 'left', label: 'Spending money', value: 600, pct: 0.6 }] })
    const sav = accountSplit(card('sav'))
    expect(sav.parts.map((p) => [p.kind, p.label, p.value])).toEqual([['goal', 'Emergency', 1500], ['fund', 'Trip fund', 380], ['left', 'Unassigned', 1120]])
    expect(sav.parts.reduce((s, p) => s + p.pct, 0)).toBeCloseTo(1)
    expect(accountSplit(card('brk')).parts.map((p) => p.kind)).toEqual(['invest', 'left'])
  })
  it('scales to the promises and says how short when more is held than the account has', () => {
    const short = buildPlan([goal({ id: 'big', name: 'Big', target: 5000, contributions: [entry(4000)] })], cash, [], today)
    const s = accountSplit(short.byAccount!.cards.find((c) => c.account.id === 'sav')!)
    expect(s.short).toBe(1000)
    expect(s.parts).toEqual([{ kind: 'goal', label: 'Big', value: 4000, pct: 1 }])
  })
  it('is empty for an account with nothing in it', () => {
    const empty = buildPlan([], [{ id: 'x', name: 'Empty', mask: null, kind: 'savings', cash: 0 }], [], today)
    expect(accountSplit(empty.byAccount!.cards[0])).toEqual({ parts: [], short: 0 })
  })
})

describe('goal cards', () => {
  it('picks the icon and tint: the goal’s own, else by type; gold for money leaving cash', () => {
    expect([goalIcon(goal({})), goalIcon(goal({ type: 'fund' })), goalIcon(goal({ type: 'invest' })), goalIcon(goal({ icon: '🚗' }))]).toEqual(['🎯', '💰', '📈', '🚗'])
    expect([goalTint(goal({})), goalTint(goal({ type: 'fund' })), goalTint(goal({ type: 'invest' }))]).toEqual([GOAL_COLOR, FUND_COLOR, FUND_COLOR])
  })
  it('names an account with its mask', () => {
    expect(acctName(cash[0])).toBe('Checking ··9')
    expect(acctName(cash[1])).toBe('Savings')
    expect(acctNameById(cash, 'brk')).toBe('Brokerage ··6627')
    expect(acctNameById(cash, 'gone')).toBe('')
  })
  it('says what a spending fund has left of what went in', () => {
    expect(fundLeft(goals[1])).toEqual({ left: 380, putIn: 500, pct: 0.76 })
    expect(fundLeft(goal({ contributions: [entry(100), entry(-150)] }))).toEqual({ left: -50, putIn: 100, pct: 0 }) // overspent: an empty bar
    expect(fundLeft(goal({}))).toEqual({ left: 0, putIn: 0, pct: 0 })
  })
  it('reads a goal as of the header’s month: pace due, what was added, and whether the month is met', () => {
    const g = goal({ target: 1200, targetDate: '2027-03-31', contributions: [entry(400, '2026-10-05'), entry(100, '2026-12-03')] })
    const now = goalStatus(g, '2026-12', today)
    expect([now.open, now.saved, now.verdict, now.met, now.added]).toEqual([false, 500, 'saving', false, 100])
    expect(now.pace).toBe(200) // 800 left at the start of December over Dec–Mar
    expect(now.pct).toBeCloseTo(500 / 1200)
    const met = goalStatus({ ...g, contributions: [...g.contributions, entry(100, '2026-12-06')] }, '2026-12', today)
    expect([met.met, met.verdict]).toEqual([true, 'on-track'])
    const november = goalStatus(g, '2026-11', today)
    expect([november.added, november.saved]).toEqual([0, 500]) // the balance stays lifetime; the month's facts are November's
    const open = goalStatus(goal({ mode: 'open', target: 0, contributions: [entry(250)] }), '2026-12', today)
    expect([open.open, open.saved, open.verdict, open.pace]).toEqual([true, 250, 'open', null])
  })
})
