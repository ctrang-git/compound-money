// S3.6: the month's true spend, the Spending hero and Summary's Spent.
// In-limit spending + trips (net of money back from friends) + fund purchases.
// Limits maths is untouched: trips and funds never make a category red.

import { round2 } from './goals.ts'
import { countsAsSpendingBase, monthOf, monthTotals, type SpendTx } from './spending.ts'
import { tripsInMonth } from './trips.ts'

/** A purchase paid from a fund, outside the limits. Trip rows with a fund draw count under trips, not here. */
export const isFundPurchase = (t: SpendTx, spendingAccounts: Set<string>) =>
  t.from_fund && !t.trip_id && countsAsSpendingBase(t, spendingAccounts)

/** Fund purchases in a month, by the same posted/pending rule as the month's spending. */
export function fundPurchasesInMonth(txs: SpendTx[], month: string, spendingAccounts: Set<string>, currentMonth: string) {
  return round2(txs.reduce((s, t) => (
    monthOf(t.date) === month && isFundPurchase(t, spendingAccounts) && !(t.pending && month < currentMonth) ? s + t.amount : s
  ), 0))
}

export interface TrueSpend { total: number; limits: number; trips: number; funds: number }

/** November 2026: $270.97 in limits + $333.28 Nashville net + $0 funds = $604.25. */
export function trueMonthSpend(txs: SpendTx[], month: string, spendingAccounts: Set<string>, currentMonth: string): TrueSpend {
  const limits = monthTotals(txs, month, spendingAccounts, currentMonth).total
  const trips = tripsInMonth(txs, month, spendingAccounts, currentMonth)
  const funds = fundPurchasesInMonth(txs, month, spendingAccounts, currentMonth)
  return { total: round2(limits + trips + funds), limits, trips, funds }
}
