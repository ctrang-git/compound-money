// The Net worth tab's account list: grouped, with what each group adds up to.

export interface Account {
  id: string
  item_id: string
  name: string
  mask: string | null
  kind: 'checking' | 'savings' | 'credit' | 'brokerage' | 'ira' | 'other'
  current_balance: number | null
  balance_at: string | null
}

export interface Login {
  id: string
  institution_name: string
  status: 'ok' | 'login_required' | 'error'
  error_code: string | null
  history_complete: boolean
  last_synced_at: string | null
  /** Plaid's institution logo, base64 PNG (null for banks without one, and CSV-only accounts). */
  logo?: string | null
  /** The bank's brand colour, #rrggbb. */
  primary_color?: string | null
}

export interface AccountGroup { key: 'cash' | 'credit' | 'investments' | 'other'; label: string; total: number; accounts: Account[] }

const GROUP = { checking: 'cash', savings: 'cash', credit: 'credit', brokerage: 'investments', ira: 'investments', other: 'other' } as const
const LABELS = { cash: 'Cash', credit: 'Credit cards', investments: 'Investments', other: 'Loans' } as const

/** Empty groups are dropped. A credit total is what's owed, as a positive number. */
export function groupAccounts(accounts: Account[]): AccountGroup[] {
  return (Object.keys(LABELS) as AccountGroup['key'][]).flatMap((key) => {
    const list = accounts.filter((a) => GROUP[a.kind] === key)
    if (!list.length) return []
    return [{ key, label: LABELS[key], accounts: list, total: Math.round(list.reduce((s, a) => s + (a.current_balance ?? 0), 0) * 100) / 100 }]
  })
}

/** Cash and investments, less cards and loans (Plaid's non-bank, non-card, non-investment accounts are loans). */
export function netWorth(groups: AccountGroup[]) {
  const sum = (keys: AccountGroup['key'][]) => groups.filter((g) => keys.includes(g.key)).reduce((s, g) => s + g.total, 0)
  const assets = sum(['cash', 'investments'])
  const owed = sum(['credit', 'other'])
  return { assets, owed, net: Math.round((assets - owed) * 100) / 100 }
}

const OWED = new Set(['credit', 'other'])

export interface Snapshot { account_id: string; as_of: string; current: number | null }
export interface Point { date: string; net: number }

/** Net worth per day from the daily balance snapshots of the accounts shown. */
export function netWorthSeries(snapshots: Snapshot[], accounts: Account[]): Point[] {
  const kindOf = new Map(accounts.map((a) => [a.id, a.kind]))
  const byDate = new Map<string, number>()
  for (const s of snapshots) {
    const kind = kindOf.get(s.account_id)
    if (!kind) continue
    const v = (s.current ?? 0) * (OWED.has(kind) ? -1 : 1)
    byDate.set(s.as_of, (byDate.get(s.as_of) ?? 0) + v)
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, net]) => ({ date, net: Math.round(net * 100) / 100 }))
}

/** Change since the first snapshot this month; null until there are two days to compare. */
export function monthChange(series: Point[], today: string): number | null {
  const month = series.filter((p) => p.date.slice(0, 7) === today.slice(0, 7))
  if (month.length < 2) return null
  return Math.round((month[month.length - 1].net - month[0].net) * 100) / 100
}

/** SVG points for a sparkline in a width × height box; empty under two points. */
export function sparkPoints(series: Point[], width: number, height: number): string {
  if (series.length < 2) return ''
  const vals = series.map((p) => p.net)
  const min = Math.min(...vals), max = Math.max(...vals)
  const span = max - min || 1
  return series.map((p, i) => `${Math.round((i / (series.length - 1)) * width * 10) / 10},${Math.round((height - ((p.net - min) / span) * height) * 10) / 10}`).join(' ')
}

export const wholeDollars =(n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

export const money = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' }))

export function syncedLabel(iso: string | null, now = new Date()): string {
  if (!iso) return 'Not synced yet'
  const mins = Math.round((now.getTime() - new Date(iso).getTime()) / 60000)
  if (mins < 2) return 'Synced just now'
  if (mins < 60) return `Synced ${mins} min ago`
  if (mins < 1440) return `Synced ${Math.round(mins / 60)} hr ago`
  return `Synced ${new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
}

const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
}

/**
 * Balances as of a month's end, from the daily snapshots only (nothing is rebuilt
 * from transactions). The current month uses live balances. `has` is false for a
 * past month with no snapshots, which the screen greys out.
 */
export function balancesAt(accounts: Account[], snapshots: Snapshot[], month: string, currentMonth: string): { accounts: Account[]; has: boolean } {
  if (month >= currentMonth) return { accounts, has: true }
  const end = monthEnd(month)
  const has = snapshots.some((s) => s.as_of.slice(0, 7) === month)
  const latest = new Map<string, Snapshot>()
  for (const s of snapshots) {
    if (s.as_of > end) continue
    const prev = latest.get(s.account_id)
    if (!prev || s.as_of > prev.as_of) latest.set(s.account_id, s)
  }
  return {
    has,
    accounts: accounts.map((a) => {
      const s = has ? latest.get(a.id) : undefined
      return { ...a, current_balance: s ? s.current : null, balance_at: s ? s.as_of : null }
    }),
  }
}

/** The series up to a month's end, so its trend and change stop there. */
export const seriesThrough = (series: Point[], month: string) => series.filter((p) => p.date <= monthEnd(month))
