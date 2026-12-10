import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { db } from '@/lib/api'
import { cn } from '@/lib/cn'
import { wholeDollars } from '@/lib/money/accounts'
import { usualByCategory } from '@/lib/money/categoryUsual'
import { deleteCategory, loadRange, setIncludeInSpending, updateCategory, type Category } from '@/lib/money/data'
import { DEFAULT_ICON, PALETTE } from '@/lib/money/nextDollar'
import { isOver, limitFor, monthLabel, monthTotals, shiftMonth } from '@/lib/money/spending'
import type { Ledger } from '@/lib/money/summary'
import { FIXED_ICON } from '@/lib/money/txnRows'
import { ConfirmSheet } from '../../ConfirmSheet'
import { Btn, Card, DeskHead, DeskPage } from '../../desktop/ui'
import type { CategoriesEditor } from '../CategoriesView'
import { CsvImport } from '../CsvImport'
import { MTile } from '../ui'
import { SpendPopover } from './SpendPopover'
import './spend.css'

/** Enter saves a field (its blur does) and Escape puts back what it held. */
const fieldKeys = (was: string, then?: (el: HTMLInputElement) => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
  const el = e.currentTarget
  if (e.key === 'Enter') { e.preventDefault(); el.blur(); then?.(el) }
  else if (e.key === 'Escape') { e.stopPropagation(); el.value = was; el.blur() }
}

/**
 * Spending → Categories on the desktop: the editor as a table. Icon, name,
 * colour, the monthly limit as a field, what the category has spent this month
 * and usually spends (a guide for the limit), hidden, and the order (drag the
 * grip or use the arrows). The income budget sits on top with what the limits
 * leave of it; the accounts that count and the CSV import sit underneath.
 * Same state and writes as the phone's editor (`useCategoriesEditor`).
 */
export function SpendCategories({ e, children }: { e: CategoriesEditor; children: ReactNode }) {
  const { month, cats, limits, accounts, txns, incomeBudget } = e
  const [colouring, setColouring] = useState<{ c: Category; anchor: HTMLElement } | null>(null)
  const [deleting, setDeleting] = useState<Category | null>(null)
  const [armed, setArmed] = useState<string | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null)
  const table = useRef<HTMLTableElement>(null)
  const fresh = useRef<HTMLInputElement>(null)

  // The three months before this one, for the "usual" column. A guide only: the editor works without it.
  const [history, setHistory] = useState<Ledger['txs'] | null>(null)
  useEffect(() => {
    let live = true
    loadRange(db, shiftMonth(month, -3), shiftMonth(month, -1)).then((r) => { if (live) setHistory(r) }).catch(() => { if (live) setHistory([]) }) // a failed load reads as no history: dashes
    return () => { live = false }
  }, [month])
  const spending = useMemo(() => new Set(accounts.filter((a) => a.include_in_spending).map((a) => a.id)), [accounts])
  const usual = useMemo(() => (history ? usualByCategory({ txs: history, spendingAccounts: spending, today: new Date() }, month) : null), [history, spending, month])
  const spent = useMemo(() => monthTotals(txns, month, spending, month), [txns, month, spending])

  const shown = cats.filter((c) => !c.hidden)
  const limited = shown.filter((c) => limitFor(limits, c.id, month) != null)
  const limitTotal = limited.reduce((s, c) => s + (limitFor(limits, c.id, month) ?? 0), 0)
  const usualTotal = usual ? [...usual.values()].reduce((s, v) => s + v, 0) : null
  const left = incomeBudget != null ? incomeBudget - limitTotal : null

  const toggleHidden = (c: Category) => {
    void e.act(() => updateCategory(db, c.id, { hidden: !c.hidden }))
    if (!c.hidden) {
      e.toast(`${c.name} is hidden. It keeps its history and leaves the limits and the picker.`, {
        action: { label: 'Undo', run: () => void e.act(() => updateCategory(db, c.id, { hidden: false })) },
      })
    }
  }
  const drop = () => {
    const from = cats.findIndex((c) => c.id === drag)
    const at = over ? cats.findIndex((c) => c.id === over.id) : -1
    setDrag(null); setArmed(null); setOver(null)
    if (from < 0 || at < 0) return
    const to = (over!.after ? at + 1 : at) - (from < at ? 1 : 0)
    if (to !== from) e.reorder(from, to)
  }
  const nextLimit = (el: HTMLInputElement) => {
    const all = [...(table.current?.querySelectorAll<HTMLInputElement>('input[data-limit]') ?? [])]
    all[all.indexOf(el) + 1]?.focus()
  }

  return (
    <DeskPage width="mid">
      <DeskHead
        title="Categories" back="Spending"
        sub="A limit applies from this month on; past months keep theirs. Leave it empty to track without a cap."
      />
      <div className="dk-stack">
        <section className="dk-card">
          <div className="dk-card-body dk-money-budget" style={{ paddingTop: 16 }}>
            <div className="field">
              <MTile icon={FIXED_ICON.moneyIn} color="#4ade9b" size={38} />
              <div className="lead">
                <p className="dk-title">Income budget</p>
                <p className="dk-muted text-[12.5px]">Expected each month, from {monthLabel(month).split(' ')[0]} on</p>
              </div>
              <input
                className="dk-input dk-money-num" inputMode="decimal" placeholder="No budget" aria-label="Income budget"
                defaultValue={incomeBudget ?? ''} key={`income-${incomeBudget}`}
                onBlur={(ev) => e.saveIncome(ev.target.value)} onKeyDown={fieldKeys(String(incomeBudget ?? ''))}
              />
            </div>
            <div className="facts">
              <div><p>Limits</p><b>{wholeDollars(limitTotal)}</b></div>
              {left != null && <div><p>{left < 0 ? 'Limits over income' : 'Left after limits'}</p><b className={left < 0 ? 'ui-over' : 'ui-good'}>{wholeDollars(Math.abs(left))}</b></div>}
              <div><p>Spent in {monthLabel(month).split(' ')[0]}</p><b>{wholeDollars(spent.total)}</b></div>
              {usualTotal != null && usualTotal > 0 && <div><p>Usual month</p><b>{wholeDollars(usualTotal)}</b></div>}
            </div>
          </div>
        </section>

        <Card
          title="Categories" flush className="dk-money-editor"
          right={<Btn size="sm" variant="primary" onClick={() => { fresh.current?.focus(); fresh.current?.scrollIntoView?.({ block: 'nearest' }) }}>New category</Btn>}
        >
          <table ref={table} className="dk-table dk-money-edit">
            <colgroup><col className="g" /><col className="i" /><col /><col className="k" /><col className="l" /><col className="s month" /><col className="u usual" /><col className="h" /><col className="x" /></colgroup>
            <thead>
              <tr>
                <th aria-label="Order" /><th aria-label="Icon" /><th>Name</th><th>Colour</th><th className="num">Monthly limit</th>
                <th className="num month">This month</th><th className="num usual">3-month avg</th><th>Hidden</th><th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {cats.map((c, i) => {
                const limit = limitFor(limits, c.id, month)
                const used = spent.byCat.get(c.id) ?? 0
                const avg = usual?.get(c.id) ?? 0
                return (
                  <tr
                    key={c.id}
                    className={cn(c.hidden && 'hidden-cat', drag === c.id && 'drag', over?.id === c.id && drag !== c.id && (over.after ? 'over-bottom' : 'over-top'))}
                    draggable={armed === c.id}
                    onDragStart={(ev) => { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', c.name); setDrag(c.id) }}
                    onDragEnd={() => { setDrag(null); setArmed(null); setOver(null) }}
                    onDragOver={(ev) => {
                      if (!drag) return
                      ev.preventDefault()
                      const r = ev.currentTarget.getBoundingClientRect()
                      const after = ev.clientY > r.top + r.height / 2
                      setOver((cur) => (cur?.id === c.id && cur.after === after ? cur : { id: c.id, after }))
                    }}
                    onDrop={(ev) => { ev.preventDefault(); drop() }}
                  >
                    <td className="keep">
                      <span className="dk-money-grip" title="Drag to reorder" aria-hidden onMouseDown={() => setArmed(c.id)} onMouseUp={() => setArmed(null)}>⋮⋮</span>
                    </td>
                    <td>
                      <button className="dk-money-icon" onClick={() => e.setStyling(c)} aria-label={`Change ${c.name} icon and colour`} title="Change the icon">
                        <MTile icon={c.icon} color={c.color} size={32} />
                      </button>
                    </td>
                    <td>
                      <input
                        className="dk-money-name" defaultValue={c.name} key={`${c.id}-${c.name}`} aria-label={`${c.name} name`}
                        onBlur={(ev) => { const v = ev.target.value.trim(); if (v && v !== c.name) void e.act(() => updateCategory(db, c.id, { name: v })); else ev.target.value = c.name }}
                        onKeyDown={fieldKeys(c.name)}
                      />
                    </td>
                    <td>
                      <button
                        className="dk-money-colour" aria-label={`Change ${c.name} colour`} title="Change the colour" aria-haspopup="dialog" aria-expanded={colouring?.c.id === c.id}
                        onClick={(ev) => setColouring(colouring?.c.id === c.id ? null : { c, anchor: ev.currentTarget })}
                      ><i style={{ background: c.color }} /></button>
                    </td>
                    <td className="num">
                      <input
                        className="dk-input dk-money-num" data-limit inputMode="decimal" placeholder="No limit" aria-label={`${c.name} limit`}
                        defaultValue={limit ?? ''} key={`${c.id}-${limit}`}
                        onBlur={(ev) => e.saveLimit(c, ev.target.value)} onKeyDown={fieldKeys(String(limit ?? ''), nextLimit)}
                      />
                    </td>
                    <td className={cn('num strong month', isOver(used, limit) ? 'ui-over' : !used && 'dk-muted')}>{used ? wholeDollars(used) : '—'}</td>
                    <td className="num usual dk-muted">{!usual ? '…' : avg ? wholeDollars(avg) : '—'}</td>
                    <td className="keep">
                      <button
                        role="switch" aria-checked={c.hidden} className={cn('dk-money-switch', c.hidden && 'on')} onClick={() => toggleHidden(c)}
                        aria-label={`Hide ${c.name}`} title={c.hidden ? 'Hidden: it keeps its history but leaves the limits and the picker. Click to show it again.' : 'Hide it from the limits and the picker (its history stays)'}
                      />
                    </td>
                    <td className="keep">
                      <span className="dk-money-rowacts">
                        {c.hidden && <Btn size="sm" variant="danger" onClick={() => setDeleting(c)}>Delete</Btn>}
                        <Btn size="icon" disabled={i === 0} onClick={() => e.reorder(i, i - 1)} title="Move up" aria-label={`Move ${c.name} up`}>▲</Btn>
                        <Btn size="icon" disabled={i === cats.length - 1} onClick={() => e.reorder(i, i + 1)} title="Move down" aria-label={`Move ${c.name} down`}>▼</Btn>
                      </span>
                    </td>
                  </tr>
                )
              })}
              {/* Every row keeps all nine cells (no colSpan), so a narrow card can drop a column cleanly. */}
              <tr>
                <td />
                <td><MTile icon={DEFAULT_ICON} size={32} /></td>
                <td>
                  <input
                    ref={fresh} className="dk-money-name" placeholder="New category" aria-label="New category" value={e.name}
                    onChange={(ev) => e.setName(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter') void e.add() }}
                  />
                </td>
                <td /><td /><td className="month" /><td className="usual" /><td />
                <td><span className="dk-money-rowacts"><Btn size="sm" variant="ghost" disabled={!e.name.trim()} onClick={() => void e.add()}>Add</Btn></span></td>
              </tr>
            </tbody>
            {cats.length > 0 && (
              <tfoot>
                <tr>
                  <td /><td />
                  <td className="truncate">{limited.length} of {shown.length} with a limit</td>
                  <td />
                  <td className="num"><b>{wholeDollars(limitTotal)}</b></td>
                  <td className="num month"><b>{wholeDollars(spent.total)}</b></td>
                  <td className="num usual">{usualTotal == null ? '' : usualTotal ? <b>{wholeDollars(usualTotal)}</b> : '—'}</td>
                  <td /><td />
                </tr>
              </tfoot>
            )}
          </table>
          {!e.loaded && <p className="dk-empty">Loading…</p>}
        </Card>

        <div className="dk-grid">
          <Card title="Accounts that count toward spending" flush className="col-span-12 lg:col-span-5">
            <div className="dk-money-accts">
              {accounts.map((a) => (
                <label key={a.id} className="dk-money-acctrow">
                  <span className="min-w-0 flex-1 truncate">{a.name}{a.mask ? <span className="mask"> ··{a.mask}</span> : null}</span>
                  <button
                    role="switch" aria-checked={a.include_in_spending} className={cn('dk-money-switch', a.include_in_spending && 'on')}
                    aria-label={`Count ${a.name} toward spending`} onClick={() => void e.act(() => setIncludeInSpending(db, a.id, !a.include_in_spending))}
                  />
                </label>
              ))}
              {e.loaded && !accounts.length && <p className="dk-empty">No accounts linked yet.</p>}
            </div>
          </Card>
          <Card title="Older history from a CSV" className="col-span-12 lg:col-span-7">
            <CsvImport accounts={accounts} />
          </Card>
        </div>
      </div>

      {colouring && (
        <SpendPopover anchor={colouring.anchor} onClose={() => setColouring(null)} label={`Colour for ${colouring.c.name}`} width={228}>
          <div className="dk-money-swatches">
            {PALETTE.map((p) => (
              <button
                key={p} className={cn('ui-swatch', colouring.c.color === p && 'on')} style={{ background: p }} aria-label={`Colour ${p}`}
                onClick={() => { const c = colouring.c; setColouring(null); if (c.color !== p) void e.act(() => updateCategory(db, c.id, { color: p })) }}
              />
            ))}
          </div>
        </SpendPopover>
      )}
      <ConfirmSheet
        open={!!deleting} destructive title={`Delete ${deleting?.name}?`}
        message="Its transactions become uncategorized, and its rules and limits go with it. This can’t be undone."
        confirmLabel="Delete" onCancel={() => setDeleting(null)}
        onConfirm={() => { const c = deleting!; setDeleting(null); void e.act(() => deleteCategory(db, c.id)) }}
      />
      {children}
    </DeskPage>
  )
}
