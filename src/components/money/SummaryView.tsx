import { useEffect, useMemo, useState } from 'react'
import { db } from '@/lib/api'
import { money, wholeDollars } from '@/lib/money/accounts'
import { loadRange, type Category } from '@/lib/money/data'
import { round2 } from '@/lib/money/goals'
import { useMoneyMonth } from '@/lib/money/month'
import { isOver, limitFor, monthLabel, shiftMonth, type Limit } from '@/lib/money/spending'
import {
  averageMonthlySpend, avgCumulativeByDay, biggestMovers, categoryTrend, cumulativeSpendByDay, monthlyTrend, paceVsUsual, spendingFor,
  type DayPoint, type Ledger, type TrendRow,
} from '@/lib/money/summary'
import { trueMonthSpend } from '@/lib/money/trueSpend'
import { useIsMobile } from '@/lib/useMobile'
import { BottomSheet, SheetClose, SheetHeaderRow } from '../BottomSheet'
import { Sheet } from '../Sheet'
import { useToast } from '../Toast'
import { errText, MBar, MLabel, MTile, SHEET } from './ui'

export const WINDOW = 6
const monthKeyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
export const UNCATEGORIZED_ICON = '❔'
export const short = (mk: string) => monthLabel(mk).slice(0, 3)
export const signed = (n: number) => `${n < 0 ? '−' : '+'}${wholeDollars(Math.abs(n))}`

/** The Summary's rows for the header's month (six months, loaded once per month), shared by the phone's cards and the desktop's. */
export function useSummaryLedger(categories: Category[], spendingAccounts: Set<string>) {
  const toast = useToast()
  const { month } = useMoneyMonth()
  const [txs, setTxs] = useState<Ledger['txs'] | null>(null)
  const [openCat, setOpenCat] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    let live = true
    setTxs(null)
    loadRange(db, shiftMonth(month, -(WINDOW - 1)), month)
      .then((r) => { if (live) setTxs(r) })
      .catch((e) => toast(`Couldn’t load the summary: ${errText(e)}`, { tone: 'error' }))
    return () => { live = false }
  }, [month, toast])

  const ledger = useMemo<Ledger | null>(() => (txs ? { txs, spendingAccounts, today: new Date() } : null), [txs, spendingAccounts])
  const catOf = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])
  return { month, ledger, catOf, openCat, setOpenCat }
}

/** What the Summary's cards read off the ledger for one month. */
export function summaryOf(ledger: Ledger, month: string, categories: Category[], limits: Limit[], spendingAccounts: Set<string>) {
  const name = monthLabel(month).split(' ')[0]
  const trend = monthlyTrend(ledger, month, WINDOW)
  const cur = trend[trend.length - 1]
  // Trips and fund purchases stay out of pace, trends and movers (habits), but the money did leave:
  // Spent and Net include them, so Spent equals the Categories hero.
  const { total: spent, trips, funds } = trueMonthSpend(ledger.txs, month, spendingAccounts, monthKeyOf(ledger.today))
  const net = round2(cur.income - spent)
  const visible = categories.filter((c) => !c.hidden)
  const byCat = new Map<string | null, number>()
  for (const t of spendingFor(ledger, month)) byCat.set(t.category_id, round2((byCat.get(t.category_id) ?? 0) + t.amount))
  const limited = visible.map((c) => ({ c, spent: byCat.get(c.id) ?? 0, limit: limitFor(limits, c.id, month) })).filter((r) => r.limit != null)
  return { name, trend, cur, spent, trips, funds, net, limited }
}

/**
 * Spending → Summary for the header's month: pace against the usual, income and
 * net, spent against limits, then six-month trends and the biggest movers.
 * Spending here is exactly what the Categories cards count.
 */
export function SummaryView({ categories, limits, spendingAccounts, onOpenIncome }: {
  categories: Category[]; limits: Limit[]; spendingAccounts: Set<string>; onOpenIncome: () => void
}) {
  const { month, ledger, catOf, openCat, setOpenCat } = useSummaryLedger(categories, spendingAccounts)
  if (!ledger) return <p className="ui-note">Loading…</p>

  const { name, trend, cur, spent, trips, funds, net, limited } = summaryOf(ledger, month, categories, limits, spendingAccounts)

  return (
    <div className="ui-summary">
      <PaceCard ledger={ledger} month={month} />

      <section className="ui-section">
        <MLabel tone="var(--good)">Income and net · {name}</MLabel>
        <div className="ui-stats">
          <button className="ui-stat" onClick={onOpenIncome}><p>Income ›</p><b className="ui-good">{wholeDollars(cur.income)}</b></button>
          <div className="ui-stat"><p>Spent</p><b>{wholeDollars(spent)}</b>{(trips !== 0 || funds !== 0) && <small className="ui-stat-note">incl. {[trips !== 0 && `${wholeDollars(trips)} trips`, funds !== 0 && `${wholeDollars(funds)} funds`].filter(Boolean).join(' · ')}</small>}</div>
          <div className="ui-stat"><p>Net</p><b className={net < 0 ? 'ui-over' : 'gold'}>{signed(net)}</b></div>
        </div>
      </section>

      {limited.length > 0 && (
        <section className="ui-section">
          <MLabel tone="var(--hero-value)">Spent vs limits</MLabel>
          <div className="ui-card">
            {limited.map(({ c, spent, limit }) => (
              <div key={c.id} className="ui-row" style={{ display: 'block' }}>
                <div className="flex items-center gap-3">
                  <MTile icon={c.icon} color={c.color} size={32} />
                  <span className="ui-row-name flex-1">{c.name}</span>
                  <span className={`ui-row-amount ${isOver(spent, limit) ? 'ui-over' : ''}`}>{wholeDollars(spent)}<span className="ui-muted"> / {wholeDollars(limit!)}</span></span>
                </div>
                <div className="mt-2"><MBar pct={limit! > 0 ? spent / limit! : spent > 0 ? 1 : 0} color={c.color} over={isOver(spent, limit)} /></div>
              </div>
            ))}
          </div>
        </section>
      )}

      <TrendCard trend={trend} month={month} />
      <MoversCard ledger={ledger} month={month} catOf={catOf} onOpen={setOpenCat} />

      {openCat !== undefined && (
        <CategoryTrendSheet ledger={ledger} month={month} category={openCat} cat={openCat ? catOf.get(openCat) : undefined} onClose={() => setOpenCat(undefined)} />
      )}
    </div>
  )
}

const W = 320

/** A polyline for day points on a shared scale. */
function line(points: DayPoint[], days: number, max: number, h: number) {
  return points.map((p) => `${round2(((p.day - 1) / Math.max(1, days - 1)) * W)},${round2(h - (p.cum / max) * h)}`).join(' ')
}

/** Cumulative spending by day against the average of the prior three months with spending. */
function PaceCard({ ledger, month }: { ledger: Ledger; month: string }) {
  const cum = cumulativeSpendByDay(ledger, month)
  const ref = avgCumulativeByDay(ledger, month)
  const pace = paceVsUsual(cum, ref)
  const spent = cum.length ? cum[cum.length - 1].cum : 0
  const [y, m] = month.split('-').map(Number)
  const days = new Date(y, m, 0).getDate()
  const H = 120
  const max = Math.max(1, ...cum.map((p) => p.cum), ...ref.map((p) => p.cum)) * 1.08
  const curve = line(cum, days, max, H)
  return (
    <section className="ui-section" style={{ marginTop: 16 }}>
      <MLabel tone="var(--accent)" total={pace ? <span className={pace.diff > 0 ? 'ui-warn' : 'ui-good'} style={{ fontSize: 13 }}>{wholeDollars(Math.abs(pace.diff))} {pace.diff > 0 ? 'above' : 'below'} usual</span> : undefined}>
        Spending pace
      </MLabel>
      <div className="ui-card ui-card-pad">
        <div className="flex items-baseline justify-between">
          <p className="ui-sum-big">{wholeDollars(spent)}</p>
          {pace && <p className="ui-row-sub">usual by now {wholeDollars(pace.usual)}</p>}
        </div>
        {!spent && <p className="ui-row-sub mt-1">Nothing spent in {monthLabel(month)} yet.</p>}
        {!ref.length && <p className="ui-row-sub mt-1" style={{ whiteSpace: 'normal' }}>The dashed “usual” line appears once there’s a month or two of history before this one.</p>}
        <svg className="ui-pace" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label="Spending pace">
          {ref.length > 0 && <polyline points={line(ref, days, max, H)} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
          {cum.length > 1 && (
            <>
              <polygon points={`0,${H} ${curve} ${round2(((cum.length - 1) / Math.max(1, days - 1)) * W)},${H}`} fill="rgba(91, 140, 255, 0.18)" />
              <polyline points={curve} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </>
          )}
        </svg>
        <div className="ui-axis"><span>1</span><span>8</span><span>15</span><span>22</span><span>{days}</span></div>
      </div>
    </section>
  )
}

/** Six months of spent and income bars, average spend dashed, net under each month. */
function TrendCard({ trend, month }: { trend: TrendRow[]; month: string }) {
  const avg = averageMonthlySpend(trend)
  const H = 130
  const max = Math.max(1, ...trend.flatMap((r) => [r.spent, r.income])) * 1.08
  const slot = W / trend.length
  const bw = slot * 0.3
  const y = (v: number) => round2(H - (Math.max(0, v) / max) * H)
  return (
    <section className="ui-section">
      <MLabel tone="var(--investments)" total={avg > 0 ? <span className="ui-muted" style={{ fontSize: 12, fontWeight: 700 }}>avg {wholeDollars(avg)}/mo</span> : undefined}>Trends · 6 months</MLabel>
      <div className="ui-card ui-card-pad">
        <svg className="ui-bars" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label="Spent and income by month">
          {trend.map((r, i) => {
            const x = i * slot + slot / 2
            const on = r.monthKey === month
            return (
              <g key={r.monthKey}>
                <rect x={x - bw - 1.5} y={y(r.spent)} width={bw} height={H - y(r.spent)} rx="3" fill={on ? 'var(--hero-value)' : 'var(--accent)'} opacity={on ? 1 : 0.75} />
                <rect x={x + 1.5} y={y(r.income)} width={bw} height={H - y(r.income)} rx="3" fill="var(--good)" opacity={on ? 1 : 0.6} />
              </g>
            )
          })}
          {avg > 0 && <line x1="0" x2={W} y1={y(avg)} y2={y(avg)} stroke="var(--muted)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
        </svg>
        <div className="ui-bar-labels">
          {trend.map((r) => (
            <div key={r.monthKey} className={r.monthKey === month ? 'on' : ''}>
              <span>{short(r.monthKey)}</span>
              <b className={r.net < 0 ? 'ui-over' : 'ui-good'}>{r.spent || r.income ? signed(r.net) : '—'}</b>
            </div>
          ))}
        </div>
        <div className="ui-legend">
          <span><i style={{ background: 'var(--accent)' }} />Spent</span>
          <span><i style={{ background: 'var(--good)' }} />Income</span>
          <span>Net under each month</span>
        </div>
      </div>
    </section>
  )
}

/** The five biggest category swings against last month or the 3-month average. Tap one for its 6-month trend. */
function MoversCard({ ledger, month, catOf, onOpen }: { ledger: Ledger; month: string; catOf: Map<string, Category>; onOpen: (c: string | null) => void }) {
  const [baselineMonths, setBaselineMonths] = useState<1 | 3>(1)
  const { movers, cutoffDay } = biggestMovers(ledger, month, { baselineMonths })
  const top = movers.slice(0, 5)
  const tooEarly = cutoffDay != null && cutoffDay < 3
  const base = baselineMonths === 1 ? 'last month' : '3-month average'
  return (
    <section className="ui-section">
      <MLabel tone="var(--credit)">Biggest movers</MLabel>
      <div className="ui-card">
        <div className="ui-movers-head">
          <p className="ui-row-sub" style={{ whiteSpace: 'normal' }}>{cutoffDay != null ? `Through ${short(month)} ${cutoffDay} vs the same day, ${base}` : `${short(month)} vs ${base}`}</p>
          <div className="ui-mini-seg" role="tablist">
            <button role="tab" aria-selected={baselineMonths === 1} className={baselineMonths === 1 ? 'on' : ''} onClick={() => setBaselineMonths(1)}>Last month</button>
            <button role="tab" aria-selected={baselineMonths === 3} className={baselineMonths === 3 ? 'on' : ''} onClick={() => setBaselineMonths(3)}>3-mo avg</button>
          </div>
        </div>
        {tooEarly ? <p className="ui-note" style={{ margin: 0, padding: '0 16px 16px' }}>Too early in the month to compare. Check back on the 3rd.</p>
          : !top.length ? <p className="ui-note" style={{ margin: 0, padding: '0 16px 16px' }}>No category changed against this baseline.</p>
          : top.map((mv) => {
            const c = mv.category ? catOf.get(mv.category) : undefined
            return (
              <button key={mv.category ?? 'none'} className="ui-row-btn" onClick={() => onOpen(mv.category)}>
                <MTile icon={c?.icon ?? UNCATEGORIZED_ICON} color={c?.color} size={36} />
                <div className="ui-row-main">
                  <p className="ui-row-name">{c?.name ?? 'Uncategorized'}</p>
                  <p className="ui-row-sub">{wholeDollars(mv.baseline)} → {wholeDollars(mv.current)}</p>
                </div>
                <span className={`ui-row-amount ${mv.delta > 0 ? 'ui-warn' : 'ui-good'}`}>{signed(mv.delta)}</span>
              </button>
            )
          })}
      </div>
    </section>
  )
}

/** One category's last six months, over the Summary. */
export function CategoryTrendSheet({ ledger, month, category, cat, onClose }: { ledger: Ledger; month: string; category: string | null; cat?: Category; onClose: () => void }) {
  const { rows, avg } = categoryTrend(ledger, category, month, WINDOW)
  const H = 120
  const max = Math.max(1, ...rows.map((r) => r.spent)) * 1.1
  const slot = W / rows.length
  const y = (v: number) => round2(H - (Math.max(0, v) / max) * H)
  const color = cat?.color ?? '#7d879a'
  const desk = !useIsMobile()
  const title = cat?.name ?? 'Uncategorized'
  const body = (
      <div className="ui-sheet">
        <div className="mt-3 flex items-center gap-3">
          <MTile icon={cat?.icon ?? UNCATEGORIZED_ICON} color={cat?.color} size={50} />
          <div className="ui-row-main"><p className="ui-label" style={{ margin: 0 }}>Average, months with spending</p><p className="ui-sheet-value" style={{ marginTop: 2 }}>{money(avg)}</p></div>
        </div>
        <svg className="ui-bars mt-4" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label="Spent by month">
          {rows.map((r, i) => (
            <rect key={r.monthKey} x={i * slot + slot * 0.22} y={y(r.spent)} width={slot * 0.56} height={H - y(r.spent)} rx="4" fill={color} opacity={r.monthKey === month ? 1 : 0.55} />
          ))}
          {avg > 0 && <line x1="0" x2={W} y1={y(avg)} y2={y(avg)} stroke="var(--muted)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
        </svg>
        <div className="ui-bar-labels">
          {rows.map((r) => (
            <div key={r.monthKey} className={r.monthKey === month ? 'on' : ''}><span>{short(r.monthKey)}</span><b>{wholeDollars(r.spent)}</b></div>
          ))}
        </div>
      </div>
  )
  // A dialog has no swipe to dismiss it: on the desktop it gets a close button.
  if (desk) {
    return (
      <BottomSheet
        open onClose={onClose} size="half" className={`${SHEET} dk-money-dialog`} label={title}
        header={<SheetHeaderRow title={title} action={<SheetClose className="ui-sheet-x" aria-label="Close" title="Close (Esc)">✕</SheetClose>} />}
      >
        {body}
      </BottomSheet>
    )
  }
  return <Sheet open onClose={onClose} title={title} className={SHEET} size="half">{body}</Sheet>
}
