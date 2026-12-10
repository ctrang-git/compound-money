// Money's reads and writes, by name. Each export has the same signature as its
// server/ops.ts counterpart (whose first argument is the database); calling it here
// runs that operation on the server through /api/money. Screens keep calling
// loadSpending(db, month) exactly as they did in Compound.

import { api } from '../api'
import type * as Ops from '../../../server/ops'

export type { Card, Category, SpendAccount, Txn, GoalInput, TripInput, CsvImportResult, Liability } from '../../../server/ops'
export { lastDay } from '../../../shared/money/load.ts'

type Proxy<F> = F extends (db: infer D, ...args: infer A) => infer R ? (db: D, ...args: A) => Promise<Awaited<R>> : never

function op<K extends keyof typeof Ops>(name: K): Proxy<(typeof Ops)[K]> {
  return (async (_db: unknown, ...args: unknown[]) => (await api<{ data: unknown }>('/api/money', { fn: name, args })).data) as unknown as Proxy<(typeof Ops)[K]>
}

export const loadCategories = op('loadCategories')
export const loadSpending = op('loadSpending')
export const loadRange = op('loadRange')
export const loadGoals = op('loadGoals')
export const loadHoldingsSince = op('loadHoldingsSince')
export const loadCash = op('loadCash')
export const loadCards = op('loadCards')
export const loadNetWorthAccounts = op('loadNetWorthAccounts')
export const loadSnapshots = op('loadSnapshots')
export const loadInvestments = op('loadInvestments')
export const loadTrips = op('loadTrips')
export const loadTripTxns = op('loadTripTxns')
export const loadTxnsBetween = op('loadTxnsBetween')
export const loadSpendingAccountIds = op('loadSpendingAccountIds')
export const loadAllTripTxns = op('loadAllTripTxns')
export const loadLogins = op('loadLogins')
export const loadLiabilities = op('loadLiabilities')
export const recategorize = op('recategorize')
export const setTransfer = op('setTransfer')
export const tagTransaction = op('tagTransaction')
export const setIncludeInSpending = op('setIncludeInSpending')
export const setCardPaidFrom = op('setCardPaidFrom')
export const addCategory = op('addCategory')
export const updateCategory = op('updateCategory')
export const deleteCategory = op('deleteCategory')
export const setLimit = op('setLimit')
export const setIncomeBudget = op('setIncomeBudget')
export const createGoal = op('createGoal')
export const saveGoal = op('saveGoal')
export const archiveGoal = op('archiveGoal')
export const deleteGoal = op('deleteGoal')
export const addEntry = op('addEntry')
export const deleteEntry = op('deleteEntry')
export const plaidStart = op('plaidStart')
export const importCsvRows = op('importCsvRows')
export const loadTxnPage = op('loadTxnPage')
export const loadTxn = op('loadTxn')
export const createTrip = op('createTrip')
export const saveTrip = op('saveTrip')
export const deleteTrip = op('deleteTrip')
export const tagTrip = op('tagTrip')
export const closeTrip = op('closeTrip')

/** Runs the categorizer now (after new categories or an import), instead of waiting for the next sync. */
export const categorizeNow = async (_db: unknown) =>
  (await api<{ data: { looked: number; rule: number; plaid: number; llm: number; review: number; transfers: number } }>('/api/money', { fn: 'categorizeNow', args: [] })).data
