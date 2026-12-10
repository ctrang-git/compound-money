// Investments on the desktop: the holdings table's rows and sorting, and how
// concentrated the portfolio is. Pure selectors over the snapshot the
// Investments screen already shows.

import { accountLabel, key, positionReturn, type Holding, type InvAccount, type Slice } from './investments'

export interface HoldingLine {
  key: string
  h: Holding
  /** Cash in an account: one line, no shares, price, basis or return. */
  cash: boolean
  name: string
  ticker: string | null
  account: string
  shares: number | null
  price: number | null
  value: number
  basis: number | null
  gain: number | null
  pct: number | null
  /** Share of the value of every row shown (cash included). */
  weight: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** One line per position, and one per account's cash, each with its weight in the rows given. */
export function holdingLines(rows: Holding[], accounts: InvAccount[]): HoldingLine[] {
  const total = rows.reduce((s, h) => s + (h.value ?? 0), 0)
  const label = new Map(accounts.map((a) => [a.id, accountLabel(a)]))
  const weight = (v: number) => (total > 0 ? v / total : 0)
  const lines: HoldingLine[] = []
  const cash = new Map<string, HoldingLine>()
  for (const h of rows) {
    const account = label.get(h.account_id) ?? ''
    if (h.is_cash) {
      const c = cash.get(h.account_id)
      if (c) { c.value = round2(c.value + (h.value ?? 0)); c.weight = weight(c.value); continue }
      const line: HoldingLine = { key: `${h.account_id}|cash`, h, cash: true, name: 'Cash', ticker: null, account, shares: null, price: null, value: round2(h.value ?? 0), basis: null, gain: null, pct: null, weight: weight(h.value ?? 0) }
      cash.set(h.account_id, line)
      lines.push(line)
      continue
    }
    const r = positionReturn(h)
    lines.push({
      key: key(h), h, cash: false, name: h.name ?? h.ticker ?? 'Unknown', ticker: h.ticker, account,
      shares: h.quantity, price: h.price, value: h.value ?? 0, basis: h.cost_basis, gain: r?.gain ?? null, pct: r?.pct ?? null, weight: weight(h.value ?? 0),
    })
  }
  return lines
}

export type SortKey = 'name' | 'account' | 'shares' | 'price' | 'value' | 'basis' | 'gain' | 'pct' | 'weight'
export interface Sort { key: SortKey; dir: 'asc' | 'desc' }

const TEXT = new Set<SortKey>(['name', 'account'])

/** The direction a column starts in: names A to Z, numbers largest first. */
export const firstDir = (k: SortKey): Sort['dir'] => (TEXT.has(k) ? 'asc' : 'desc')

/** Clicking the sorted column flips it; clicking another starts that one in its own first direction. */
export const nextSort = (cur: Sort, k: SortKey): Sort => (cur.key === k ? { key: k, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: firstDir(k) })

/** Sorted copy. Lines with nothing in the column (cash has no price, a position may have no basis) stay last either way; ties fall back to value. */
export function sortLines(lines: HoldingLine[], sort: Sort): HoldingLine[] {
  const get = (l: HoldingLine): string | number | null => (sort.key === 'name' ? (l.ticker ?? l.name).toLowerCase() : sort.key === 'account' ? l.account.toLowerCase() : l[sort.key])
  const flip = sort.dir === 'asc' ? 1 : -1
  return [...lines].sort((a, b) => {
    const x = get(a), y = get(b)
    if (x == null || y == null) return x == null && y == null ? b.value - a.value : x == null ? 1 : -1
    const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
    return c ? c * flip : b.value - a.value
  })
}

/** The top n holdings' combined share of the portfolio (cash is not a holding, but stays in the total). */
export function concentration(slices: Slice[], n = 3): { share: number; labels: string[]; of: number } {
  const held = slices.filter((s) => s.key !== 'cash')
  const top = held.slice(0, n)
  return { share: top.reduce((s, x) => s + x.pct, 0), labels: top.map((s) => s.label), of: held.length }
}
