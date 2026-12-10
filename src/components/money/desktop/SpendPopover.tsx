import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/cn'

const MAX_HEIGHT = 452

/**
 * A small panel hung from an element on the page: a row's category list, a
 * colour palette. It is drawn at the window's level (so a scrolling table can't
 * clip it), opens upward when there is no room below, follows its anchor when
 * the page scrolls, and closes on Escape or a click anywhere else.
 */
export function SpendPopover({ anchor, onClose, label, width = 248, align = 'left', className, children }: {
  anchor: HTMLElement; onClose: () => void; label: string; width?: number; align?: 'left' | 'right'; className?: string; children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<CSSProperties | null>(null)
  // Where the anchor was when the panel was last placed: a re-render that moved it (the table re-sorted) places it again.
  const at = useRef('')
  const place = () => {
    const r = anchor.getBoundingClientRect()
    at.current = `${r.top},${r.bottom},${r.left},${r.right}`
    const below = window.innerHeight - r.bottom - 14
    const above = r.top - 14
    const wants = Math.min(panel.current?.scrollHeight ?? 320, MAX_HEIGHT)
    const up = below < wants && above > below
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, align === 'right' ? r.right - width : r.left))
    // Never past the window's edge, however little room there is.
    const maxHeight = Math.max(0, Math.min(MAX_HEIGHT, up ? above : below))
    const next: CSSProperties = up ? { left, bottom: window.innerHeight - r.top + 6, maxHeight, width } : { left, top: r.bottom + 6, maxHeight, width }
    setPos((cur) => (cur && cur.left === next.left && cur.top === next.top && cur.bottom === next.bottom && cur.maxHeight === next.maxHeight && cur.width === next.width ? cur : next))
  }
  const placeRef = useRef(place)
  placeRef.current = place

  // Every render: only when the anchor has moved, and the position is set only when it changed, so this can't loop.
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    if (at.current && at.current !== `${r.top},${r.bottom},${r.left},${r.right}`) placeRef.current()
  })

  useLayoutEffect(() => {
    const place = () => placeRef.current()
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [anchor, width, align])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const at = e.target as Node
      if (!panel.current?.contains(at) && !anchor.contains(at)) onClose()
    }
    // Capture phase: Escape closes only this panel, not a dialog or search field under it.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() } }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true) }
  }, [anchor, onClose])

  return createPortal(
    // Until it is placed it is see-through rather than hidden: a hidden panel's field can't take the focus it opens with.
    <div ref={panel} role="dialog" aria-label={label} className={cn('dk-money-pop', className)} style={pos ?? { opacity: 0, left: 0, top: 0, width }}>
      {children}
    </div>,
    document.getElementById('sheet-root') ?? document.body,
  )
}
