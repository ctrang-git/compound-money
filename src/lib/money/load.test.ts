import { describe, expect, it } from 'vitest'
import * as L from '../../../shared/money/load.ts'

// A fake client that records every query's calls and returns no rows. Claude's money tools
// read with the service role, which skips row-level security, so the user filter must be on
// every query the shared loaders make.
function fakeDb() {
  const queries: { table: string; calls: [string, unknown[]][] }[] = []
  const db = {
    from(table: string) {
      const q = { table, calls: [] as [string, unknown[]][] }
      queries.push(q)
      const builder: Record<string, unknown> = new Proxy({}, {
        get(_, prop: string) {
          if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
          return (...args: unknown[]) => { q.calls.push([prop, args]); return builder }
        },
      })
      return builder
    },
  }
  return { db, queries }
}

const OWNER = 'user-1'
const calls: [string, (db: L.Db) => Promise<unknown>][] = [
  ['loadCategories', (db) => L.loadCategories(db, OWNER)],
  ['loadSpending', (db) => L.loadSpending(db, OWNER, '2026-11')],
  ['loadRange', (db) => L.loadRange(db, OWNER, '2026-09', '2026-11')],
  ['loadGoals', (db) => L.loadGoals(db, OWNER)],
  ['loadHoldingsSince', (db) => L.loadHoldingsSince(db, OWNER, ['a'], '2026-11-01')],
  ['loadCash', (db) => L.loadCash(db, OWNER)],
  ['loadCards', (db) => L.loadCards(db, OWNER)],
  ['loadNetWorthAccounts', (db) => L.loadNetWorthAccounts(db, OWNER)],
  ['loadSnapshots', (db) => L.loadSnapshots(db, OWNER, '2026-11')],
  ['loadInvestments', (db) => L.loadInvestments(db, OWNER, '2026-11')],
  ['loadTrips', (db) => L.loadTrips(db, OWNER)],
  ['loadTripTxns', (db) => L.loadTripTxns(db, OWNER, 't')],
  ['loadTxnsBetween', (db) => L.loadTxnsBetween(db, OWNER, '2026-11-01', '2026-11-30')],
  ['loadSpendingAccountIds', (db) => L.loadSpendingAccountIds(db, OWNER)],
  ['loadAllTripTxns', (db) => L.loadAllTripTxns(db, OWNER)],
  ['loadAccounts', (db) => L.loadAccounts(db, OWNER)],
  ['loadLogins', (db) => L.loadLogins(db, OWNER)],
  ['loadTxnsByIds', (db) => L.loadTxnsByIds(db, OWNER, ['a'])],
  ['loadRuleTargets', (db) => L.loadRuleTargets(db, OWNER, 'publix')],
]

describe('shared money loaders', () => {
  it('covers every exported loader', () => {
    const exported = Object.keys(L).filter((k) => k.startsWith('load')).sort()
    expect(calls.map(([n]) => n).sort()).toEqual(exported)
  })

  it.each(calls)('%s filters every query on user_id', async (_, run) => {
    const { db, queries } = fakeDb()
    await run(db)
    expect(queries.length).toBeGreaterThan(0)
    for (const q of queries) expect(q.calls, q.table).toContainEqual(['eq', ['user_id', OWNER]])
  })
})
