import { describe, expect, it } from 'vitest'
import { balancesAt, groupAccounts, monthChange, netWorth, netWorthSeries, seriesThrough, sparkPoints, syncedLabel, type Account, type Snapshot } from './accounts'

const acct = (id: string, kind: Account['kind'], current_balance: number | null): Account => ({ id, item_id: 'i', name: id, mask: null, kind, current_balance, balance_at: null })

describe('groupAccounts', () => {
  it('groups in display order and totals each group', () => {
    const g = groupAccounts([acct('roth', 'ira', 36000.5), acct('card', 'credit', 120), acct('chk', 'checking', 900.1), acct('cu', 'checking', 50), acct('tax', 'brokerage', 50000)])
    expect(g.map((x) => x.key)).toEqual(['cash', 'credit', 'investments'])
    expect(g[0].total).toBe(950.1)
    expect(g[1].total).toBe(120)
    expect(g[2].total).toBe(86000.5)
  })
  it('treats an unknown balance as zero in the total', () => {
    expect(groupAccounts([acct('a', 'checking', null), acct('b', 'checking', 5)])[0].total).toBe(5)
  })
  it('drops empty groups', () => {
    expect(groupAccounts([])).toEqual([])
  })
})

describe('netWorth', () => {
  it('subtracts cards and loans from cash and investments', () => {
    const w = netWorth(groupAccounts([acct('chk', 'checking', 1000), acct('roth', 'ira', 500.5), acct('card', 'credit', 200), acct('loan', 'other', 100)]))
    expect(w).toEqual({ assets: 1500.5, owed: 300, net: 1200.5 })
  })
  it('is zero with no accounts', () => {
    expect(netWorth([]).net).toBe(0)
  })
})

describe('net worth history', () => {
  const accounts = [acct('chk', 'checking', 0), acct('card', 'credit', 0)]
  const snaps = [
    { account_id: 'chk', as_of: '2026-10-31', current: 900 }, { account_id: 'card', as_of: '2026-10-31', current: 100 },
    { account_id: 'chk', as_of: '2026-11-01', current: 1000 }, { account_id: 'card', as_of: '2026-11-01', current: 200 },
    { account_id: 'chk', as_of: '2026-11-09', current: 1500 }, { account_id: 'card', as_of: '2026-11-09', current: 150 },
    { account_id: 'gone', as_of: '2026-11-09', current: 9999 },
  ]
  const series = netWorthSeries(snaps, accounts)
  it('nets cards against cash per day, in date order, ignoring hidden accounts', () => {
    expect(series).toEqual([{ date: '2026-10-31', net: 800 }, { date: '2026-11-01', net: 800 }, { date: '2026-11-09', net: 1350 }])
  })
  it('measures the month from its first snapshot', () => {
    expect(monthChange(series, '2026-11-09')).toBe(550)
  })
  it('has no change with a single day', () => {
    expect(monthChange(series.slice(2), '2026-11-09')).toBeNull()
  })
  it('draws nothing under two points and spans the box otherwise', () => {
    expect(sparkPoints(series.slice(0, 1), 100, 50)).toBe('')
    expect(sparkPoints(series, 100, 50)).toBe('0,50 50,50 100,0')
  })
})

describe('syncedLabel', () => {
  const now = new Date('2026-11-09T20:00:00Z')
  it('says when it last synced', () => {
    expect(syncedLabel(null, now)).toBe('Not synced yet')
    expect(syncedLabel('2026-11-09T19:59:30Z', now)).toBe('Synced just now')
    expect(syncedLabel('2026-11-09T19:30:00Z', now)).toBe('Synced 30 min ago')
    expect(syncedLabel('2026-11-09T15:00:00Z', now)).toBe('Synced 5 hr ago')
  })
})

describe('balancesAt (Net worth for the header month)', () => {
  const accts: Account[] = [
    { id: 'chk', item_id: 'i', name: 'Checking', mask: null, kind: 'checking', current_balance: 900, balance_at: null },
    { id: 'card', item_id: 'i', name: 'Card', mask: null, kind: 'credit', current_balance: 300, balance_at: null },
  ]
  const snaps: Snapshot[] = [
    { account_id: 'chk', as_of: '2026-11-09', current: 1000 },
    { account_id: 'card', as_of: '2026-11-09', current: 200 },
    { account_id: 'chk', as_of: '2026-11-30', current: 1200 },
    { account_id: 'card', as_of: '2026-12-02', current: 999 },
  ]

  it('the current month uses live balances', () => {
    expect(balancesAt(accts, snaps, '2026-12', '2026-12').accounts[0].current_balance).toBe(900)
  })

  it('a past month uses each account’s last snapshot on or before its end', () => {
    const { accounts, has } = balancesAt(accts, snaps, '2026-11', '2026-12')
    expect(has).toBe(true)
    expect(accounts.map((a) => a.current_balance)).toEqual([1200, 200])
    expect(netWorth(groupAccounts(accounts)).net).toBe(1000)
  })

  it('a month with no snapshots has nothing to show (greyed out), never a rebuilt number', () => {
    const { accounts, has } = balancesAt(accts, snaps, '2026-10', '2026-12')
    expect(has).toBe(false)
    expect(accounts.every((a) => a.current_balance == null)).toBe(true)
  })

  it('the trend stops at the month’s end', () => {
    expect(seriesThrough([{ date: '2026-11-30', net: 1 }, { date: '2026-12-01', net: 2 }], '2026-11')).toHaveLength(1)
  })
})
