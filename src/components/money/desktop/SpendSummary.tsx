import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { cn } from '@/lib/cn'
import { wholeDollars } from '@/lib/money/accounts'
import type { Category } from '@/lib/money/data'
import { useMoneyMonth } from '@/lib/money/month'
import { niceTicks, projectedMonthEnd } from '@/lib/money/pace'
import { isOver, monthLabel, type Limit } from '@/lib/money/spending'
import {
  averageMonthlySpend, avgCumulativeByDay, biggestMovers, categoryTrend, cumulativeSpendByDay, paceVsUsual,
  type DayPoint, type Ledger, type TrendRow,
} from '@/lib/money/summary'
import { Card, Seg } from '../../desktop/ui'
import { CategoryTrendSheet, short, signed, summaryOf, UNCATEGORIZED_ICON, useSummaryLedger, WINDOW } from '../SummaryView'
import { MBar, MTile } from '../ui'

/**
 * Spending → Summary on the desktop, for the header's month: the pace chart
 * large with the month's numbers beside it, six months of bars beside the
 * biggest movers, then every limit. The same ledger and maths as the phone's
 * Summary (`useSummaryLedger`, `summaryOf`), drawn with room.
 */
export function SpendSummary({ categories, limits, spendingAccounts, onOpenIncome }: {
  categories: Category[]; limits: Limit[]; spendingAccounts: Set<string>; onOpenIncome: () => void
}) {
  const { month, ledger, catOf, openCat, setOpenCat } = useSummaryLedger(categories, spendingAccounts)
  if (!ledger) return <p className="dk-empty">Loading…</p>

  const { name, trend, cur, spent, trips, funds, net, limited } = summaryOf(ledger, month, categories, limits, spendingAccounts)
  const cum = cumulativeSpendByDay(ledger, month)
  const usual = avgCumulativeByDay(ledger, month)
  const pace = paceVsUsual(cum, usual)
  const [y, m] = month.split('-').map(Number)
  const days = new Date(y, m, 0).getDate()
  const inLimits = cum.length ? cum[cum.length - 1].cum : 0
  const limitTotal = limited.reduce((s, r) => s + r.limit!, 0)
  const projected = projectedMonthEnd(cum, usual, days)
  const rate = cur.income > 0 ? net / cur.income : null
  const overCount = limited.filter((r) => isOver(r.spent, r.limit)).length
  const outside = [trips !== 0 && `${wholeDollars(trips)} trips`, funds !== 0 && `${wholeDollars(funds)} funds`].filter(Boolean).join(' · ')

  return (
    <div className="dk-stack">
      <div className="dk-grid dk-money-row">
        <Card
          title="Spending pace" className="col-span-12 xl:col-span-8"
          right={pace ? <span className={cn('dk-pill', pace.diff > 0 ? 'warn' : 'good')}>{wholeDollars(Math.abs(pace.diff))} {pace.diff > 0 ? 'above' : 'below'} usual</span> : undefined}
        >
          <div className="dk-money-pace-top">
            <p className="dk-money-big">{wholeDollars(inLimits)}</p>
            <p className="dk-money-pace-sub">
              {!inLimits ? `Nothing spent in ${monthLabel(month)} yet.` : pace ? `${cum.length >= days ? 'usual month' : 'usual by now'} ${wholeDollars(pace.usual)}` : 'in limits so far'}
            </p>
            <p className="dk-money-legend">
              <span><i style={{ background: 'var(--accent)' }} />{name}</span>
              {usual.length > 0 && <span><i className="dash" />Usual (last 3 months)</span>}
              {limitTotal > 0 && <span><i className="dots" />Limits</span>}
            </p>
          </div>
          {!usual.length && <p className="dk-money-pace-sub mt-1">The dashed “usual” line appears once there’s a month or two of history before this one.</p>}
          <PaceChart cum={cum} usual={usual} days={days} limit={limitTotal} month={month} />
        </Card>

        <div className="dk-money-stats col-span-12 xl:col-span-4" aria-label={`${name} in numbers`}>
          <button className="dk-stat" onClick={onOpenIncome} title="Open the month’s income">
            <p>Income ›</p><b className="ui-good">{wholeDollars(cur.income)}</b><small>Every deposit this month</small>
          </button>
          <Tile label="Spent" value={wholeDollars(spent)} sub={outside ? `incl. ${outside}` : 'All of it inside the limits'} />
          <Tile label="Net" value={<span className={net < 0 ? 'ui-over' : 'dk-money-gold'}>{signed(net)}</span>} sub="Income less spent" />
          <Tile label="Savings rate" value={rate == null ? '—' : `${Math.round(rate * 100)}%`} sub={rate == null ? 'No income yet' : 'Of income kept'} />
          {limitTotal > 0
            ? inLimits > limitTotal
              ? <Tile label="Over limits" value={<span className="ui-over">{wholeDollars(inLimits - limitTotal)}</span>} sub={`${wholeDollars(inLimits)} of ${wholeDollars(limitTotal)}`} />
              : <Tile label="Left in limits" value={wholeDollars(limitTotal - inLimits)} sub={`${wholeDollars(inLimits)} of ${wholeDollars(limitTotal)}`} />
            : <Tile label="In limits" value={wholeDollars(inLimits)} sub="No limits set" />}
          {projected != null
            ? <Tile label="On pace for" value={wholeDollars(projected)} sub="If the rest goes as usual" />
            : pace ? <Tile label="Against usual" value={<span className={pace.diff > 0 ? 'ui-warn' : 'ui-good'}>{signed(pace.diff)}</span>} sub={`Usual month ${wholeDollars(pace.usual)}`} />
            : <Tile label="On pace for" value="—" sub="Needs a month of history" />}
        </div>
      </div>

      <div className="dk-grid dk-money-row">
        <TrendCard trend={trend} month={month} className="col-span-12 lg:col-span-7" />
        <MoversCard ledger={ledger} month={month} catOf={catOf} onOpen={setOpenCat} className="col-span-12 lg:col-span-5" />
      </div>

      {limited.length > 0 && (
        <Card
          title="Spent vs limits"
          right={(
            <span className="flex items-center gap-3">
              {overCount > 0 ? <span className="dk-pill bad">{overCount} over</span> : <span className="dk-pill good">All within their limits</span>}
              <Link className="dk-link" to="/money/spending/categories">Edit limits</Link>
            </span>
          )}
        >
          <div className="dk-money-limits">
            {limited.map(({ c, spent: used, limit }) => {
              const over = isOver(used, limit)
              return (
                <div key={c.id} className="dk-money-limit">
                  <MTile icon={c.icon} color={c.color} size={30} />
                  <div className="main">
                    <div className="top">
                      <span className="name">{c.name}</span>
                      <span className="amt"><b className={over ? 'ui-over' : undefined}>{wholeDollars(used)}</b> / {wholeDollars(limit!)}</span>
                    </div>
                    <MBar pct={limit! > 0 ? used / limit! : used > 0 ? 1 : 0} color={c.color} over={over} />
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {openCat !== undefined && (
        <CategoryTrendSheet ledger={ledger} month={month} category={openCat} cat={openCat ? catOf.get(openCat) : undefined} onClose={() => setOpenCat(undefined)} />
      )}
    </div>
  )
}

const Tile = ({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) => (
  <div className="dk-stat"><p>{label}</p><b>{value}</b>{sub != null && <small>{sub}</small>}</div>
)

/**
 * Cumulative in-limit spending by day against the usual month and the limits'
 * total. Point at a day for its numbers.
 */
function PaceChart({ cum, usual, days, limit, month }: { cum: DayPoint[]; usual: DayPoint[]; days: number; limit: number; month: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const ref = usual.filter((p) => p.day <= days)
  const peak = Math.max(1, ...cum.map((p) => p.cum), ...ref.map((p) => p.cum))
  // The limits' line belongs on the chart unless it would flatten the curves against the floor.
  const showLimit = limit > 0 && limit <= peak * 2.5
  const ceiling = Math.max(peak, showLimit ? limit : 0)
  const ticks = niceTicks(ceiling)
  const top = ceiling * 1.08
  const x = (day: number) => ((day - 1) / Math.max(1, days - 1)) * 100
  const yv = (v: number) => 100 - (Math.max(0, v) / top) * 100
  const points = (ps: DayPoint[]) => ps.map((p) => `${x(p.day).toFixed(2)},${yv(p.cum).toFixed(2)}`).join(' ')
  const last = cum[cum.length - 1]
  const at = hover == null ? null : { spent: cum[hover - 1]?.cum ?? null, usual: ref.length ? ref[Math.min(hover, ref.length) - 1].cum : null }

  return (
    <div className="dk-money-chart">
      <div className="dk-money-yaxis" aria-hidden>
        {ticks.map((v) => <span key={v} style={{ top: `${yv(v)}%` }}>{wholeDollars(v)}</span>)}
      </div>
      <div
        className="dk-money-plot"
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setHover(Math.max(1, Math.min(days, Math.round(((e.clientX - r.left) / r.width) * (days - 1)) + 1)))
        }}
        onMouseLeave={() => setHover(null)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Spending pace by day">
          {ticks.map((v) => <line key={v} className="rule" x1="0" x2="100" y1={yv(v)} y2={yv(v)} vectorEffect="non-scaling-stroke" />)}
          {showLimit && <line className="limit" x1="0" x2="100" y1={yv(limit)} y2={yv(limit)} vectorEffect="non-scaling-stroke" />}
          {ref.length > 1 && <polyline className="usual" points={points(ref)} vectorEffect="non-scaling-stroke" />}
          {cum.length > 1 && (
            <>
              <polygon className="area" points={`0,100 ${points(cum)} ${x(cum.length).toFixed(2)},100`} />
              <polyline className="line" points={points(cum)} vectorEffect="non-scaling-stroke" />
            </>
          )}
          {hover != null && <line className="cursor" x1={x(hover)} x2={x(hover)} y1="0" y2="100" vectorEffect="non-scaling-stroke" />}
        </svg>
        {showLimit && <span className="dk-money-limit-tag" style={{ top: `${yv(limit)}%` }}>Limits {wholeDollars(limit)}</span>}
        {last && hover == null && <i className="dk-money-dot" style={{ left: `${x(last.day)}%`, top: `${yv(last.cum)}%` }} />}
        {hover != null && at && (
          <>
            {at.usual != null && <i className="dk-money-dot usual" style={{ left: `${x(hover)}%`, top: `${yv(at.usual)}%` }} />}
            {at.spent != null && <i className="dk-money-dot" style={{ left: `${x(hover)}%`, top: `${yv(at.spent)}%` }} />}
            <div className={cn('dk-money-tip', x(hover) > 62 && 'left')} style={{ left: `${x(hover)}%` }}>
              <p>{short(month)} {hover}</p>
              {at.spent != null && <p><i style={{ background: 'var(--accent)' }} />Spent <b>{wholeDollars(at.spent)}</b></p>}
              {at.usual != null && <p><i className="dash" />Usual <b>{wholeDollars(at.usual)}</b></p>}
            </div>
          </>
        )}
      </div>
      <div className="dk-money-xaxis" aria-hidden>
        {[...new Set([1, 8, 15, 22, days])].map((d) => <span key={d} style={{ left: `${x(d)}%` }}>{d}</span>)}
      </div>
    </div>
  )
}

/** Six months of spent and income bars with their values, average spend dashed, net under each month. A month's bars open that month. */
function TrendCard({ trend, month, className }: { trend: TrendRow[]; month: string; className?: string }) {
  const { setMonth } = useMoneyMonth()
  const avg = averageMonthlySpend(trend)
  const peak = Math.max(1, ...trend.flatMap((r) => [r.spent, r.income]))
  const ticks = niceTicks(peak)
  const top = peak * 1.14
  const h = (v: number) => `${(Math.max(0, v) / top) * 100}%`
  return (
    <Card title="Trends · 6 months" right={avg > 0 ? <span className="dk-pill">avg {wholeDollars(avg)} a month</span> : undefined} className={className}>
      <div className="dk-money-chart bars">
        <div className="dk-money-yaxis" aria-hidden>
          {ticks.map((v) => <span key={v} style={{ top: `${100 - (v / top) * 100}%` }}>{wholeDollars(v)}</span>)}
        </div>
        <div className="dk-money-plot">
          {ticks.map((v) => <i key={v} className="dk-money-gridline" style={{ bottom: h(v) }} />)}
          {avg > 0 && <i className="dk-money-gridline avg" style={{ bottom: h(avg) }} />}
          <div className="dk-money-cols">
            {trend.map((r) => {
              const on = r.monthKey === month
              return (
                <button
                  key={r.monthKey} type="button" className={cn('dk-money-col', on && 'on')} disabled={on} onClick={() => setMonth(r.monthKey)}
                  title={on ? monthLabel(r.monthKey) : `Open ${monthLabel(r.monthKey)}`}
                  aria-label={`${monthLabel(r.monthKey)}: spent ${wholeDollars(r.spent)}, income ${wholeDollars(r.income)}`}
                >
                  <span className="bar spent" style={{ height: h(r.spent) }}>{r.spent > 0 && <em>{wholeDollars(r.spent)}</em>}</span>
                  <span className="bar income" style={{ height: h(r.income) }}>{r.income > 0 && <em>{wholeDollars(r.income)}</em>}</span>
                </button>
              )
            })}
          </div>
        </div>
        <div className="dk-money-xaxis cols">
          {trend.map((r) => (
            <div key={r.monthKey} className={r.monthKey === month ? 'on' : undefined}>
              <span>{short(r.monthKey)}</span>
              <b className={r.net < 0 ? 'ui-over' : 'ui-good'}>{r.spent || r.income ? signed(r.net) : '—'}</b>
            </div>
          ))}
        </div>
      </div>
      <p className="dk-money-legend mt-3">
        <span><i style={{ background: 'var(--accent)' }} />Spent</span>
        <span><i style={{ background: 'var(--good)' }} />Income</span>
        {avg > 0 && <span><i className="dash" />Average spend</span>}
        <span>Net under each month</span>
      </p>
    </Card>
  )
}

/** The biggest category swings against last month or the 3-month average, each with its six months as a spark. Click one for its trend. */
function MoversCard({ ledger, month, catOf, onOpen, className }: { ledger: Ledger; month: string; catOf: Map<string, Category>; onOpen: (c: string | null) => void; className?: string }) {
  const [baselineMonths, setBaselineMonths] = useState<1 | 3>(1)
  const { movers, cutoffDay } = biggestMovers(ledger, month, { baselineMonths })
  const top = movers.slice(0, 6)
  const tooEarly = cutoffDay != null && cutoffDay < 3
  const base = baselineMonths === 1 ? 'last month' : '3-month average'
  return (
    <Card
      title="Biggest movers" flush className={className}
      right={<Seg value={baselineMonths === 1 ? 'one' : 'three'} onChange={(v) => setBaselineMonths(v === 'one' ? 1 : 3)} options={[{ value: 'one', label: 'Last month' }, { value: 'three', label: '3-mo avg' }]} />}
    >
      <p className="dk-money-movers-sub">{cutoffDay != null ? `Through ${short(month)} ${cutoffDay} vs the same day, ${base}` : `${short(month)} vs ${base}`}</p>
      {tooEarly ? <p className="dk-empty">Too early in the month to compare. Check back on the 3rd.</p>
        : !top.length ? <p className="dk-empty">No category changed against this baseline.</p>
        : top.map((mv) => {
          const c = mv.category ? catOf.get(mv.category) : undefined
          const months = categoryTrend(ledger, mv.category, month, WINDOW).rows
          const max = Math.max(1, ...months.map((r) => r.spent))
          return (
            <button key={mv.category ?? 'none'} className="dk-money-mover" onClick={() => onOpen(mv.category)} title="Open its six months">
              <MTile icon={c?.icon ?? UNCATEGORIZED_ICON} color={c?.color} size={30} />
              <span className="main">
                <span className="name">{c?.name ?? 'Uncategorized'}</span>
                <span className="sub">{wholeDollars(mv.baseline)} → {wholeDollars(mv.current)}</span>
              </span>
              <span className="spark" aria-hidden>
                {months.map((r) => (
                  <i key={r.monthKey} style={{ height: `${Math.max(r.spent > 0 ? 10 : 3, (Math.max(0, r.spent) / max) * 100)}%`, background: c?.color ?? 'var(--muted)', opacity: r.monthKey === month ? 1 : 0.45 }} />
                ))}
              </span>
              <b className={mv.delta > 0 ? 'ui-warn' : 'ui-good'}>{signed(mv.delta)}</b>
            </button>
          )
        })}
    </Card>
  )
}
