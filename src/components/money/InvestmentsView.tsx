import { useCallback, useEffect, useState } from 'react'
import { db } from '@/lib/api'
import { money, seriesThrough, wholeDollars, type Point } from '@/lib/money/accounts'
import { loadInvestments } from '@/lib/money/data'
import {
  accountLabel, allocation, avgCost, cardRows, changeFor, dayChange, key, positionReturn, positions, snapshotAt, sortAccounts, totals, valueSeries, weight,
  type Holding, type InvAccount,
} from '@/lib/money/investments'
import { useHideBalances } from '@/lib/money/hide'
import { useMoneyMonth } from '@/lib/money/month'
import { monthLabel } from '@/lib/money/spending'
import { useIsMobile } from '@/lib/useMobile'
import { useToast } from '../Toast'
import { InvestDesk } from './desktop/InvestDesk'
import { MoneySheet as Sheet } from './desktop/PlanSheet'
import { HistoryChart } from './HistoryChart'
import { errText, MHero, MHeroTiles, MLabel, MoneyPage, MSegmented, MTile, shortDate } from './ui'

const VIOLET = '#a78bfa'
/** Allocation colours, largest first; cash is always the cash blue. */
const SLICE = ['#a78bfa', '#f472b6', '#fb923c', '#4ade9b', '#efd9a0', '#38bdf8', '#e879f9', '#facc15', '#94a3b8']
const CASH = '#5b8cff'

const signed = (n: number) => `${n >= 0 ? '+' : '−'}${money(Math.abs(n))}`
const signedWhole = (n: number) => `${n >= 0 ? '+' : '−'}${wholeDollars(Math.abs(n))}`
const pctText = (p: number | null) => (p == null ? '' : `${p >= 0 ? '+' : '−'}${(Math.abs(p) * 100).toFixed(1)}%`)
const share = (p: number) => `${(p * 100).toFixed(1)}%`
const shares = (q: number) => `${q.toLocaleString('en-US', { maximumFractionDigits: 4 })} share${q === 1 ? '' : 's'}`

/** Return in $ and %: gains green, losses muted (never red), "No basis" when Plaid has none. */
function Ret({ h }: { h: Holding }) {
  const r = positionReturn(h)
  if (!r) return <span className="ui-ret none">No basis</span>
  return <span className={`ui-ret ${r.gain >= 0 ? 'up' : 'down'}`}>{signed(r.gain)}{r.pct != null ? ` · ${pctText(r.pct)}` : ''}</span>
}

interface Data { accounts: InvAccount[]; holdings: Holding[] }

/**
 * Money → Investments: value and all-time return as of the header's month, the value chart, each account's positions, allocation.
 * The desktop draws the same data as a holdings table (desktop/InvestDesk).
 */
export function InvestmentsView() {
  const mobile = useIsMobile()
  const toast = useToast()
  const { month, thisMonth } = useMoneyMonth()
  const [data, setData] = useState<Data | null>(null)
  const [filter, setFilter] = useState('all')
  const [scrub, setScrub] = useState<Point | null>(null)
  const [open, setOpen] = useState<Holding | null>(null)
  const { mask } = useHideBalances()

  const refresh = useCallback(async () => {
    try { setData(await loadInvestments(db, month)) } catch (e) { toast(`Couldn’t load investments: ${errText(e)}`, { tone: 'error' }) }
  }, [month, toast])
  useEffect(() => { void refresh() }, [refresh])

  const accounts = sortAccounts(data?.accounts ?? [])
  const ids = new Set(accounts.map((a) => a.id))
  const all = (data?.holdings ?? []).filter((h) => ids.has(h.account_id))
  const { rows, asOf, has } = snapshotAt(all, month, thisMonth)
  const history = asOf ? all.filter((h) => h.as_of <= asOf) : []
  const t = totals(rows)
  const day = has ? dayChange(rows, history) : null
  const past = month < thisMonth
  const name = monthLabel(month).split(' ')[0]
  const inFilter = (h: Holding) => filter === 'all' || h.account_id === filter
  const series = seriesThrough(valueSeries(all, inFilter), month)
  const filterName = filter === 'all' ? null : accountLabel(accounts.find((a) => a.id === filter)!)
  const slices = allocation(rows.filter(inFilter))
  let colour = 0
  const sliceColour = slices.map((s) => (s.key === 'cash' ? CASH : SLICE[colour++ % SLICE.length]))
  const emptyNote = !data ? undefined : !has ? (all.length ? `No holdings saved for ${name}. History starts ${monthLabel(all[0].as_of.slice(0, 7))}.` : 'No investment accounts linked yet.') : undefined
  const sheet = open && (
    <HoldingSheet h={open} account={accounts.find((a) => a.id === open.account_id)!} rows={rows} history={history}
      change={day?.byKey.get(key(open)) ?? null} since={day?.since ?? null} onClose={() => setOpen(null)} />
  )

  if (!mobile) {
    return (
      <InvestDesk
        loaded={!!data} has={has} past={past} name={name} emptyNote={emptyNote} accounts={accounts} rows={rows} t={t} day={day} asOf={asOf}
        filter={filter} onFilter={setFilter} filterName={filterName} series={series} slices={slices} scrub={scrub} onScrub={setScrub} onOpen={setOpen}
      >
        {sheet}
      </InvestDesk>
    )
  }

  return (
    <MoneyPage month monthMuted={!has}>
      <MHero
        muted={!has}
        hideToggle
        label={scrub ? `Investments${filterName ? ` · ${filterName}` : ''} · ${shortDate(scrub.date)}` : past ? `Investments · end of ${name}` : 'Investments'}
        value={!data ? ' ' : scrub ? mask(wholeDollars(scrub.net)) : has ? mask(wholeDollars(t.value)) : '—'}
        sub={emptyNote}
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
            <MHeroTiles tiles={[{ label: 'Invested', value: mask(wholeDollars(t.invested)) }, { label: 'Cash', value: mask(wholeDollars(t.cash)) }]} />
          </>
        )}
      </MHero>

      {has && <HistoryChart series={series} label={filterName ? `Value · ${filterName}` : 'Value'} tone={VIOLET} onScrub={setScrub} />}

      {has && accounts.map((a, i) => {
        const mine = rows.filter((h) => h.account_id === a.id)
        if (!mine.length) return null
        const at = totals(mine)
        const { positions: list, cash } = cardRows(mine)
        const change = day ? changeFor(mine, day.byKey) : null
        return (
          <section key={a.id} className="ui-section" style={{ animationDelay: `${(i + 1) * 50}ms` }}>
            <MLabel tone={VIOLET} total={mask(money(at.value))}>{accountLabel(a)}{a.mask ? ` ··${a.mask}` : ''}</MLabel>
            <div className="ui-card">
              <div className="ui-acct-head">
                <div className="ui-row-main">
                  <p className="ui-row-sub" style={{ marginTop: 0 }}>All-time return{at.excluded ? ` (excl. ${positions(at.excluded)})` : ''}</p>
                  {at.basis > 0
                    ? <p className={`ui-ret ${at.gain >= 0 ? 'up' : 'down'}`} style={{ fontSize: 15 }}>{signed(at.gain)} · {pctText(at.pct)}</p>
                    : <p className="ui-ret none" style={{ fontSize: 15 }}>No basis</p>}
                </div>
                {change != null && day && (
                  <div className="ui-row-right">
                    <p className="ui-row-sub" style={{ marginTop: 0 }}>Since {shortDate(day.since)}</p>
                    <p className={`ui-ret ${change >= 0 ? 'up' : 'down'}`} style={{ fontSize: 15 }}>{signed(change)}</p>
                  </div>
                )}
              </div>
              {list.map((h) => (
                <button key={key(h)} className="ui-row-btn" onClick={() => setOpen(h)}>
                  <MTile icon={<span style={{ fontSize: 11, fontWeight: 800 }}>{(h.ticker ?? '?').slice(0, 5)}</span>} color={VIOLET} />
                  <div className="ui-row-main">
                    <p className="ui-row-name">{h.name ?? h.ticker}</p>
                    <p className="ui-row-sub">{shares(h.quantity)}</p>
                  </div>
                  <div className="ui-row-right">
                    <span className="ui-row-amount">{mask(money(h.value))}</span>
                    <Ret h={h} />
                  </div>
                </button>
              ))}
              {cash != null && (
                <div className="ui-row">
                  <MTile icon="$" color={CASH} />
                  <div className="ui-row-main"><p className="ui-row-name">Cash</p></div>
                  <span className="ui-row-amount">{mask(money(cash))}</span>
                </div>
              )}
            </div>
          </section>
        )
      })}

      {has && slices.length > 0 && (
        <section className="ui-section">
          <MLabel tone={VIOLET}>Allocation</MLabel>
          {accounts.length > 1 && (
            <MSegmented value={filter} onChange={setFilter}
              options={[{ value: 'all', label: 'All' }, ...accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))]} />
          )}
          <div className="ui-card ui-card-pad" style={{ marginTop: 10 }}>
            <div className="ui-alloc" aria-hidden>
              {slices.map((s, j) => <div key={s.key} style={{ width: `${s.pct * 100}%`, background: sliceColour[j] }} />)}
            </div>
            <div style={{ marginTop: 10 }}>
              {slices.map((s, j) => (
                <div key={s.key} className="flex items-center gap-2.5 py-1.5">
                  <span className="ui-dot" style={{ background: sliceColour[j] }} />
                  <span className="flex-1 text-[14px] font-bold">{s.label}</span>
                  <span className="ui-row-sub" style={{ marginTop: 0 }}>{mask(money(s.value))}</span>
                  <span className="w-14 text-right text-[14px] font-extrabold tabular-nums">{share(s.pct)}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {has && asOf && <p className="ui-note">Holdings as of {shortDate(asOf)}, from your brokerage through Plaid.</p>}

      {sheet}
    </MoneyPage>
  )
}

function HoldingSheet({ h, account, rows, history, change, since, onClose }: {
  h: Holding; account: InvAccount; rows: Holding[]; history: Holding[]; change: number | null; since: string | null; onClose: () => void
}) {
  const { mask } = useHideBalances()
  const r = positionReturn(h)
  const avg = avgCost(h)
  const line = valueSeries(history, (x) => key(x) === key(h))
  const facts: { label: string; value: string; note?: string; tone?: string }[] = [
    { label: 'Shares', value: h.quantity.toLocaleString('en-US', { maximumFractionDigits: 4 }) },
    { label: 'Price', value: money(h.price), note: h.price_as_of ? `As of ${shortDate(h.price_as_of)}` : `Saved ${shortDate(h.as_of)}` },
    { label: 'Cost basis', value: h.cost_basis == null ? 'No basis' : mask(money(h.cost_basis)) },
    { label: 'Avg cost / share', value: avg == null ? '—' : money(avg) },
    { label: 'Return', value: r ? signed(r.gain) : 'No basis', note: r?.pct != null ? pctText(r.pct) : undefined, tone: r ? (r.gain >= 0 ? 'var(--good)' : 'var(--muted)') : 'var(--muted)' },
    { label: 'Day change', value: change == null ? '—' : signed(change), note: change != null && since ? `Since ${shortDate(since)}` : 'Needs two price dates', tone: change == null ? undefined : change >= 0 ? 'var(--good)' : 'var(--muted)' },
    { label: `Weight in ${accountLabel(account)}`, value: share(weight(h, rows.filter((x) => x.account_id === h.account_id))) },
    { label: 'Weight in total', value: share(weight(h, rows)) },
  ]
  return (
    <Sheet open onClose={onClose} title={h.ticker ?? 'Holding'} size="half">
      <div className="ui-sheet">
        <div className="mt-3 flex items-center gap-3">
          <MTile icon={<span style={{ fontSize: 12, fontWeight: 800 }}>{(h.ticker ?? '?').slice(0, 5)}</span>} color={VIOLET} size={50} />
          <div className="ui-row-main">
            <p className="ui-row-name" style={{ fontSize: 17 }}>{h.name ?? h.ticker}</p>
            <p className="ui-row-sub">{accountLabel(account)}{account.mask ? ` ··${account.mask}` : ''}</p>
          </div>
        </div>
        <p className="ui-sheet-value">{mask(money(h.value))}</p>
        <div className="ui-facts">
          {facts.map((f) => (
            <div key={f.label} className="ui-fact">
              <p>{f.label}</p>
              <b style={f.tone ? { color: f.tone } : undefined}>{f.value}</b>
              {f.note && <small>{f.note}</small>}
            </div>
          ))}
        </div>
        {line.length > 1 && (
          <>
            <span className="ui-label">Value</span>
            <HistoryChart series={line} tone={VIOLET} compact height={64} />
          </>
        )}
      </div>
    </Sheet>
  )
}
