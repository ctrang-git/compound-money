// What a category usually takes, for the desktop Categories editor: a guide
// beside each limit. Pure: reads the Summary's ledger.

import { round2 } from './goals'
import { categorySpendForMonth, recentMonthKeys, type Ledger } from './summary'

/**
 * Each category's average monthly spending over the `k` months before `month`
 * (key null = uncategorized). Only months the ledger has any spending in count
 * as months, so a short history isn't watered down; a category that skipped
 * one of them still divides by all of them. Empty without history.
 */
export function usualByCategory(l: Ledger, month: string, k = 3): Map<string | null, number> {
  const months = recentMonthKeys(month, k + 1).slice(0, k)
    .map((mk) => categorySpendForMonth(l, mk))
    .filter((m) => [...m.values()].some((v) => v > 0))
  const out = new Map<string | null, number>()
  for (const m of months) for (const [c, v] of m) out.set(c, (out.get(c) ?? 0) + v)
  for (const [c, v] of out) out.set(c, round2(v / months.length))
  return out
}
