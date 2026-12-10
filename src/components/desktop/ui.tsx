import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useBack } from '../mobile/NavBar'

export { DeskActions } from './slot'

/**
 * A desktop page: one scroller, content centred up to the wide measure
 * ("narrow" for forms and reading, "mid" for a single list with a side column).
 * Pages lay their cards out with `dk-grid` (12 columns) and Tailwind col-span-*.
 */
export function DeskPage({ children, width, className }: { children: ReactNode; width?: 'narrow' | 'mid'; className?: string }) {
  return (
    <div className="dk-page">
      <div className="dk-scroll">
        <div className={cn('dk-wrap', width, className)}>{children}</div>
      </div>
    </div>
  )
}

/** A page's own heading, for screens a tab doesn't already name. `back` adds the way out of a pushed screen. */
export function DeskHead({ title, sub, back, right }: { title: ReactNode; sub?: ReactNode; back?: string; right?: ReactNode }) {
  const goBack = useBack()
  return (
    <div>
      {back && goBack && (
        <button className="dk-back" onClick={goBack}><span aria-hidden>‹</span>{back}</button>
      )}
      <div className="dk-head">
        <div className="min-w-0">
          <h1 className="truncate">{title}</h1>
          {sub && <p className="dk-head-sub">{sub}</p>}
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </div>
    </div>
  )
}

/** A hairline card. `title` draws the head row; `flush` drops the body padding for tables and row lists. */
export function Card({ title, right, flush, className, bodyClassName, children }: {
  title?: ReactNode; right?: ReactNode; flush?: boolean; className?: string; bodyClassName?: string; children?: ReactNode
}) {
  return (
    <section className={cn('dk-card', className)}>
      {(title || right) && (
        <div className="dk-card-head">
          {typeof title === 'string' ? <h2 className="ui-eyebrow">{title}</h2> : title}
          {right}
        </div>
      )}
      <div className={cn('dk-card-body', flush && 'flush', bodyClassName)}>{children}</div>
    </section>
  )
}

/** A labelled number. `tone` colours the sub line (up = good, down = bad). */
export function Stat({ label, value, sub, tone, inset, className }: {
  label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'up' | 'down'; inset?: boolean; className?: string
}) {
  return (
    <div className={cn('dk-stat', inset && 'inset', className)}>
      <p>{label}</p>
      <b>{value}</b>
      {sub != null && <small className={tone}>{sub}</small>}
    </div>
  )
}

export function Btn({ variant, size, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'lg' | 'icon' }) {
  return <button {...rest} className={cn('dk-btn', variant, size, className)} />
}

/** A small segmented control for chart metrics and view switches. */
export function Seg<T extends string>({ value, options, onChange, className }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; className?: string
}) {
  return (
    <div className={cn('dk-seg', className)} role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} className={o.value === value ? 'on' : undefined} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="dk-empty">{children}</p>

export interface MenuItem { label: ReactNode; run: () => void; tone?: 'danger' | 'accent'; disabled?: boolean }

/**
 * A small pop-up menu: what a hold menu or an action sheet is on the phone.
 * The trigger defaults to a "more" button; `align` picks the edge it hangs from.
 */
export function Menu({ items, label = 'More', trigger, align = 'right', className }: {
  items: MenuItem[]; label?: string; trigger?: ReactNode; align?: 'left' | 'right'; className?: string
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true) }
  }, [open])
  return (
    <div ref={root} className={cn('dk-menu', className)}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={trigger ? undefined : 'dk-btn icon'}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }}
      >
        {trigger ?? <span aria-hidden className="text-[16px] leading-none tracking-[1px]">···</span>}
      </button>
      {open && (
        <div role="menu" className={cn('dk-menu-list', align)}>
          {items.map((it, i) => (
            <button
              key={i}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              className={it.tone}
              onClick={(e) => { e.stopPropagation(); setOpen(false); it.run() }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
