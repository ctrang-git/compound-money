import { useEffect, useMemo, useRef, useState } from 'react'
import type { Category, Txn } from '@/lib/money/data'
import { FIXED_ICON } from '@/lib/money/txnRows'
import { SpendPopover } from './SpendPopover'

type Item =
  | { key: string; kind: 'category'; c: Category; label: string; icon: string }
  | { key: string; kind: 'transfer' | 'details'; label: string; icon: string }

/**
 * A row's category, changed in place: the list the transaction sheet offers
 * (categories, then the transfer switch) as a panel under the row. Type to
 * narrow it, the arrows move, Enter chooses, Escape closes. The row's current
 * category starts highlighted, so on a row that needs review Enter alone
 * confirms the guess.
 */
export function TxnCategoryPicker({ anchor, t, categories, onPick, onTransfer, onDetails, onClose }: {
  anchor: HTMLElement; t: Txn; categories: Category[]
  onPick: (c: Category) => void; onTransfer: () => void; onDetails: () => void; onClose: () => void
}) {
  const [q, setQ] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const merchant = t.merchant ?? t.name ?? 'this merchant'

  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      // A transfer has no category, as on the sheet: the switch comes first.
      ...(t.is_transfer ? [] : categories.map((c): Item => ({ key: c.id, kind: 'category', c, label: c.name, icon: c.icon }))),
      { key: 'transfer', kind: 'transfer', label: t.is_transfer ? 'Not a transfer' : 'Mark as a transfer', icon: FIXED_ICON.transfer },
      { key: 'details', kind: 'details', label: 'Goal, trip and details', icon: '⋯' },
    ]
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return words.length ? all.filter((it) => words.every((w) => it.label.toLowerCase().includes(w))) : all
  }, [categories, q, t.is_transfer])

  // Only the row's own category starts highlighted. With none in the list (uncategorized, a hidden category, a transfer)
  // nothing is, so Enter does nothing until an arrow or a filter picks something.
  const start = items.findIndex((it) => it.kind === 'category' && it.c.id === t.category_id)
  const [hi, setHi] = useState(start)
  useEffect(() => { setHi(q ? 0 : start) }, [q]) // eslint-disable-line react-hooks/exhaustive-deps
  // After a frame, so the popover has been placed and its list is the scroller.
  useEffect(() => {
    const id = requestAnimationFrame(() => list.current?.querySelector('.hi')?.scrollIntoView?.({ block: 'nearest' }))
    return () => cancelAnimationFrame(id)
  }, [hi, items])

  const choose = (it: Item | undefined) => {
    if (!it) return
    if (it.kind === 'category') onPick(it.c)
    else if (it.kind === 'transfer') onTransfer()
    else onDetails()
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => (items.length ? (i + 1) % items.length : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => (items.length ? (i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length) : 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[hi]) }
    else if (e.key === 'Tab') { e.preventDefault(); onClose() }
  }

  return (
    <SpendPopover anchor={anchor} onClose={onClose} label={`Category for ${merchant}`}>
      <div className="dk-money-pick-search">
        <input
          autoFocus className="dk-input" value={q} placeholder={t.is_transfer ? 'Transfer' : 'Find a category'} aria-label="Find a category"
          role="combobox" aria-expanded aria-controls="dk-money-pick-list" aria-activedescendant={items[hi] ? `dk-money-pick-${items[hi].key}` : undefined}
          onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
        />
      </div>
      <div ref={list} id="dk-money-pick-list" role="listbox" className="dk-money-pick-list">
        {items.map((it, i) => {
          const current = it.kind === 'category' && it.c.id === t.category_id
          return (
            <div key={it.key}>
              {it.kind === 'transfer' && i > 0 && <div className="dk-money-pick-sep" />}
              <button
                id={`dk-money-pick-${it.key}`} type="button" role="option" aria-selected={i === hi}
                className={`dk-money-pick-item${i === hi ? ' hi' : ''}`}
                onMouseEnter={() => setHi(i)} onClick={() => choose(it)}
              >
                <span className="emoji" aria-hidden>{it.icon}</span>
                <span className="truncate">{it.label}</span>
                {current && <span className="check">{t.needs_review ? 'Guess' : '✓'}</span>}
                {it.kind === 'transfer' && t.is_transfer && <span className="check">✓</span>}
              </button>
            </div>
          )
        })}
        {!items.length && <p className="dk-money-pick-none">Nothing matches “{q}”.</p>}
        {!t.is_transfer && !categories.length && <p className="dk-money-pick-none">Make categories first.</p>}
      </div>
      {!t.is_transfer && (
        <p className="dk-money-pick-note">{t.p2p ? 'A payment between people: this files this row only.' : `Future ${merchant} transactions follow this choice.`}</p>
      )}
    </SpendPopover>
  )
}
