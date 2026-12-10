import { describe, expect, it } from 'vitest'
import { addGoal, type CashAccount } from './goals'
import { buildPlan } from './plan'
import type { Card } from './data'

// Card balances on the Plan: what a card owes is already spent, so it comes off the account that pays it.
const T0 = '2026-05-01T00:00:00.000Z'
const TODAY = new Date('2026-11-11T12:00:00')
const chk: CashAccount = { id: 'chk', name: '360 Checking', mask: '6208', kind: 'checking', cash: 3973.39 }
const cu: CashAccount = { id: 'cu', name: 'RewardsPLUS', mask: '8060', kind: 'checking', cash: 204.01 }
const hys: CashAccount = { id: 'hys', name: 'Savings', mask: null, kind: 'savings', cash: 1000 }
const card = (id: string, owed: number, paidFrom: string | null): Card => ({ id, name: id, mask: null, owed, paidFrom })

describe('buildPlan with card balances', () => {
  it('takes a linked card off its paying account: 3,973.39 - 1,934.44 = 2,038.95 spending money', () => {
    const p = buildPlan([], [chk, cu], [], TODAY, [card('Savor', 1934.44, 'chk'), card('Target', 0, 'chk')])
    expect(p.hero.spending).toBe(2242.96) // 2,038.95 + RewardsPLUS 204.01
    const c = p.byAccount!.cards.find((x) => x.account.id === 'chk')!
    expect(c).toMatchObject({ owed: 1934.44, unassigned: 2038.95 })
    expect(c.account.cash).toBe(3973.39) // the card shows the bank balance; only the leftover is net
    expect(p.hero.available).toBe(2242.96)
    expect(p.cards.owed).toBe(1934.44)
    expect(p.cards.byAccount.get('chk')!.map((k) => k.id)).toEqual(['Savor', 'Target'])
    expect(p.cards.unlinked).toEqual([])
  })

  it('without cards nothing changes', () => {
    const p = buildPlan([], [chk], [], TODAY)
    expect(p.hero).toMatchObject({ available: 3973.39, spending: 3973.39 })
    expect(p.cards).toMatchObject({ owed: 0, unlinked: [] })
  })

  it('an unlinked card is listed, not taken off anything; a $0 one is not listed', () => {
    const p = buildPlan([], [chk], [], TODAY, [card('New', 250, null), card('Paid off', 0, null), card('Gone', 40, 'closed-acct')])
    expect(p.hero.spending).toBe(3973.39)
    expect(p.cards.unlinked.map((k) => k.id)).toEqual(['New', 'Gone'])
  })

  it('debt larger than the account goes negative, and a savings account can pay a card (unassigned, not spending)', () => {
    const p = buildPlan([], [cu, hys], [], TODAY, [card('Big', 500, 'cu'), card('S', 300, 'hys')])
    expect(p.byAccount!.cards.find((x) => x.account.id === 'cu')!.unassigned).toBe(-295.99)
    expect(p.hero).toMatchObject({ spending: -295.99, unassigned: 700, available: 404.01 })
  })

  it('debt comes off before goals, so a goal in that account shows short', () => {
    const goals = addGoal([], { name: 'Trip', type: 'fund', target: 500, targetDate: '2026-12-01', alreadySaved: 300, createdAt: T0 }).map((g) => ({ ...g, accountId: 'cu' }))
    const p = buildPlan(goals, [cu], [], TODAY, [card('C', 100, 'cu')])
    const c = p.byAccount!.cards[0]
    expect(c.goals[0]).toMatchObject({ held: 300, short: 195.99 }) // 204.01 - 100 leaves 104.01 for a 300 goal
    expect(c.unassigned).toBe(-195.99)
    expect(p.hero.available).toBe(-195.99)
  })
})
