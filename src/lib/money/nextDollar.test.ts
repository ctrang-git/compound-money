import { describe, expect, it } from 'vitest'
import { goalSaved } from './goals'
import { matchTransactions, parseBackup, planImport, type NdBackup, type PlaidRow } from './nextDollar'

// Synthetic, shaped like a schema v17 export.
const backup: NdBackup = {
  schemaVersion: 17,
  categories: [
    { name: 'Housing', icon: '🏠', hidden: true }, { name: 'Groceries', icon: '🛒' }, { name: 'Dining Out', icon: '🍽️' }, { name: 'Travel' }, { name: 'Fitness', icon: '💪' },
  ],
  defaultBudget: { Housing: 0, Groceries: 25, 'Dining Out': 175, Travel: 0, Fitness: 60 },
  monthOverrides: {
    '2026-05': { budget: { Groceries: 0, 'Dining Out': 150, Fitness: 60 } },
    '2026-06': { budget: { Groceries: 25, 'Dining Out': 150, Fitness: 60 } },
    '2026-07': { budget: { Groceries: 25, 'Dining Out': 150, Fitness: 0 } },
  },
  transactions: [
    { id: 'n1', date: '2026-07-02', payee: 'Coffee', category: 'Dining Out', amount: 6.25 },
    { id: 'n2', date: '2026-07-03', payee: 'Coffee', category: 'Dining Out', amount: 6.25 },
    { id: 'n3', date: '2026-07-05', payee: 'Frys', category: 'Groceries', amount: 41.1 },
    { id: 'n4', date: '2026-07-06', payee: 'Flight', category: 'Travel', amount: 220 },
    { id: 'n5', date: '2026-07-20', payee: 'Gone', category: 'Dining Out', amount: 12 },
  ],
  goals: [
    { id: 'g-roth', name: 'Roth IRA', type: 'savings', mode: 'target', kind: 'want', target: 7000, targetDate: null, resets: 'annual', isRoth: true, sortOrder: 1, createdAt: '2026-06-02T17:42:27.403Z', archivedAt: null, contributions: [] },
    { id: 'g-ef', name: 'Emergency Fund', type: 'savings', mode: 'target', kind: 'need', target: 1500, targetDate: null, sortOrder: 2, createdAt: '2026-06-04T21:00:20.571Z', archivedAt: null,
      contributions: [{ id: 'e1', date: '2026-06-04', amount: 1500, opening: true }, { id: 'e2', date: '2026-07-01', amount: 120.55 }, { id: 'e3', date: '2026-07-04', amount: -20.1 }] },
    { id: 'g-sem', name: 'Semester Fund', type: 'fund', mode: 'target', kind: 'need', target: 3000, targetDate: '2026-08-31', sortOrder: 3, createdAt: '2026-06-11T15:29:44.704Z', archivedAt: null,
      contributions: [{ id: 'e4', date: '2026-06-11', amount: 1000 }, { id: 'e5', date: '2026-09-02', amount: -333.33 }] },
  ],
}

const row = (id: string, date: string, amount: number, merchant_key: string, over: Partial<PlaidRow> = {}): PlaidRow =>
  ({ id, date, amount, merchant_key, plaid_category_detailed: 'FOOD_AND_DRINK_COFFEE', category_source: null, ...over })

describe('parseBackup', () => {
  it('accepts v17 and refuses anything else', () => {
    expect(parseBackup(JSON.stringify(backup)).goals).toHaveLength(3)
    expect(() => parseBackup('{')).toThrow(/valid JSON/)
    expect(() => parseBackup(JSON.stringify({ ...backup, schemaVersion: 16 }))).toThrow(/v16/)
    expect(() => parseBackup(JSON.stringify({ hello: 1 }))).toThrow(/Next Dollar backup/)
  })
})

describe('planImport', () => {
  const plaidRows = [
    row('p1', '2026-07-03', 6.25, 'blue bottle'),
    row('p2', '2026-07-04', 6.25, 'blue bottle'),
    row('p3', '2026-07-05', 41.1, 'frys', { plaid_category_detailed: 'FOOD_AND_DRINK_GROCERIES', category_source: 'user' }),
    row('p4', '2026-07-09', 220, 'united'), // 3 days off: no match
  ]
  const plan = planImport(backup, { plaidRows, existingCategories: ['fitness'], currentMonth: '2026-11' })

  it('imports used categories only, skipping ones the owner already has', () => {
    expect(plan.categories.map((c) => c.name)).toEqual(['Groceries', 'Dining Out', 'Travel'])
  })

  it('carries Next Dollar’s icons: new categories get theirs (a pin when it has none), and existing ones can fill a pin', () => {
    expect(plan.categories.map((c) => c.icon)).toEqual(['🛒', '🍽️', '📌'])
    expect(plan.icons).toContainEqual({ name: 'Fitness', icon: '💪' })
    expect(plan.icons.some((i) => i.name === 'Travel')).toBe(false)
  })

  it('budgets become limits with the month each took effect; zero is no limit', () => {
    const of = (c: string) => plan.limits.filter((l) => l.category === c).map((l) => [l.effective_month, l.amount])
    expect(of('Dining Out')).toEqual([['2026-05-01', 150], ['2026-11-01', 175]])
    expect(of('Groceries')).toEqual([['2026-06-01', 25]])
    expect(of('Fitness')).toEqual([['2026-05-01', 60], ['2026-07-01', null], ['2026-11-01', 60]])
    expect(of('Travel')).toEqual([])
  })

  it('goal balances match Next Dollar exactly (S2 gate), entries and all', () => {
    for (const g of plan.goals) {
      const nd = backup.goals!.find((x) => x.id === g.next_dollar_id)!
      expect(goalSaved({ contributions: g.entries.map((e) => ({ id: e.next_dollar_id, date: e.date, amount: e.amount })) })).toBe(g.balance)
      expect(g.entries).toHaveLength(nd.contributions!.length)
    }
    expect(plan.goals.map((g) => g.balance)).toEqual([0, 1600.45, 666.67])
    expect(plan.goals.find((g) => g.name === 'Emergency Fund')!.entries.filter((e) => e.opening)).toHaveLength(1)
  })

  it('a Roth goal keeps its annual reset and does not earmark cash', () => {
    expect(plan.goals[0]).toMatchObject({ resets: 'annual', earmarks_cash: false })
    expect(plan.goals[1].earmarks_cash).toBe(true)
    expect(plan.goals[2]).toMatchObject({ type: 'fund', target_date: '2026-08-31' })
  })

  it('matches on amount and date within 2 days, copies the category, never over a choice the owner made', () => {
    expect(plan.matches).toEqual([{ transaction_id: 'p1', category: 'Dining Out' }, { transaction_id: 'p2', category: 'Dining Out' }])
    expect(plan.unmatched).toBe(2)
  })

  it('seeds merchant rules from matches; a Plaid-map rule needs 3 consistent matches', () => {
    expect(plan.merchantRules).toEqual(expect.arrayContaining([{ match: 'blue bottle', category: 'Dining Out' }, { match: 'frys', category: 'Groceries' }]))
    expect(plan.plaidRules).toEqual([])
    const many = planImport({ ...backup, transactions: [1, 2, 3].map((d) => ({ id: `c${d}`, date: `2026-07-1${d}`, category: 'Dining Out', amount: 5 + d })) },
      { plaidRows: [1, 2, 3].map((d) => row(`q${d}`, `2026-07-1${d}`, 5 + d, `cafe ${'abc'[d - 1]}`)), existingCategories: [], currentMonth: '2026-11' })
    expect(many.plaidRules).toEqual([{ match: 'FOOD_AND_DRINK_COFFEE', category: 'Dining Out' }])
  })
})

describe('matchTransactions', () => {
  it('uses each Plaid row once and prefers the closest date', () => {
    const nd = [{ id: 'a', date: '2026-07-10', category: 'X', amount: 9.99 }, { id: 'b', date: '2026-07-11', category: 'Y', amount: 9.99 }]
    const rows = [row('r1', '2026-07-12', 9.99, 'm'), row('r2', '2026-07-10', 9.99, 'm')]
    expect(matchTransactions(nd, rows).map((p) => [p.nd.id, p.row.id])).toEqual([['a', 'r2'], ['b', 'r1']])
  })
})
