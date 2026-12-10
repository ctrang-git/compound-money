import { useState, type CSSProperties, type ReactNode } from 'react'
import { touchesEdge } from '@/lib/money/logo'
import { money } from '@/lib/money/accounts'
import { useHideBalances } from '@/lib/money/hide'
import { useMoneyMonth } from '@/lib/money/month'
import { useIsMobile } from '@/lib/useMobile'
import { DeskActions, DeskHead, DeskPage } from '../desktop/ui'
import { monthLabel, shiftMonth } from '@/lib/money/spending'

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The month in the header, shared by every Money tab. `muted` greys it (Net worth with no balances saved for it). */
export function MonthSwitcher({ muted }: { muted?: boolean }) {
  const { month, setMonth, isCurrent } = useMoneyMonth()
  return (
    <div className="ui-switch">
      <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
      <span className={muted ? 'muted' : ''}>{monthLabel(month)}</span>
      <button onClick={() => setMonth(shiftMonth(month, 1))} disabled={isCurrent} aria-label="Next month">›</button>
    </div>
  )
}

/**
 * A Money screen: the header (the month or a title in the middle, the screen's
 * action on the right; no Money pill since 11/10), then the page.
 */
export function MoneyPage({ title, month, monthMuted, action, wide, back, children }: {
  title?: string; month?: boolean; monthMuted?: boolean; action?: ReactNode; children: ReactNode
  /** Desktop: use the full width (a grid of cards) rather than the reading column. */
  wide?: boolean
  /** Desktop: a pushed screen's way back (its label). */
  back?: string
}) {
  const mobile = useIsMobile()
  if (!mobile) {
    return (
      <DeskPage width={wide ? undefined : 'narrow'}>
        <DeskActions>
          {month && <MonthSwitcher muted={monthMuted} />}
          {action}
        </DeskActions>
        {title && <DeskHead title={title} back={back} />}
        {children}
      </DeskPage>
    )
  }
  return (
    <div className="ui-page">
      <div className="ui-scroll overflow-y-auto">
        <header className="ui-header">
          <div className="ui-header-row">
            {month ? <MonthSwitcher muted={monthMuted} /> : title ? <span className="ui-header-title">{title}</span> : null}
            <div className="ui-header-action">{action}</div>
          </div>
        </header>
        <div className="ui-content">{children}</div>
      </div>
    </div>
  )
}

/** The eye in the hero's corner: hides or shows balances on Net worth and Investments. */
export function HideToggle() {
  const { hidden, toggle } = useHideBalances()
  return (
    <button className="ui-hide-toggle" onClick={toggle} aria-label={hidden ? 'Show balances' : 'Hide balances'} aria-pressed={hidden}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
        {hidden && <path d="M3 3l18 18" />}
      </svg>
    </button>
  )
}

/** The navy gradient hero card. `hideToggle` puts the hide-balances eye in its corner. */
export function MHero({ label, value, sub, muted, hideToggle, children }: { label: ReactNode; value: ReactNode; sub?: ReactNode; muted?: boolean; hideToggle?: boolean; children?: ReactNode }) {
  return (
    <section className={`ui-hero${muted ? ' muted' : ''}`}>
      {hideToggle && <HideToggle />}
      <p className="ui-eyebrow">{label}</p>
      <p className="ui-hero-value">{value}</p>
      {sub != null && <p className="ui-hero-sub">{sub}</p>}
      {children}
    </section>
  )
}

/** Translucent tiles under the hero number. */
export function MHeroTiles({ tiles }: { tiles: { label: string; value: ReactNode; tone?: string }[] }) {
  return (
    <div className="ui-hero-tiles">
      {tiles.map((t) => (
        <div key={t.label} className="ui-hero-tile"><p>{t.label}</p><b style={t.tone ? { color: t.tone } : undefined}>{t.value}</b></div>
      ))}
    </div>
  )
}

/** An uppercase section label, coloured by meaning, with an optional total on the right. */
export function MLabel({ children, tone, total }: { children: ReactNode; tone?: string; total?: ReactNode }) {
  return (
    <div className="ui-section-head">
      <h2 className="ui-eyebrow" style={tone ? { color: tone } : undefined}>{children}</h2>
      {total != null && <span className="ui-section-total">{total}</span>}
    </div>
  )
}

/** A titled card (Next Dollar's Plan cards): the heading sits inside, then the rows, then an optional fold for archived ones. */
export function MGroup({ title, tone, total, totalTone, children, hidden, hiddenLabel = 'archived' }: {
  title: ReactNode; tone?: string; total?: ReactNode; totalTone?: string; children?: ReactNode; hidden?: ReactNode[]; hiddenLabel?: string
}) {
  const [show, setShow] = useState(false)
  return (
    <section className="ui-section">
      <div className="ui-card">
        <div className="ui-group-head">
          <h2 className="ui-eyebrow" style={tone ? { color: tone } : undefined}>{title}</h2>
          {total != null && <span className="ui-section-total" style={totalTone ? { color: totalTone } : undefined}>{total}</span>}
        </div>
        {children}
        {show && hidden}
        {hidden && hidden.length > 0 && (
          <button className="ui-group-more" onClick={() => setShow((v) => !v)} aria-expanded={show}>
            {show ? `Hide ${hiddenLabel}` : `Show ${hiddenLabel} (${hidden.length})`}
            <span aria-hidden style={{ display: 'inline-block', transform: show ? 'rotate(180deg)' : undefined }}>⌄</span>
          </button>
        )}
      </div>
    </section>
  )
}

/** An emoji tile tinted with a colour (category) or a plain one (fixed icons, account initials). */
export function MTile({ icon, color, size = 40 }: { icon: ReactNode; color?: string; size?: number }) {
  const style: CSSProperties = { width: size, height: size, borderRadius: size * 0.3, fontSize: size * 0.48 }
  if (color) { style.background = `${color}30`; style.color = color }
  return <div className="ui-tile" style={style} aria-hidden>{icon}</div>
}

/** Reads the logo's border pixels (a data: URL, so the canvas isn't tainted). False when it can't tell. */
function logoTouchesEdge(img: HTMLImageElement) {
  try {
    const n = 48
    const c = document.createElement('canvas')
    c.width = n; c.height = n
    const ctx = c.getContext('2d')
    if (!ctx) return false
    ctx.drawImage(img, 0, 0, n, n)
    return touchesEdge(ctx.getImageData(0, 0, n, n).data, n, n)
  } catch { return false }
}

/** An account's tile: its bank's logo from Plaid, else the bank's initial in its brand colour (or the group's). */
export function BankTile({ name, logo, color, fallback, size = 40 }: { name: string; logo?: string | null; color?: string | null; fallback: string; size?: number }) {
  const [inset, setInset] = useState(false)
  if (logo) {
    return (
      <div className={`ui-tile ui-bank-logo${inset ? ' inset' : ''}`} style={{ width: size, height: size, borderRadius: size * 0.3 }} aria-hidden>
        <img src={`data:image/png;base64,${logo}`} alt="" width={size} height={size} onLoad={(e) => setInset(logoTouchesEdge(e.currentTarget))} />
      </div>
    )
  }
  return <MTile icon={name.charAt(0)} color={color ?? fallback} size={size} />
}

export function MSegmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="ui-seg" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

/** A thick progress bar. Red only when `over`. */
export function MBar({ pct, color, over }: { pct: number; color: string; over?: boolean }) {
  return (
    <div className="ui-bar"><div style={{ width: `${Math.max(0, Math.min(100, pct * 100))}%`, background: over ? 'var(--bad)' : color }} /></div>
  )
}

/** Signed money in Plaid's convention flipped for reading: spending shows plain, money in shows +. */
export const flow = (amount: number) => (amount < 0 ? `+${money(-amount)}` : money(amount))

export const shortDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** Sheet panel class: Money's card colour and Next Dollar's rounder top. */
export const SHEET = 'ui-sheet-panel'

/**
 * A confirm drawn on the sheet itself, in place of its actions. A second sheet stacked
 * on a Money sheet slid in out of sight, so Money confirms inline.
 */
export function InlineConfirm({ title, message, confirmLabel, destructive, onCancel, onConfirm }: {
  title: string; message: string; confirmLabel: string; destructive?: boolean; onCancel: () => void; onConfirm: () => void
}) {
  return (
    <div className="ui-confirm" role="alertdialog" aria-label={title} ref={(el) => el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })}>
      <p className="ui-row-name" style={{ whiteSpace: 'normal' }}>{title}</p>
      <p className="ui-row-sub mt-1" style={{ whiteSpace: 'normal' }}>{message}</p>
      <div className="mt-3 flex gap-2">
        <button className="ui-confirm-btn" onClick={onCancel}>Cancel</button>
        <button className={`ui-confirm-btn ${destructive ? 'danger' : 'gold'}`} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </div>
  )
}
