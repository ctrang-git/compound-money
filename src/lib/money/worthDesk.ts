// Net worth on the desktop: how the assets split by group and account (the
// allocation strip), and which accounts moved the month's change. Pure; reads
// only what the Net worth screen already loads.

import type { Account, AccountGroup, Snapshot } from './accounts'

export type GroupKey = AccountGroup['key']

/** Group colours (Midnight's), as hex so tiles can tint with them. The theme's --cash … --other hold the same values. */
export const GROUP_HEX: Record<GroupKey, string> = { cash: '#5b8cff', investments: '#a78bfa', credit: '#f472b6', other: '#fb923c' }

/** Cards and loans: what a group holds is owed, not owned. */
export const isOwed = (key: GroupKey) => key === 'credit' || key === 'other'

const round2 = (n: number) => Math.round(n * 100) / 100

export interface AllocPart {
  key: GroupKey
  label: string
  /** The group's real total, as its group card shows it (an overdrawn account or a card in credit included). */
  total: number
  /** Share of total assets (0–1), from balances floored at zero. For an owed group: what it owes against the assets. */
  share: number
  accounts: { id: string; name: string; value: number; share: number }[]
}

/**
 * The allocation strip: each asset group's share of assets (and each account's inside it),
 * then what is owed measured against those same assets. A negative balance (an overdrawn
 * account, a card in credit) holds no share; `assets`, `owed` and the shares use balances
 * floored at zero (for the bars), while each part's `total` is the group's real total.
 */
export function assetAllocation(groups: AccountGroup[]): { assets: number; owed: number; owedShare: number; parts: AllocPart[]; owedParts: AllocPart[] } {
  const pos = (n: number | null) => Math.max(0, n ?? 0)
  const assets = round2(groups.filter((g) => !isOwed(g.key)).reduce((s, g) => s + g.accounts.reduce((t, a) => t + pos(a.current_balance), 0), 0))
  const share = (v: number) => (assets > 0 ? v / assets : 0)
  const part = (g: AccountGroup): AllocPart => {
    const accounts = g.accounts
      .map((a) => ({ id: a.id, name: a.name, value: pos(a.current_balance), share: share(pos(a.current_balance)) }))
      .sort((a, b) => b.value - a.value)
    const floored = round2(accounts.reduce((s, a) => s + a.value, 0))
    return { key: g.key, label: g.label, total: g.total, share: share(floored), accounts }
  }
  const parts = groups.filter((g) => !isOwed(g.key)).map(part)
  const owedParts = groups.filter((g) => isOwed(g.key)).map(part)
  const owed = round2(groups.filter((g) => isOwed(g.key)).reduce((s, g) => s + g.accounts.reduce((t, a) => t + pos(a.current_balance), 0), 0))
  return { assets, owed, owedShare: share(owed), parts, owedParts }
}

export interface Moves {
  /** The first and last days compared (the month's first and latest snapshot). */
  since: string
  through: string
  /** Each account's effect on net worth over those days: a card balance going up counts as negative. */
  byAccount: Map<string, number>
  byGroup: Map<GroupKey, number>
  total: number
}

/**
 * What moved net worth in a month, by account: its balance at the month's latest
 * snapshot day less its balance at the first, signed for net worth. Each balance is
 * the account's latest snapshot on or before that day (earlier months included), so an
 * account a sync missed on either day counts only its real change, not its whole
 * balance. An account with nothing on or before the first day (newly linked) counts its
 * whole balance. With no gaps this equals the hero's monthChange over netWorthSeries;
 * the desktop hero shows this total so the two always agree. Null until the month has
 * two snapshot days.
 */
export function monthMoves(snapshots: Snapshot[], groups: AccountGroup[], month: string): Moves | null {
  const groupOf = new Map<string, GroupKey>()
  for (const g of groups) for (const a of g.accounts) groupOf.set(a.id, g.key)
  const known = snapshots.filter((s) => groupOf.has(s.account_id))
  const days = [...new Set(known.filter((s) => s.as_of.slice(0, 7) === month).map((s) => s.as_of))].sort()
  if (days.length < 2) return null
  const since = days[0], through = days[days.length - 1]
  // Per account: its latest snapshot on or before each of the two days.
  const at = (day: string) => {
    const latest = new Map<string, Snapshot>()
    for (const s of known) {
      if (s.as_of > day) continue
      const prev = latest.get(s.account_id)
      if (!prev || s.as_of > prev.as_of) latest.set(s.account_id, s)
    }
    return latest
  }
  const start = at(since), end = at(through)
  const byAccount = new Map<string, number>()
  for (const id of new Set([...start.keys(), ...end.keys()])) {
    const sign = isOwed(groupOf.get(id)!) ? -1 : 1
    byAccount.set(id, sign * ((end.get(id)?.current ?? 0) - (start.get(id)?.current ?? 0)))
  }
  const byGroup = new Map<GroupKey, number>()
  let total = 0
  for (const [id, v] of byAccount) {
    const r = round2(v)
    byAccount.set(id, r)
    byGroup.set(groupOf.get(id)!, round2((byGroup.get(groupOf.get(id)!) ?? 0) + r))
    total += r
  }
  return { since, through, byAccount, byGroup, total: round2(total) }
}

/** The accounts that moved most, biggest first; accounts that didn't move are left out. */
export function topMovers(moves: Moves, accounts: Account[], n = 4): { account: Account; change: number }[] {
  return accounts
    .map((account) => ({ account, change: moves.byAccount.get(account.id) ?? 0 }))
    .filter((m) => Math.abs(m.change) >= 0.005)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, n)
}
