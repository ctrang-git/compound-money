// Pieces the Net worth, Investments and Plan desktop screens share: the hero
// with its hide-balances eye as a hovering, titled button, and signed-money text.

import { useSyncExternalStore, type ReactNode } from 'react'
import { money, wholeDollars } from '@/lib/money/accounts'
import { useHideBalances } from '@/lib/money/hide'
import './plan.css'

export const signed = (n: number) => `${n >= 0 ? '+' : '−'}${money(Math.abs(n))}`
export const signedWhole = (n: number) => `${n >= 0 ? '+' : '−'}${wholeDollars(Math.abs(n))}`
export const pctText = (p: number | null) => (p == null ? '' : `${p >= 0 ? '+' : '−'}${(Math.abs(p) * 100).toFixed(1)}%`)
export const share = (p: number) => `${(p * 100).toFixed(1)}%`

/** The eye: hides or shows balances everywhere in Money. */
export function DeskEye() {
  const { hidden, toggle } = useHideBalances()
  const label = hidden ? 'Show balances' : 'Hide balances'
  return (
    <button className="ui-hide-toggle dk-money-p-eye" onClick={toggle} aria-label={label} aria-pressed={hidden} title={label}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
        {hidden && <path d="M3 3l18 18" />}
      </svg>
    </button>
  )
}

/** The screen's one hero: its key number, a line under it, then chips or tiles. */
export function DeskHero({ label, value, sub, muted, eye, fill, children }: {
  label: ReactNode; value: ReactNode; sub?: ReactNode; muted?: boolean; eye?: boolean
  /** Grow to the height of the card beside it, with the tiles at the foot. */
  fill?: boolean
  children?: ReactNode
}) {
  return (
    <section className={`ui-hero dk-money-p-hero${muted ? ' muted' : ''}${fill ? ' fill' : ''}`}>
      {eye && <DeskEye />}
      <p className="ui-eyebrow">{label}</p>
      <p className="ui-hero-value">{value}</p>
      {sub != null && <p className="ui-hero-sub">{sub}</p>}
      {children}
    </section>
  )
}

/** A thin bar for a share or a progress, in any colour. */
export function Meter({ pct, color, over, className }: { pct: number; color: string; over?: boolean; className?: string }) {
  return (
    <div className={`dk-money-p-meter${className ? ` ${className}` : ''}`}>
      <div style={{ width: `${Math.max(0, Math.min(100, pct * 100))}%`, background: over ? 'var(--bad)' : color }} />
    </div>
  )
}

/** True when the window is at least `px` wide (and where there is no matchMedia, as in tests). */
export function useMinWidth(px: number) {
  const query = `(min-width: ${px}px)`
  return useSyncExternalStore(
    (cb) => {
      const m = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query) : null
      m?.addEventListener('change', cb)
      return () => m?.removeEventListener('change', cb)
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : true),
    () => true,
  )
}

/**
 * Where a screen's buttons go. The app bar holds Money's four tabs, the month and the search,
 * which leaves room for buttons only from about 1180px; under that they sit in a row at the
 * top of the page instead, so they are never pushed under the search box.
 */
export function usePageActions(buttons: ReactNode): { bar: ReactNode; page: ReactNode } {
  const wide = useMinWidth(1180)
  return wide ? { bar: buttons, page: null } : { bar: undefined, page: <div className="dk-money-p-tools">{buttons}</div> }
}
