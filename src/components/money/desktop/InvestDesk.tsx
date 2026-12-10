// Money → Investments on the desktop: the value and its returns beside the value
// chart, then the holdings as a sortable table with the allocation (and how
// concentrated it is) beside it, and each account's returns as a second table.
// InvestmentsView loads the data and owns the filter and the holding sheet.

import { useMemo, useState, type ReactNode } from 'react'
import { money, wholeDollars, type Point } from '@/lib/money/accounts'
import { useHideBalances } from '@/lib/money/hide'
import { concentration, holdingLines, nextSort, sortLines, type HoldingLine, type Sort, type SortKey } from '@/lib/money/investDesk'
import { accountLabel, cardRows, changeFor, positions, totals, type Holding, type InvAccount, type Slice, type Totals } from '@/lib/money/investments'
import { Card, Seg } from '../../desktop/ui'
import { HistoryChart } from '../HistoryChart'
import { MoneyPage, shortDate } from '../ui'
import { DeskHero, Meter, pctText, share, signed, signedWhole } from './WorthKit'
import './plan.css'

const VIOLET = 'var(--investments)'
const CASH = 'var(--cash)'

export interface InvestProps {
  loaded: boolean
  has: boolean
  past: boolean
  name: string
  /** The hero's line when the month has nothing to show. */
  emptyNote?: string
  accounts: InvAccount[]
  /** The month's snapshot, every account. */
  rows: Holding[]
  t: Totals
  day: { change: number; since: string; byKey: Map<string, number> } | null
  asOf: string | null
  filter: string
  onFilter: (id: string) => void
  filterName: string | null
  /** Value over time and allocation, for the account picked. */
  series: Point[]
  slices: Slice[]
  scrub: Point | null
  onScrub: (p: Point | null) => void
  onOpen: (h: Holding) => void
  /** The holding sheet, when one is open. */
  children?: ReactNode
}

const COLS: { key: SortKey; label: string; num?: boolean; hide?: string }[] = [
  { key: 'name', label: 'Holding' },
  { key: 'account', label: 'Account', hide: 'c3' },
  { key: 'shares', label: 'Shares', num: true, hide: 'c2' },
  { key: 'price', label: 'Price', num: true, hide: 'c1' },
  { key: 'value', label: 'Value', num: true },
  { key: 'basis', label: 'Cost basis', num: true, hide: 'c2' },
  { key: 'gain', label: 'Gain', num: true },
  { key: 'pct', label: 'Return', num: true },
  { key: 'weight', label: 'Weight', num: true },
]

const qty = (q: number) => q.toLocaleString('en-US', { maximumFractionDigits: 4 })

export function InvestDesk(p: InvestProps) {
  const { mask } = useHideBalances()
  const { has, past, name, t, day, accounts, rows, filter } = p
  const [sort, setSort] = useState<Sort>({ key: 'value', dir: 'desc' })
  const shown = useMemo(() => rows.filter((h) => filter === 'all' || h.account_id === filter), [rows, filter])
  const lines = useMemo(() => sortLines(holdingLines(shown, accounts), sort), [shown, accounts, sort])
  const ft = totals(shown)
  const held = lines.filter((l) => !l.cash).length
  const top = concentration(p.slices, 3)
  const topKeys = new Set(p.slices.filter((s) => s.key !== 'cash').slice(0, 3).map((s) => s.key))
  const largest = p.slices.find((s) => s.key !== 'cash')
  const cashSlice = p.slices.find((s) => s.key === 'cash')
  const maxPct = Math.max(0.0001, ...p.slices.map((s) => s.pct))
  const ret = (gain: number | null) => (gain == null ? 'dk-muted' : gain >= 0 ? 'ui-good' : 'dk-muted')

  return (
    <MoneyPage wide month monthMuted={!has}>
      <div className="dk-grid items-stretch!">
        <div className="dk-stack col-span-12 lg:col-span-5 xl:col-span-4">
          <DeskHero
            muted={!has}
            eye
            fill
            label={p.scrub ? `Investments${p.filterName ? ` · ${p.filterName}` : ''} · ${shortDate(p.scrub.date)}` : past ? `Investments · end of ${name}` : 'Investments'}
            value={!p.loaded ? ' ' : p.scrub ? mask(wholeDollars(p.scrub.net)) : has ? mask(wholeDollars(t.value)) : '—'}
            sub={p.emptyNote}
          >
            {has && (
              <>
                <div className="ui-hero-chips">
                  {t.basis > 0 && (
                    <span className={`ui-hero-chip ${t.gain >= 0 ? 'up' : ''}`}>
                      {signedWhole(t.gain)} · {pctText(t.pct)} all time{t.excluded ? ` · excl. ${positions(t.excluded)}` : ''}
                    </span>
                  )}
                  {day && <span className={`ui-hero-chip ${day.change >= 0 ? 'up' : ''}`}>{signedWhole(day.change)} since {shortDate(day.since)}</span>}
                </div>
                <div className="ui-hero-tiles">
                  <div className="ui-hero-tile"><p>Invested</p><b>{mask(wholeDollars(t.invested))}</b></div>
                  <div className="ui-hero-tile"><p>Cash</p><b>{mask(wholeDollars(t.cash))}</b></div>
                  {t.basis > 0 && <div className="ui-hero-tile"><p>Cost basis</p><b>{mask(wholeDollars(t.basis))}</b></div>}
                </div>
              </>
            )}
          </DeskHero>
        </div>
        {has && (
          <div className="dk-stack col-span-12 lg:col-span-7 xl:col-span-8">
            <HistoryChart desk className="dk-money-p-fill short" series={p.series} label={p.filterName ? `Value · ${p.filterName}` : 'Value'} tone={VIOLET} onScrub={p.onScrub} />
          </div>
        )}
      </div>

      {has && (
        <div className="dk-money-p-split">
          <div className="dk-stack">
            <Card
              flush
              title={<h2 className="ui-eyebrow" style={{ color: VIOLET }}>Holdings{p.filterName ? ` · ${p.filterName}` : ''}</h2>}
              right={accounts.length > 1 && (
                <Seg value={filter} onChange={p.onFilter}
                  options={[{ value: 'all', label: 'All' }, ...accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))]} />
              )}
            >
              <div className="dk-money-p-holdings">
                <table className="dk-table dk-money-p-table">
                  <thead>
                    <tr>
                      {COLS.map((c) => {
                        const on = sort.key === c.key
                        return (
                          <th key={c.key} className={`sort${c.num ? ' num' : ''}${c.hide ? ` ${c.hide}` : ''}`} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                            <button onClick={() => setSort(nextSort(sort, c.key))} title={`Sort by ${c.label.toLowerCase()}`} className={on ? 'on' : undefined}>
                              {c.label}<span aria-hidden>{on ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                            </button>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => <HoldingRow key={l.key} l={l} mask={mask} onOpen={p.onOpen} />)}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="strong">Total<small>{positions(held)}{cashSlice ? ' and cash' : ''}</small></td>
                      <td className="c3" />
                      <td className="c2" />
                      <td className="c1" />
                      <td className="num strong">{mask(money(ft.value))}</td>
                      <td className="num c2">{ft.basis > 0 ? mask(money(ft.basis)) : '—'}</td>
                      <td className={`num strong ${ft.basis > 0 ? ret(ft.gain) : 'dk-muted'}`}>{ft.basis > 0 ? signed(ft.gain) : '—'}</td>
                      <td className={`num strong ${ft.basis > 0 ? ret(ft.gain) : 'dk-muted'}`}>{ft.basis > 0 ? pctText(ft.pct) : '—'}</td>
                      <td className="num">100%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {ft.excluded > 0 && <p className="dk-money-p-foot">Return leaves out {positions(ft.excluded)} with no cost basis.</p>}
            </Card>

            <Card flush title={<h2 className="ui-eyebrow" style={{ color: VIOLET }}>By account</h2>}
              right={day && <span className="dk-muted text-[12px]">Change since {shortDate(day.since)}</span>}>
              <div className="dk-money-p-holdings">
                <table className="dk-table dk-money-p-table">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th className="num c2">Positions</th>
                      <th className="num">Value</th>
                      <th className="num">Cash</th>
                      <th className="num">All-time gain</th>
                      <th className="num">Return</th>
                      <th className="num c1">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((a) => {
                      const mine = rows.filter((h) => h.account_id === a.id)
                      if (!mine.length) return null
                      const at = totals(mine)
                      const { positions: list, cash } = cardRows(mine)
                      const change = day ? changeFor(mine, day.byKey) : null
                      const on = filter === a.id
                      return (
                        <tr key={a.id} className={`click${on ? ' on' : ''}`} tabIndex={0} title={on ? 'Show every account' : `Show only ${accountLabel(a)}`}
                          onClick={() => p.onFilter(on ? 'all' : a.id)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onFilter(on ? 'all' : a.id) } }}>
                          <td><span className="dk-money-p-tk">{accountLabel(a)}{a.mask ? <i> ··{a.mask}</i> : null}</span><small>{a.name}</small></td>
                          <td className="num c2">{list.length}</td>
                          <td className="num strong">{mask(money(at.value))}</td>
                          <td className="num">{cash != null ? mask(money(cash)) : '—'}</td>
                          <td className={`num ${at.basis > 0 ? ret(at.gain) : 'dk-muted'}`}>{at.basis > 0 ? signed(at.gain) : 'No basis'}{at.excluded > 0 && <small>excl. {positions(at.excluded)}</small>}</td>
                          <td className={`num ${at.basis > 0 ? ret(at.gain) : 'dk-muted'}`}>{at.basis > 0 ? pctText(at.pct) : '—'}</td>
                          <td className={`num c1 ${ret(change)}`}>{change != null ? signed(change) : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <div className="dk-stack">
            {p.slices.length > 0 && (
              <Card title={<h2 className="ui-eyebrow" style={{ color: VIOLET }}>Allocation{p.filterName ? ` · ${p.filterName}` : ''}</h2>}>
                <div className="dk-money-p-allocbody"><div className="dk-money-p-allocgrid">
                <div className="dk-money-p-callouts">
                  <div className="wide">
                    <p>Top {Math.min(3, top.of)} holding{Math.min(3, top.of) === 1 ? '' : 's'}</p>
                    <b>{share(top.share)}</b>
                    <small>{top.labels.join(', ') || 'No positions'}</small>
                  </div>
                  <div>
                    <p>Largest</p>
                    <b>{largest ? share(largest.pct) : '—'}</b>
                    <small>{largest?.label ?? 'No positions'}</small>
                  </div>
                  <div>
                    <p>Cash to invest</p>
                    <b>{cashSlice ? mask(wholeDollars(cashSlice.value)) : '$0'}</b>
                    <small>{share(cashSlice?.pct ?? 0)} of the total</small>
                  </div>
                </div>
                <div className="dk-money-p-bars">
                  {p.slices.map((s) => {
                    const cash = s.key === 'cash'
                    const inTop = topKeys.has(s.key)
                    return (
                      <div key={s.key} className={inTop ? 'top' : undefined} title={`${s.label} · ${share(s.pct)}`}>
                        <span>{s.label}</span>
                        <Meter pct={s.pct / maxPct} color={cash ? CASH : VIOLET} className={!cash && !inTop ? 'rest' : undefined} />
                        <b>{share(s.pct)}</b>
                        <small>{mask(wholeDollars(s.value))}</small>
                      </div>
                    )
                  })}
                </div>
                </div></div>
              </Card>
            )}
            {p.asOf && <p className="dk-money-p-note">Holdings as of {shortDate(p.asOf)}, from your brokerage through Plaid.</p>}
          </div>
        </div>
      )}

      {p.children}
    </MoneyPage>
  )
}

function HoldingRow({ l, mask, onOpen }: { l: HoldingLine; mask: (s: string) => string; onOpen: (h: Holding) => void }) {
  const tone = l.gain == null ? 'dk-muted' : l.gain >= 0 ? 'ui-good' : 'dk-muted'
  const open = l.cash ? undefined : () => onOpen(l.h)
  return (
    <tr className={open ? 'click' : undefined} tabIndex={open ? 0 : undefined} onClick={open}
      onKeyDown={open ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } } : undefined}>
      <td className="name">
        <span className="dk-money-p-tk" style={l.cash ? { color: CASH } : undefined}>{l.cash ? 'Cash' : l.ticker ?? l.name}</span>
        <small>{l.cash ? 'Not invested' : l.ticker ? l.name : ''}</small>
      </td>
      <td className="c3 dk-muted">{l.account}</td>
      <td className="num c2">{l.shares != null ? qty(l.shares) : '—'}</td>
      <td className="num c1" title={l.h.price_as_of && !l.cash ? `As of ${shortDate(l.h.price_as_of)}` : undefined}>{l.price != null && !l.cash ? money(l.price) : '—'}</td>
      <td className="num strong">{mask(money(l.value))}</td>
      <td className="num c2">{l.cash ? '—' : l.basis == null ? <span className="dk-muted">No basis</span> : mask(money(l.basis))}</td>
      <td className={`num ${tone}`}>{l.gain != null ? signed(l.gain) : '—'}</td>
      <td className={`num ${tone}`}>{l.pct != null ? pctText(l.pct) : '—'}</td>
      <td className="num">
        <span className="dk-money-p-weight">{share(l.weight)}<Meter pct={l.weight} color={l.cash ? CASH : VIOLET} /></span>
      </td>
    </tr>
  )
}
