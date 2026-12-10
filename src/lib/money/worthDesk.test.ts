import { describe, expect, it } from 'vitest'
import { groupAccounts, monthChange, netWorthSeries, type Account, type Snapshot } from './accounts'
import { assetAllocation, isOwed, monthMoves, topMovers } from './worthDesk'

const acct = (id: string, kind: Account['kind'], current_balance: number | null): Account => ({ id, item_id: 'i', name: id, mask: null, kind, current_balance, balance_at: null })
const snap = (account_id: string, as_of: string, current: number | null): Snapshot => ({ account_id, as_of, current })

const accounts = [acct('chk', 'checking', 1000), acct('sav', 'savings', 3000), acct('brk', 'brokerage', 6000), acct('card', 'credit', 500), acct('loan', 'other', 1500)]
const groups = groupAccounts(accounts)

describe('assetAllocation', () => {
  it('gives each asset group and account its share of assets, and measures what is owed against them', () => {
    const a = assetAllocation(groups)
    expect(a.assets).toBe(10000)
    expect(a.parts.map((p) => [p.key, p.share])).toEqual([['cash', 0.4], ['investments', 0.6]])
    expect(a.parts[0].accounts.map((x) => [x.id, x.share])).toEqual([['sav', 0.3], ['chk', 0.1]]) // largest first
    expect(a.owed).toBe(2000)
    expect(a.owedShare).toBe(0.2)
    expect(a.owedParts.map((p) => [p.key, p.share])).toEqual([['credit', 0.05], ['other', 0.15]])
  })
  it('gives an overdrawn account no share and survives having no assets', () => {
    const a = assetAllocation(groupAccounts([acct('chk', 'checking', -50), acct('sav', 'savings', 200)]))
    expect(a.assets).toBe(200)
    expect(a.parts[0].accounts.map((x) => x.share)).toEqual([1, 0])
    const none = assetAllocation(groupAccounts([acct('card', 'credit', 80)]))
    expect(none.assets).toBe(0)
    expect(none.owedShare).toBe(0)
    expect(none.parts).toEqual([])
  })
  it('knows which groups are owed', () => {
    expect(['cash', 'investments', 'credit', 'other'].map((k) => isOwed(k as 'cash'))).toEqual([false, false, true, true])
  })
})

describe('monthMoves', () => {
  const snapshots = [
    snap('chk', '2026-11-30', 900),
    snap('chk', '2026-12-01', 1000), snap('brk', '2026-12-01', 6000), snap('card', '2026-12-01', 200),
    snap('chk', '2026-12-04', 700), snap('brk', '2026-12-04', 6100), snap('card', '2026-12-04', 260),
    snap('chk', '2026-12-08', 1300), snap('brk', '2026-12-08', 6250), snap('card', '2026-12-08', 500),
  ]
  it('is each account’s last day less its first, signed for net worth, and adds up to the hero’s change', () => {
    const m = monthMoves(snapshots, groups, '2026-12')!
    expect([m.since, m.through]).toEqual(['2026-12-01', '2026-12-08'])
    expect(Object.fromEntries(m.byAccount)).toEqual({ chk: 300, brk: 250, card: -300 }) // owing 300 more counts against it
    expect(Object.fromEntries(m.byGroup)).toEqual({ cash: 300, investments: 250, credit: -300 })
    expect(m.total).toBe(250)
    expect(m.total).toBe(monthChange(netWorthSeries(snapshots, accounts), '2026-12-01'))
  })
  it('counts an account that appears mid-month as its whole balance, as the hero does', () => {
    const m = monthMoves([...snapshots, snap('sav', '2026-12-08', 3000)], groups, '2026-12')!
    expect(m.byAccount.get('sav')).toBe(3000)
    expect(m.total).toBe(monthChange(netWorthSeries([...snapshots, snap('sav', '2026-12-08', 3000)], accounts), '2026-12-01'))
  })
  it('counts only the real change of an account a sync missed on the last day (zero if unchanged)', () => {
    // brk's login failed on the 8th: its last balance is the 4th's.
    const gap = snapshots.filter((s) => !(s.account_id === 'brk' && s.as_of === '2026-12-08'))
    const m = monthMoves(gap, groups, '2026-12')!
    expect(m.byAccount.get('brk')).toBe(100)
    expect(m.total).toBe(300 + 100 - 300)
    // Unchanged before the gap: no move at all.
    const flat = [...snapshots.filter((s) => s.account_id !== 'brk'), snap('brk', '2026-12-01', 6000), snap('brk', '2026-12-04', 6000)]
    expect(monthMoves(flat, groups, '2026-12')!.byAccount.get('brk')).toBe(0)
  })
  it('starts an account missing on the month’s first day from its last earlier snapshot, even last month', () => {
    const late = [...snapshots, snap('sav', '2026-11-20', 2800), snap('sav', '2026-12-08', 3000)]
    const m = monthMoves(late, groups, '2026-12')!
    expect(m.since).toBe('2026-12-01')
    expect(m.byAccount.get('sav')).toBe(200)
    expect(m.total).toBe(250 + 200)
  })
  it('gives an owed group its real total and owed accounts with a credit no share', () => {
    const a = assetAllocation(groupAccounts([acct('chk', 'checking', -50), acct('sav', 'savings', 200), acct('c1', 'credit', 80), acct('c2', 'credit', -30)]))
    expect(a.parts[0].total).toBe(150) // the Cash card's figure, overdraft included
    expect(a.assets).toBe(200) // bars: floored at zero
    expect(a.owedParts[0].total).toBe(50)
    expect(a.owed).toBe(80)
  })
  it('is null until the month has two snapshot days, and ignores accounts not shown', () => {
    expect(monthMoves(snapshots, groups, '2026-11')).toBeNull()
    expect(monthMoves([snap('gone', '2026-12-01', 5), snap('gone', '2026-12-02', 9)], groups, '2026-12')).toBeNull()
  })
  it('lists the biggest movers first and leaves out accounts that did not move', () => {
    const m = monthMoves([...snapshots, snap('sav', '2026-12-01', 3000), snap('sav', '2026-12-08', 3000)], groups, '2026-12')!
    expect(topMovers(m, accounts).map((x) => [x.account.id, x.change])).toEqual([['chk', 300], ['card', -300], ['brk', 250]])
    expect(topMovers(m, accounts, 1)).toHaveLength(1)
  })
})
