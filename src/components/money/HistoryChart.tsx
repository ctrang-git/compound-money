// The history chart shared by Net worth, Investments' Value and a holding's sheet
// (spec S3 §5): hand-built SVG, ranges that appear only as history allows, start
// and end dates, the high and low at the right edge, and a drag that shows a
// day's value (and hands it to the hero). The series arrives already cut at the
// shared month's end.
//
// `desk` draws the same chart as a desktop card: the ranges and the change over
// the range in the card's head, a taller plot with a filled area, three
// gridlines with their values, and dates along the bottom. The pointer scrubs it.

import { useId, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { wholeDollars, type Point } from '@/lib/money/accounts'
import { useHideBalances } from '@/lib/money/hide'
import { availableRanges, defaultRange, inRange, nearest, plot, spanDays, SHORT_DAYS, type Range } from '@/lib/money/history'
import { Seg } from '../desktop/ui'
import { MLabel, shortDate } from './ui'

const W = 300, H = 100

/** Dates along the desktop chart's foot: evenly spaced in time, with the year once the range passes ten months. */
function ticks(shown: Point[], n = 5): string[] {
  if (shown.length < 2) return shown.map((p) => shortDate(p.date))
  const t0 = Date.parse(shown[0].date), t1 = Date.parse(shown[shown.length - 1].date)
  const long = t1 - t0 > 300 * 86400_000
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(t0 + ((t1 - t0) * i) / (n - 1))
    return long ? d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  })
}

export function HistoryChart({ series, label, tone = 'var(--accent)', onScrub, compact, height, desk, className }: {
  series: Point[]
  label?: ReactNode
  tone?: string
  /** Called with the day under the finger while dragging, and null on release. */
  onScrub?: (p: Point | null) => void
  /** The holding sheet's small line: no ranges. */
  compact?: boolean
  height?: number
  /** Desktop: a card with its ranges in the head and a large plot. */
  desk?: boolean
  className?: string
}) {
  const { mask } = useHideBalances()
  const gradient = useId()
  const avail = availableRanges(series)
  const [picked, setPicked] = useState<Range | null>(null)
  const range = picked && avail.includes(picked) ? picked : defaultRange(avail)
  const shown = compact ? series : inRange(series, range)
  const { pts, hi, lo } = plot(shown, W, H)
  const [active, setActive] = useState<number | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const short = spanDays(series) < SHORT_DAYS

  if (!series.length) return null

  const at = (e: PointerEvent) => {
    const r = area.current?.getBoundingClientRect()
    if (!r || !r.width || !pts.length) return
    const i = nearest(pts, ((e.clientX - r.left) / r.width) * W)
    setActive(i)
    onScrub?.(shown[i])
  }
  const end = () => { setActive(null); onScrub?.(null) }
  const line = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const a = active != null ? pts[active] : null
  const pct = (v: number, of: number) => `${(v / of) * 100}%`

  const plotArea = (
    <div ref={area} className="ui-hist-plot" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e) }}
      onPointerMove={(e) => { if (active != null || e.pointerType === 'mouse') at(e) }} onPointerUp={end} onPointerCancel={end} onPointerLeave={end}
      data-testid="history-plot">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        {desk && (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={tone} stopOpacity="0.22" />
                <stop offset="1" stopColor={tone} stopOpacity="0" />
              </linearGradient>
            </defs>
            {[0, H / 2, H].map((y) => <line key={y} x1={0} x2={W} y1={y} y2={y} stroke="var(--line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
            {pts.length > 1 && <polygon points={`${pts[0].x.toFixed(1)},${H} ${line} ${pts[pts.length - 1].x.toFixed(1)},${H}`} fill={`url(#${gradient})`} />}
          </>
        )}
        {pts.length > 1 && (
          <polyline points={line} fill="none" stroke={tone} strokeWidth={desk ? 2 : 2.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        )}
        {a && <line x1={a.x} x2={a.x} y1={0} y2={H} stroke="rgba(255,255,255,0.18)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {(a ?? (pts.length === 1 ? pts[0] : null)) && (
        <span className="ui-hist-dot" style={{ left: pct((a ?? pts[0]).x, W), top: pct((a ?? pts[0]).y, H), background: tone }} />
      )}
      {a && active != null && (
        <span className="ui-hist-tip" style={{ left: `clamp(40px, ${pct(a.x, W)}, calc(100% - 40px))` }}>
          <b>{mask(wholeDollars(shown[active].net))}</b>{shortDate(shown[active].date)}
        </span>
      )}
    </div>
  )

  if (desk) {
    const first = shown[0].net, last = shown[shown.length - 1].net
    const change = Math.round((last - first) * 100) / 100
    const changePct = first > 0 ? change / first : null
    return (
      <section className={`dk-card dk-money-p-chart${className ? ` ${className}` : ''}`}>
        <div className="dk-card-head">
          <div className="flex min-w-0 items-center gap-2.5">
            {label != null && <h2 className="ui-eyebrow" style={{ color: tone }}>{label}</h2>}
            {shown.length > 1 && (
              <span className={`dk-pill${change > 0 ? ' good' : ''}`} title={`${shortDate(shown[0].date)} to ${shortDate(shown[shown.length - 1].date)}`}>
                {change >= 0 ? '+' : '−'}{wholeDollars(Math.abs(change))}{changePct != null ? ` · ${changePct >= 0 ? '+' : '−'}${(Math.abs(changePct) * 100).toFixed(1)}%` : ''}
              </span>
            )}
          </div>
          {short
            ? <span className="dk-muted text-[12px]">History starts {shortDate(series[0].date)}</span>
            : avail.length > 1 && <Seg value={range} onChange={setPicked} options={avail.map((r) => ({ value: r, label: r }))} />}
        </div>
        <div className="dk-card-body">
          <div className="ui-hist dk-money-p-hist" style={{ height: height ?? 240 }}>
            {plotArea}
            {pts.length > 1 && (
              <div className="ui-hist-edge" aria-label="High, middle and low">
                <span>{mask(wholeDollars(hi))}</span>
                <span>{mask(wholeDollars((hi + lo) / 2))}</span>
                <span>{mask(wholeDollars(lo))}</span>
              </div>
            )}
          </div>
          <div className="ui-axis" style={pts.length > 1 ? { marginRight: 62 } : undefined}>
            {ticks(shown).map((t, i) => <span key={i}>{t}</span>)}
          </div>
        </div>
      </section>
    )
  }

  const card = (
    <div className={compact ? '' : 'ui-card ui-card-pad'}>
      {!compact && (short
        ? <p className="ui-row-sub" style={{ marginTop: 0 }}>History starts {shortDate(series[0].date)}</p>
        : avail.length > 1 && (
          <div className="ui-mini-seg" style={{ width: 'fit-content' }} role="tablist">
            {avail.map((r) => <button key={r} role="tab" aria-selected={r === range} className={r === range ? 'on' : ''} onClick={() => setPicked(r)}>{r}</button>)}
          </div>
        ))}
      <div className="ui-hist" style={{ height: height ?? 112 }}>
        {plotArea}
        {!compact && pts.length > 1 && (
          <div className="ui-hist-edge" aria-label="High and low">
            <span>{mask(wholeDollars(hi))}</span>
            <span>{mask(wholeDollars(lo))}</span>
          </div>
        )}
      </div>
      {shown.length > 0 && (
        <div className="ui-axis" style={compact ? undefined : { marginRight: 62 }}>
          <span>{shortDate(shown[0].date)}</span>
          <span>{shortDate(shown[shown.length - 1].date)}</span>
        </div>
      )}
    </div>
  )

  if (compact) return card
  return (
    <section className="ui-section">
      {label != null && <MLabel tone={tone}>{label}</MLabel>}
      {card}
    </section>
  )
}
