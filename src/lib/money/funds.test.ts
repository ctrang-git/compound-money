// Ported from Next Dollar's funds.test.js. "Leaves its Foundation bucket" becomes
// "leaves the Goals section" (buckets stayed with Next Dollar's allocator).
// Dropped: the schema migration, routed income lumps, the allocator's ranking and
// the safe-to-spend check, all out of v1.
import { describe, expect, it } from 'vitest'
import { addContribution, addGoal, fundPhase, goalComplete, isFund, savingsGoals, spendingFunds, updateGoal, type Goal } from './goals'

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d)

function withFund(goals: Goal[] = [], { targetDate = '2026-09-01', kind = 'need' as const, target = 0 } = {}): [Goal[], string] {
  const s = addGoal(goals, { name: 'Semester fund', type: 'fund', kind, mode: target > 0 ? 'target' : 'open', target, targetDate, createdAt: '2026-06-01T00:00:00Z' })
  return [s, s[s.length - 1].id]
}
const find = (s: Goal[], id: string) => s.find((g) => g.id === id)!

describe('fundPhase', () => {
  const fund = { type: 'fund' as const, target: 0, targetDate: '2026-09-01', contributions: [] }
  it('fills before the date', () => expect(fundPhase(fund, day(2026, 6, 15))).toBe('filling'))
  it('is active on the date', () => expect(fundPhase(fund, day(2026, 9, 1))).toBe('active'))
  it('is active after the date', () => expect(fundPhase(fund, day(2026, 9, 20))).toBe('active'))
  it('is null for a non-fund', () => expect(fundPhase({ ...fund, type: 'savings' })).toBeNull())
  it('isFund discriminates type', () => {
    expect(isFund(fund)).toBe(true)
    expect(isFund({ type: 'savings' })).toBe(false)
  })
})

describe('addGoal type fund', () => {
  it('stores type fund and its date', () => {
    const [s, id] = withFund()
    expect(find(s, id)).toMatchObject({ type: 'fund', targetDate: '2026-09-01' })
  })
  it('defaults to a savings goal when type is omitted', () => {
    const s = addGoal([], { name: 'Laptop', kind: 'want', createdAt: '2026-06-01T00:00:00Z' })
    expect(s[0].type).toBe('savings')
  })
})

describe('graduation at the date', () => {
  it('a filling fund stays in Goals; an active fund leaves it', () => {
    const [s] = withFund()
    expect(savingsGoals(s, day(2026, 6, 15)).some(isFund)).toBe(true)
    expect(savingsGoals(s, day(2026, 9, 2)).some(isFund)).toBe(false)
  })

  it('spendingFunds holds only active-phase funds', () => {
    const [s] = withFund()
    expect(spendingFunds(s, day(2026, 6, 15))).toHaveLength(0)
    expect(spendingFunds(s, day(2026, 9, 2))).toHaveLength(1)
  })

  it('a funded fund never completes; it graduates instead', () => {
    let [s, id] = withFund([], { target: 500 })
    s = addContribution(s, id, { date: '2026-06-05', amount: 500 })
    expect(goalComplete(find(s, id), day(2026, 6, 15))).toBe(false)
    expect(savingsGoals(s, day(2026, 6, 15)).some((g) => g.id === id)).toBe(false)
    expect(spendingFunds(s, day(2026, 6, 15)).some((g) => g.id === id)).toBe(true)
  })
})

describe('graduation by full funding', () => {
  it('deposits reaching the target graduate the fund before its date', () => {
    let [s, id] = withFund([], { target: 500 })
    s = addContribution(s, id, { date: '2026-06-05', amount: 500 })
    expect(fundPhase(find(s, id), day(2026, 6, 6))).toBe('active')
  })

  it('a draw does not un-graduate (deposits only is sticky)', () => {
    let [s, id] = withFund([], { target: 500 })
    s = addContribution(s, id, { date: '2026-06-05', amount: 500 })
    s = addContribution(s, id, { date: '2026-06-08', amount: -300 })
    expect(fundPhase(find(s, id), day(2026, 6, 9))).toBe('active')
  })

  it('raising the target above deposits re-files it into Goals', () => {
    let [s, id] = withFund([], { target: 500 })
    s = addContribution(s, id, { date: '2026-06-05', amount: 500 })
    s = updateGoal(s, id, { target: 800 })
    expect(fundPhase(find(s, id), day(2026, 6, 6))).toBe('filling')
    expect(savingsGoals(s, day(2026, 6, 6)).some((g) => g.id === id)).toBe(true)
  })

  it('an open fund (target 0) graduates by date only', () => {
    let [s, id] = withFund([], { target: 0 })
    s = addContribution(s, id, { date: '2026-06-05', amount: 400 })
    expect(fundPhase(find(s, id), day(2026, 6, 6))).toBe('filling')
    expect(fundPhase(find(s, id), day(2026, 9, 1))).toBe('active')
  })
})

describe('a purchase marked "from fund" draws it down', () => {
  it('the draw is a negative entry and refunds put it back', () => {
    let [s, id] = withFund([], { target: 500 })
    s = addContribution(s, id, { date: '2026-06-05', amount: 500 })
    s = addContribution(s, id, { date: '2026-09-03', amount: -120.5 }) // purchase from fund
    s = addContribution(s, id, { date: '2026-09-09', amount: 20.5 })   // its partial refund
    const g = find(s, id)
    expect(g.contributions.reduce((a, c) => a + c.amount, 0)).toBe(400)
    expect(fundPhase(g, day(2026, 9, 10))).toBe('active')
  })
})

describe('convert with updateGoal', () => {
  it('turns a savings goal into a fund and back', () => {
    let s = addGoal([], { name: 'Trip', kind: 'want', createdAt: '2026-06-01T00:00:00Z' })
    const id = s[0].id
    s = updateGoal(s, id, { type: 'fund', targetDate: '2026-09-01' })
    expect(isFund(find(s, id))).toBe(true)
    s = updateGoal(s, id, { type: 'savings' })
    expect(isFund(find(s, id))).toBe(false)
  })
})
