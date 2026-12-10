// The Plan screen's building blocks on the desktop: a section of cards that takes
// as many of the page's columns as it has cards, and the compact card every goal,
// reserve, fund and trip is drawn as.

import type { CSSProperties, ReactNode } from 'react'
import { MTile } from '../ui'
import { Meter } from './WorthKit'
import './plan.css'

/**
 * A titled group of cards in the Plan grid. `n` is how many cards it holds: the
 * section spans that many of the page's columns (up to a full row), so short
 * sections sit side by side instead of each taking a row.
 */
export function PlanSection({ title, tone, total, n, right, children }: {
  title: string; tone?: string; total?: ReactNode; n: number; right?: ReactNode; children: ReactNode
}) {
  const span = (max: number) => Math.max(1, Math.min(n, max))
  return (
    <section className="dk-money-p-sec" style={{ '--s2': span(2), '--s3': span(3), '--s4': span(4) } as CSSProperties}>
      <div className="dk-money-p-sec-head">
        <h2 className="ui-eyebrow" style={tone ? { color: tone } : undefined}>{title}</h2>
        {total != null && <span className="dk-money-p-total">{total}</span>}
        {right && <span className="ml-auto">{right}</span>}
      </div>
      <div className="dk-money-p-cards">{children}</div>
    </section>
  )
}

/** The fold for archived goals and closed trips: a quiet link in the section's head. */
export function FoldLink({ show, count, label, onToggle }: { show: boolean; count: number; label: string; onToggle: () => void }) {
  return <button className="dk-link" onClick={onToggle} aria-expanded={show}>{show ? `Hide ${label}` : `Show ${label} (${count})`}</button>
}

export function PlanCard({ icon, tint, name, tags, sub, amount, of, pct, bar, foot, dim, over, onClick, title }: {
  icon: ReactNode; tint?: string; name: string; tags?: ReactNode; sub?: ReactNode
  /** The card's number, and what it is out of ("of $1,800", "left"). */
  amount: ReactNode; of?: ReactNode
  /** Shown at the right of the number, 0–1. */
  pct?: number
  bar?: { pct: number; color: string; over?: boolean }
  /** Lines under the bar; empty ones are skipped. */
  foot?: ReactNode[]
  dim?: boolean
  over?: boolean
  onClick?: () => void
  title?: string
}) {
  const body = (
    <>
      <div className="top">
        <MTile icon={icon} color={tint} size={36} />
        <div className="min-w-0 flex-1">
          <p className="name"><span>{name}</span>{tags}</p>
          {sub != null && <p className="sub">{sub}</p>}
        </div>
      </div>
      <p className="amt">
        <b className={over ? 'ui-over' : undefined}>{amount}</b>
        {of != null && <span>{of}</span>}
        {pct != null && <i>{Math.round(pct * 100)}%</i>}
      </p>
      {bar ? <Meter pct={bar.pct} color={bar.color} over={bar.over} /> : <div className="dk-money-p-nobar" />}
      {foot?.filter(Boolean).map((line, i) => <p key={i} className="foot">{line}</p>)}
    </>
  )
  const cls = `dk-money-p-goal${dim ? ' dim' : ''}`
  return onClick ? <button className={cls} onClick={onClick} title={title}>{body}</button> : <div className={cls} title={title}>{body}</div>
}
