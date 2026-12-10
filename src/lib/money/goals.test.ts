// Ported from Next Dollar's goals.test.js. Dropped with the features left behind:
// the schema-migration chain (no blob here), Roth "always present / non-deletable"
// and emergency-fund creation (allocator features). Added at the end: entries
// that come from tagged Plaid transactions, and unassigned cash.
import { describe, expect, it } from 'vitest'
import {
  addContribution, addGoal, archiveGoal, contributedThisMonth, deleteContribution, deleteGoal, goalComplete, goalProgress,
  goalRemaining, goalSaved, goalVerdict, horizonOf, isOpenGoal, metMonthlyTarget, monthlyNeeded, monthlyTarget,
  monthsRemainingInclusive, reorderGoals, setOpeningBalance, sortGoals, timeframeBand, unassignedCash, cashByAccount, reserveGoals, savingsGoals, round2, updateGoal, goalAsOf, monthAsOf,
  type Goal, type NewGoal,
} from './goals'

const T0 = '2026-05-01T00:00:00.000Z'
const today = (s: string) => new Date(s + 'T12:00:00')

const withGoal = (extra: Partial<NewGoal> = {}) => addGoal([], { name: 'Laptop', target: 1200, targetDate: '2026-08-01', createdAt: T0, ...extra })
const named = (goals: Goal[]) => goals.map((g) => g.name)

describe('setOpeningBalance', () => {
  it('seeds an opening balance that counts toward goalSaved', () => {
    let s = withGoal()
    s = setOpeningBalance(s, s[0].id, 500, '2026-05-01')
    expect(goalSaved(s[0])).toBe(500)
    const opens = s[0].contributions.filter((c) => c.opening)
    expect(opens).toHaveLength(1)
    expect(opens[0]).toMatchObject({ amount: 500, opening: true })
  })

  it('is idempotent: re-setting replaces, never stacks', () => {
    let s = withGoal()
    s = setOpeningBalance(s, s[0].id, 500, '2026-05-01')
    s = setOpeningBalance(s, s[0].id, 800, '2026-05-02')
    expect(s[0].contributions.filter((c) => c.opening)).toHaveLength(1)
    expect(goalSaved(s[0])).toBe(800)
  })

  it('setting to 0 clears the opening balance', () => {
    let s = withGoal()
    s = setOpeningBalance(s, s[0].id, 500, '2026-05-01')
    s = setOpeningBalance(s, s[0].id, 0, '2026-05-02')
    expect(s[0].contributions.filter((c) => c.opening)).toHaveLength(0)
    expect(goalSaved(s[0])).toBe(0)
  })

  it('leaves non-opening contributions untouched', () => {
    let s = withGoal()
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 120 })
    s = setOpeningBalance(s, s[0].id, 500, '2026-05-01')
    s = setOpeningBalance(s, s[0].id, 0, '2026-05-02')
    expect(s[0].contributions.filter((c) => !c.opening)).toHaveLength(1)
    expect(goalSaved(s[0])).toBe(120)
  })
})

describe('goal actions', () => {
  it('addGoal creates a target savings goal with empty contributions', () => {
    const s = withGoal()
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ name: 'Laptop', type: 'savings', mode: 'target', kind: 'want', target: 1200, targetDate: '2026-08-01', archivedAt: null })
    expect(s[0].id).toBeTruthy()
    expect(s[0].sortOrder).toBe(0)
    expect(s[0].contributions).toEqual([])
  })

  it('addGoal defaults to an open goal when no positive target is given', () => {
    const s = addGoal([], { name: 'Rainy day', target: 0, kind: 'need', createdAt: T0 })
    expect(s[0]).toMatchObject({ mode: 'open', kind: 'need', target: 0 })
  })

  it('addGoal appends sortOrder (max+1) so a new goal lands last', () => {
    let s = addGoal([], { name: 'A', target: 100, createdAt: T0 })
    s = addGoal(s, { name: 'B', target: 100, createdAt: T0 })
    s = addGoal(s, { name: 'C', target: 100, createdAt: T0 })
    expect(s.map((g) => g.sortOrder)).toEqual([0, 1, 2])
  })

  it('addContribution deposits; saved is the sum', () => {
    let s = withGoal()
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 300 })
    s = addContribution(s, s[0].id, { date: '2026-06-10', amount: 200 })
    expect(goalSaved(s[0])).toBe(500)
    expect(goalRemaining(s[0])).toBe(700)
  })

  it('a withdrawal is a negative contribution', () => {
    let s = withGoal()
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 300 })
    s = addContribution(s, s[0].id, { date: '2026-05-20', amount: -100 })
    expect(goalSaved(s[0])).toBe(200)
  })

  it('deleteContribution removes one entry', () => {
    let s = withGoal()
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 300 })
    s = deleteContribution(s, s[0].id, s[0].contributions[0].id)
    expect(goalSaved(s[0])).toBe(0)
  })

  it('updateGoal patches fields; deleteGoal removes; archiveGoal sets archivedAt', () => {
    let s = withGoal()
    const id = s[0].id
    s = updateGoal(s, id, { name: 'New Laptop', target: 1500 })
    expect(s[0].name).toBe('New Laptop')
    expect(s[0].target).toBe(1500)
    s = archiveGoal(s, id, '2026-06-01T00:00:00.000Z')
    expect(s[0].archivedAt).toBe('2026-06-01T00:00:00.000Z')
    s = deleteGoal(s, id)
    expect(s).toHaveLength(0)
  })
})

describe('goal math', () => {
  it('progress clamps 0..1 and complete fires at/over target', () => {
    let s = withGoal()
    expect(goalProgress(s[0])).toBe(0)
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 600 })
    expect(goalProgress(s[0])).toBe(0.5)
    s = addContribution(s, s[0].id, { date: '2026-06-10', amount: 1000 })
    expect(goalProgress(s[0])).toBe(1)
    expect(goalComplete(s[0])).toBe(true)
    expect(goalRemaining(s[0])).toBe(0)
  })

  it('monthsRemainingInclusive counts current + remaining months', () => {
    expect(monthsRemainingInclusive('2026-08-01', today('2026-05-15'))).toBe(4)
    expect(monthsRemainingInclusive('2026-05-01', today('2026-05-15'))).toBe(1)
    expect(monthsRemainingInclusive('2026-04-01', today('2026-05-15'))).toBe(0)
    expect(monthsRemainingInclusive(null, today('2026-05-15'))).toBeNull()
  })

  it('monthlyNeeded is self-correcting over remaining months', () => {
    let s = withGoal()
    expect(monthlyNeeded(s[0], today('2026-05-15'))).toBe(300)
    expect(monthlyNeeded(s[0], today('2026-06-15'))).toBe(400)
    s = addContribution(s, s[0].id, { date: '2026-06-01', amount: 600 })
    expect(monthlyNeeded(s[0], today('2026-06-15'))).toBe(200)
  })

  it('monthlyNeeded is null when complete or dateless', () => {
    let s = withGoal({ targetDate: null })
    expect(monthlyNeeded(s[0], today('2026-05-15'))).toBeNull()
    s = withGoal()
    s = addContribution(s, s[0].id, { date: '2026-05-01', amount: 1200 })
    expect(monthlyNeeded(s[0], today('2026-05-15'))).toBeNull()
  })

  it('verdict: complete / past-due / saving / on-track / no-date', () => {
    let s = withGoal()
    expect(goalVerdict(s[0], today('2026-05-15'))).toBe('saving')
    expect(goalVerdict(withGoal({ targetDate: null })[0], today('2026-05-15'))).toBe('no-date')
    expect(goalVerdict(s[0], today('2026-09-15'))).toBe('past-due')
    const met = addContribution(s, s[0].id, { date: '2026-05-02', amount: 300 })
    expect(goalVerdict(met[0], today('2026-05-15'))).toBe('on-track')
    s = addContribution(s, s[0].id, { date: '2026-05-01', amount: 1200 })
    expect(goalVerdict(s[0], today('2026-05-15'))).toBe('complete')
  })

  it('horizonOf: dated bands to short/mid/long; dateless is null; past-due is short', () => {
    const at = today('2026-06-10')
    expect(horizonOf(withGoal({ targetDate: '2026-12-01' })[0], at)).toBe('short')
    expect(horizonOf(withGoal({ targetDate: '2028-01-01' })[0], at)).toBe('mid')
    expect(horizonOf(withGoal({ targetDate: '2030-06-01' })[0], at)).toBe('long')
    expect(horizonOf(withGoal({ targetDate: '2026-01-01' })[0], at)).toBe('short')
    expect(horizonOf(withGoal({ targetDate: null })[0], at)).toBeNull()
    expect(horizonOf(withGoal({ targetDate: null, kind: 'need' })[0], at)).toBeNull()
  })

  it('sortGoals: soonest dated first, dateless want last', () => {
    let s = addGoal([], { name: 'Later', target: 100, targetDate: '2026-12-01', kind: 'want', createdAt: T0 })
    s = addGoal(s, { name: 'Sooner', target: 100, targetDate: '2026-07-01', kind: 'want', createdAt: T0 })
    s = addGoal(s, { name: 'NoDate', target: 100, targetDate: null, kind: 'want', createdAt: T0 })
    expect(named(sortGoals(s, today('2026-05-15')))).toEqual(['Sooner', 'Later', 'NoDate'])
  })
})

describe('monthlyTarget: frozen within the month, and the "saved this month" tag', () => {
  it('holds steady within the month while monthlyNeeded shrinks', () => {
    let s = withGoal()
    expect(monthlyTarget(s[0], today('2026-05-15'))).toBe(300)
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 300 })
    expect(monthlyTarget(s[0], today('2026-05-15'))).toBe(300)
    expect(monthlyNeeded(s[0], today('2026-05-15'))).toBe(225)
  })

  it('re-paces next month off real progress', () => {
    let s = withGoal()
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 300 })
    expect(monthlyTarget(s[0], today('2026-06-15'))).toBe(300)
    let s2 = withGoal()
    s2 = addContribution(s2, s2[0].id, { date: '2026-05-10', amount: 150 })
    expect(monthlyTarget(s2[0], today('2026-06-15'))).toBe(350)
  })

  it('the opening seed counts as prior savings, not this month', () => {
    let s = withGoal({ alreadySaved: 500 })
    expect(contributedThisMonth(s[0], today('2026-05-15'))).toBe(0)
    expect(monthlyTarget(s[0], today('2026-05-15'))).toBe(175)
    s = addContribution(s, s[0].id, { date: '2026-05-20', amount: 100 })
    expect(monthlyTarget(s[0], today('2026-05-15'))).toBe(175)
  })

  it('contributedThisMonth nets withdrawals, excludes opening and prior months', () => {
    let s = withGoal({ alreadySaved: 500 })
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 200 })
    s = addContribution(s, s[0].id, { date: '2026-05-12', amount: -50 })
    expect(contributedThisMonth(s[0], today('2026-05-15'))).toBe(150)
    expect(contributedThisMonth(s[0], today('2026-06-15'))).toBe(0)
  })

  it('metMonthlyTarget flips at the target and stays met when exceeded', () => {
    let s = withGoal()
    expect(metMonthlyTarget(s[0], today('2026-05-15'))).toBe(false)
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 150 })
    expect(metMonthlyTarget(s[0], today('2026-05-15'))).toBe(false)
    s = addContribution(s, s[0].id, { date: '2026-05-11', amount: 150 })
    expect(metMonthlyTarget(s[0], today('2026-05-15'))).toBe(true)
    s = addContribution(s, s[0].id, { date: '2026-05-12', amount: 200 })
    expect(metMonthlyTarget(s[0], today('2026-05-15'))).toBe(true)
  })

  it('no target or tag for open, dateless or complete goals', () => {
    expect(monthlyTarget(withGoal({ targetDate: null })[0], today('2026-05-15'))).toBeNull()
    expect(metMonthlyTarget(withGoal({ mode: 'open', target: 0 })[0], today('2026-05-15'))).toBe(false)
    let s = withGoal()
    s = addContribution(s, s[0].id, { date: '2026-05-01', amount: 1200 })
    expect(monthlyTarget(s[0], today('2026-05-15'))).toBeNull()
  })
})

describe('open goals', () => {
  it('balance accrues, no progress, never complete', () => {
    let s = addGoal([], { name: 'General Savings', target: 0, kind: 'need', createdAt: T0 })
    expect(isOpenGoal(s[0])).toBe(true)
    expect(goalProgress(s[0])).toBe(0)
    expect(goalComplete(s[0])).toBe(false)
    expect(goalRemaining(s[0])).toBe(0)
    expect(goalVerdict(s[0], today('2026-05-15'))).toBe('open')
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 500 })
    s = addContribution(s, s[0].id, { date: '2026-06-10', amount: 9999 })
    expect(goalSaved(s[0])).toBe(10499)
    expect(goalProgress(s[0])).toBe(0)
    expect(goalComplete(s[0])).toBe(false)
  })

  it('a target of 0 reads as open (not instantly complete)', () => {
    const g = { mode: undefined as unknown as 'open', target: 0, contributions: [] }
    expect(isOpenGoal(g)).toBe(true)
    expect(goalComplete(g)).toBe(false)
  })
})

describe('timeframe band and need/want sort', () => {
  const t = today('2026-05-15')
  it('bands by months to target; dateless infers from need/want', () => {
    expect(timeframeBand({ targetDate: '2026-09-01', kind: 'want' }, t)).toBe(0)
    expect(timeframeBand({ targetDate: '2028-01-01', kind: 'want' }, t)).toBe(1)
    expect(timeframeBand({ targetDate: '2031-01-01', kind: 'want' }, t)).toBe(2)
    expect(timeframeBand({ targetDate: '2026-01-01', kind: 'want' }, t)).toBe(0)
    expect(timeframeBand({ targetDate: null, kind: 'need' }, t)).toBe(0)
    expect(timeframeBand({ targetDate: null, kind: 'want' }, t)).toBe(2)
  })

  it('a dateless need floats above a dated want', () => {
    let s = addGoal([], { name: 'Spring break', target: 500, targetDate: '2026-09-01', kind: 'want', createdAt: T0 })
    s = addGoal(s, { name: 'Emergency', target: 0, kind: 'need', createdAt: T0 })
    expect(sortGoals(s, t)[0].name).toBe('Emergency')
  })

  it('need before want within the same band', () => {
    let s = addGoal([], { name: 'Want', target: 100, targetDate: '2026-08-01', kind: 'want', createdAt: T0 })
    s = addGoal(s, { name: 'Need', target: 100, targetDate: '2026-08-15', kind: 'need', createdAt: T0 })
    expect(named(sortGoals(s, t))).toEqual(['Need', 'Want'])
  })

  it('completed goals sink below active; archived sink to the bottom', () => {
    let s = addGoal([], { name: 'Done', target: 100, targetDate: '2026-08-01', kind: 'want', createdAt: T0 })
    s = addGoal(s, { name: 'Active', target: 100, targetDate: '2026-07-01', kind: 'want', createdAt: T0 })
    s = addGoal(s, { name: 'Old', target: 100, targetDate: '2026-06-01', kind: 'want', createdAt: T0 })
    s = addContribution(s, s[0].id, { date: '2026-05-10', amount: 100 })
    s = archiveGoal(s, s[2].id, '2026-05-20T00:00:00Z')
    expect(named(sortGoals(s, t))).toEqual(['Active', 'Done', 'Old'])
  })
})

describe('manual order', () => {
  const three = () => {
    let s = addGoal([], { name: 'A', target: 100, targetDate: '2026-07-01', kind: 'want', createdAt: T0 })
    s = addGoal(s, { name: 'B', target: 100, targetDate: '2026-08-01', kind: 'want', createdAt: T0 })
    return addGoal(s, { name: 'C', target: 100, targetDate: '2026-09-01', kind: 'want', createdAt: T0 })
  }
  const idOf = (s: Goal[], name: string) => s.find((g) => g.name === name)!.id

  it('manual mode honors sortOrder and ignores dates', () => {
    let s = three()
    s = reorderGoals(s, [idOf(s, 'C'), idOf(s, 'A'), idOf(s, 'B')])
    expect(named(sortGoals(s, today('2026-05-15'), 'manual'))).toEqual(['C', 'A', 'B'])
  })

  it('manual order survives a round trip through storage', () => {
    let s = three()
    s = reorderGoals(s, [idOf(s, 'C'), idOf(s, 'B'), idOf(s, 'A')])
    const reloaded = JSON.parse(JSON.stringify(s))
    expect(named(sortGoals(reloaded, today('2026-05-15'), 'manual'))).toEqual(['C', 'B', 'A'])
  })

  it('a goal added in manual mode lands at the end', () => {
    let s = three()
    s = reorderGoals(s, [idOf(s, 'C'), idOf(s, 'B'), idOf(s, 'A')])
    s = addGoal(s, { name: 'D', target: 100, targetDate: '2026-06-01', kind: 'want', createdAt: T0 })
    expect(named(sortGoals(s, today('2026-05-15'), 'manual'))).toEqual(['C', 'B', 'A', 'D'])
  })

  it('auto mode ignores the manual order', () => {
    let s = three()
    s = reorderGoals(s, [idOf(s, 'C'), idOf(s, 'B'), idOf(s, 'A')])
    expect(named(sortGoals(s, today('2026-05-15'), 'auto'))).toEqual(['A', 'B', 'C'])
  })
})

describe('annual reset (Roth)', () => {
  it('progress counts this calendar year; the lifetime balance keeps everything', () => {
    let s = addGoal([], { name: 'Roth IRA', target: 7000, resets: 'annual', earmarksCash: false, createdAt: T0 })
    s = addContribution(s, s[0].id, { date: '2025-12-20', amount: 7000 })
    s = addContribution(s, s[0].id, { date: '2026-02-01', amount: 3500 })
    expect(goalSaved(s[0])).toBe(10500)
    expect(goalProgress(s[0], today('2026-05-15'))).toBe(0.5)
    expect(goalComplete(s[0], today('2025-12-31'))).toBe(true)
    expect(goalComplete(s[0], today('2026-05-15'))).toBe(false)
  })
})

describe('entries from tagged Plaid transactions (port drift)', () => {
  it('a tagged transfer counts like a manual contribution, not as an opening balance', () => {
    let s = withGoal({ alreadySaved: 400 })
    s = s.map((g) => ({ ...g, contributions: [...g.contributions, { id: 'tx', date: '2026-05-03', amount: 250, transactionId: 'plaid-row' }] }))
    expect(goalSaved(s[0])).toBe(650)
    expect(contributedThisMonth(s[0], today('2026-05-15'))).toBe(250)
  })
})

describe('unassignedCash', () => {
  it('subtracts earmarks held in cash, not a Roth goal, and goes negative when over-promised', () => {
    let s = withGoal({ alreadySaved: 1000 })
    s = addGoal(s, { name: 'Roth IRA', target: 7000, resets: 'annual', earmarksCash: false, alreadySaved: 3000, createdAt: T0 })
    s = addGoal(s, { name: 'Gone', target: 100, alreadySaved: 50, createdAt: T0 })
    s = archiveGoal(s, s[2].id, T0)
    expect(unassignedCash(2500, s)).toEqual({ cash: 2500, earmarked: 1000, unassigned: 1500 })
    expect(unassignedCash(800, s).unassigned).toBe(-200)
  })
})

describe('cashByAccount', () => {
  it('splits unassigned cash by account on the same rule, and the parts add back to the total', () => {
    let s = withGoal({ alreadySaved: 1000 }) // savings goal, $1,000
    s = addGoal(s, { name: 'Trip', type: 'fund', target: 500, targetDate: '2026-12-01', alreadySaved: 300, createdAt: T0 })
    s = addGoal(s, { name: 'Roth IRA', target: 7000, resets: 'annual', earmarksCash: false, alreadySaved: 3000, createdAt: T0 })
    s = addGoal(s, { name: 'Loose', target: 100, alreadySaved: 40, createdAt: T0 })
    s = s.map((g, i) => ({ ...g, accountId: i === 0 ? 'ms' : i === 1 ? 'chk' : i === 2 ? 'ms' : 'gone' }))
    const accounts = [
      { id: 'ms', name: 'Brokerage', mask: null, kind: 'brokerage', cash: 900 },
      { id: 'chk', name: 'Checking', mask: null, kind: 'checking', cash: 2000 },
    ]
    const { cards, unplaced } = cashByAccount(accounts, s)
    expect(cards.map((c) => [c.account.id, c.goals.map((g) => g.goal.name), c.earmarked, c.unassigned])).toEqual([
      ['ms', [s[0].name], 1000, -100], // over-promised; the Roth doesn't earmark cash
      ['chk', ['Trip'], 300, 1700],
    ])
    expect(unplaced.map((u) => u.goal.name)).toEqual(['Loose']) // an account that isn't a cash account any more
    const total = unassignedCash(2900, s).unassigned
    expect(round2(cards.reduce((t, c) => t + c.unassigned, 0) - unplaced.reduce((t, u) => t + u.held, 0))).toBe(total)
  })
})

describe('Reserves', () => {
  it('a savings goal at target moves to Reserves, a withdrawal sends it back to Goals, refilling returns it', () => {
    let s = withGoal({ alreadySaved: 1500 })
    s = s.map((g) => ({ ...g, target: 1500, mode: 'target' as const }))
    const ef = () => s[0]
    expect(reserveGoals(s).map((g) => g.id)).toEqual([ef().id])
    expect(savingsGoals(s, new Date(2026, 10, 20)).map((g) => g.id)).toEqual([])
    s = [{ ...ef(), contributions: [...ef().contributions, { id: 'w', date: '2026-11-20', amount: -400 }] }]
    expect(reserveGoals(s)).toEqual([])
    expect(savingsGoals(s, new Date(2026, 10, 20)).map((g) => g.id)).toEqual([ef().id])
    s = [{ ...ef(), contributions: [...ef().contributions, { id: 'r', date: '2026-12-01', amount: 400 }] }]
    expect(reserveGoals(s).map((g) => g.id)).toEqual([ef().id])
  })

  it('open goals, yearly-reset goals, funds and Invest goals never become reserves', () => {
    let s = addGoal([], { name: 'Open', alreadySaved: 900, createdAt: T0 })
    s = addGoal(s, { name: 'Roth', target: 1000, resets: 'annual', earmarksCash: false, alreadySaved: 1000, createdAt: T0 })
    s = addGoal(s, { name: 'Fund', type: 'fund', target: 100, targetDate: '2026-12-01', alreadySaved: 100, createdAt: T0 })
    s = [...s, { ...s[0], id: 'inv', name: 'Invest', type: 'invest' as const, target: 50, mode: 'target' as const }]
    expect(reserveGoals(s)).toEqual([])
    expect(savingsGoals(s, new Date(2026, 10, 20)).map((g) => g.name).sort()).toEqual(['Open', 'Roth']) // the funded fund is in Spending Funds; Invest has its own section
  })
})

describe('shortfall order', () => {
  it('covers needs, then wants, then Invest goals, and marks partial shortfalls', () => {
    let s = addGoal([], { name: 'Emergency', kind: 'need', target: 1500, alreadySaved: 1500, createdAt: T0 })
    s = addGoal(s, { name: 'Car', kind: 'want', target: 2000, alreadySaved: 1200, createdAt: T0 })
    s = [...s, { ...s[0], id: 'inv', name: 'Invest', type: 'invest' as const, kind: 'need' as const, target: 2000, contributions: [] }]
    s = s.map((g) => ({ ...g, accountId: 'ms' }))
    const card = (cash: number) => cashByAccount([{ id: 'ms', name: 'Brokerage', mask: null, kind: 'brokerage', cash }], s).cards[0]
    const short = (cash: number) => Object.fromEntries(card(cash).goals.map((x) => [x.goal.name, x.short]))
    expect(short(3000)).toEqual({ Emergency: 0, Car: 0, Invest: 1700 }) // Invest last, even marked need
    expect(short(2000)).toEqual({ Emergency: 0, Car: 700, Invest: 2000 })
    expect(short(456)).toEqual({ Emergency: 1044, Car: 1200, Invest: 2000 })
    expect(card(3000).unassigned).toBe(-1700)
  })
})

describe('a goal as of the header month (S2.5)', () => {
  const g = {
    id: 'g', name: 'Trip', type: 'savings', mode: 'target', kind: 'want', target: 1200, targetDate: '2027-04-30', resets: null,
    earmarksCash: true, sortOrder: 0, createdAt: '2026-09-01T00:00:00Z', archivedAt: null,
    contributions: [{ id: 'a', date: '2026-09-15', amount: 200 }, { id: 'b', date: '2026-10-05', amount: 125 }, { id: 'c', date: '2026-11-02', amount: 50 }],
  } as Goal

  it('judges a past month on its last day, the current month on today', () => {
    const today = new Date(2026, 10, 10, 12)
    expect(monthAsOf('2026-11', today)).toBe(today)
    expect(monthAsOf('2026-10', today).getDate()).toBe(31)
  })

  it('"this month" and the Saved-for mark use that month, ignoring later entries', () => {
    const oct = monthAsOf('2026-10', new Date(2026, 10, 10, 12))
    const then = goalAsOf(g, '2026-10')
    expect(goalSaved(then)).toBe(325)
    expect(contributedThisMonth(then, oct)).toBe(125)
    // Starting October with 200 saved, 1000 left over 7 months (Oct–Apr) is ~142.86: 125 falls short.
    expect(metMonthlyTarget(then, oct)).toBe(false)
    expect(goalSaved(g)).toBe(375) // the balance shown stays lifetime
  })
})
