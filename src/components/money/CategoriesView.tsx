import { useCallback, useEffect, useState } from 'react'
import { Sheet } from '../Sheet'
import { useNavigate } from 'react-router'
import { db } from '@/lib/api'
import { localDate } from '@/lib/date'
import { incomeBudgetFor, limitFor, type IncomeBudget } from '@/lib/money/spending'
import { DEFAULT_ICON, ICON_CHOICES, PALETTE } from '@/lib/money/nextDollar'
import {
  addCategory, categorizeNow, deleteCategory, loadCategories, loadSpending, setIncludeInSpending, setIncomeBudget, setLimit, updateCategory,
  type Category, type SpendAccount, type Txn,
} from '@/lib/money/data'
import type { Limit } from '@/lib/money/spending'
import { moved, orderPatches } from '@/lib/money/categoryOrder'
import { FIXED_ICON } from '@/lib/money/txnRows'
import { useIsMobile } from '@/lib/useMobile'
import { ConfirmSheet } from '../ConfirmSheet'
import { CsvImport } from './CsvImport'
import { SpendCategories } from './desktop/SpendCategories'
import { useToast } from '../Toast'
import { errText, MLabel, MoneyPage, MTile, SHEET } from './ui'

/** The Categories editor's state and writes, shared by the phone's list and the desktop's table (desktop/SpendCategories). */
function useCategoriesEditor() {
  const toast = useToast()
  const navigate = useNavigate()
  const month = localDate().slice(0, 7)
  const [cats, setCats] = useState<Category[]>([])
  const [limits, setLimits] = useState<Limit[]>([])
  const [income, setIncome] = useState<IncomeBudget[]>([])
  const [accounts, setAccounts] = useState<SpendAccount[]>([])
  // This month's rows: the desktop shows what each category has spent beside its limit.
  const [txns, setTxns] = useState<Txn[]>([])
  const [loaded, setLoaded] = useState(false)
  const [name, setName] = useState('')
  const [removing, setRemoving] = useState<Category | null>(null)
  const [styling, setStyling] = useState<Category | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([loadCategories(db), loadSpending(db, month)])
      setCats(c.categories); setLimits(c.limits); setIncome(c.income); setAccounts(s.accounts); setTxns(s.txns); setLoaded(true)
    } catch (e) { toast(errText(e), { tone: 'error' }) }
  }, [month, toast])
  useEffect(() => { void refresh() }, [refresh])

  const act = async (fn: () => Promise<unknown>) => {
    try { await fn() } catch (e) { toast(errText(e), { tone: 'error' }) }
    await refresh()
  }

  const add = () => act(async () => {
    const clean = name.trim()
    if (!clean) return
    if (cats.some((c) => c.name.toLowerCase() === clean.toLowerCase())) throw new Error(`${clean} already exists`)
    await addCategory(db, clean, PALETTE[cats.length % PALETTE.length], cats.length)
    setName('')
    // Rows waiting for a first category get sorted now rather than at the next sync.
    void categorizeNow(db).then((r) => { if (r.looked) toast(`Sorted ${r.looked - r.review} transactions, ${r.review} to review`) }).catch(() => {})
  })

  const saveLimit = (c: Category, text: string) => {
    const v = text.trim() === '' ? null : Number(text.replace(/[$,]/g, ''))
    if (v != null && (!Number.isFinite(v) || v < 0)) return toast('Enter a dollar amount, or leave it empty for no limit', { tone: 'error' })
    if (v === limitFor(limits, c.id, month)) return
    void act(() => setLimit(db, c.id, month, v))
  }

  const incomeBudget = incomeBudgetFor(income, month)
  const saveIncome = (text: string) => {
    const v = text.trim() === '' ? null : Number(text.replace(/[$,]/g, ''))
    if (v != null && (!Number.isFinite(v) || v < 0)) return toast('Enter a dollar amount, or leave it empty for no income budget', { tone: 'error' })
    if ((v || null) === incomeBudget) return
    void act(() => setIncomeBudget(db, month, v))
  }

  // Desktop: the order is sort_order, renumbered so only the rows that moved are written. Shown at once, settled by the reload.
  const reorder = (from: number, to: number) => {
    const next = moved(cats, from, to)
    const patches = orderPatches(next)
    if (!patches.length) return
    setCats(next.map((c, i) => ({ ...c, sort_order: i })))
    void act(() => Promise.all(patches.map((p) => updateCategory(db, p.id, { sort_order: p.sort_order }))))
  }

  return {
    month, navigate, toast, cats, limits, income, accounts, txns, loaded, name, setName, removing, setRemoving, styling, setStyling,
    act, add, saveLimit, incomeBudget, saveIncome, reorder,
  }
}

export type CategoriesEditor = ReturnType<typeof useCategoriesEditor>

/** Spending → gear: the owner's categories, each with an optional limit from this month on, and which accounts count. */
export function CategoriesView() {
  const e = useCategoriesEditor()
  const mobile = useIsMobile()
  const { month, navigate, cats, limits, accounts, name, setName, removing, setRemoving, styling, setStyling, act, add, saveLimit, incomeBudget, saveIncome } = e

  const iconSheet = styling && (
    <IconSheet c={styling} onClose={() => setStyling(null)}
      onSave={(patch) => { const c = styling; setStyling(null); void act(() => updateCategory(db, c.id, patch)) }} />
  )
  if (!mobile) return <SpendCategories e={e}>{iconSheet}</SpendCategories>

  return (
    <MoneyPage title="Categories" action={<button className="ui-top-action" onClick={() => navigate('/money/spending')}>Done</button>}>
      <p className="ui-note" style={{ padding: '0 4px', marginTop: 4 }}>Tap an icon to change it. A limit applies from this month on; past months keep theirs. Leave it empty to track without a cap.</p>

      <div className="ui-card mt-4">
        <div className="ui-row">
          <MTile icon={FIXED_ICON.moneyIn} color="#4ade9b" />
          <div className="ui-row-main"><p className="ui-row-name">Income</p><p className="ui-row-sub">Expected each month</p></div>
          <input className="ui-input-sm" inputMode="decimal" placeholder="No budget" defaultValue={incomeBudget ?? ''} key={`income-${incomeBudget}`} aria-label="Income budget"
            onBlur={(e) => saveIncome(e.target.value)} />
        </div>
      </div>

      <div className="ui-card mt-4">
        {cats.map((c) => {
          const limit = limitFor(limits, c.id, month)
          return (
            <div key={c.id} className="ui-row" style={{ opacity: c.hidden ? 0.5 : 1 }}>
              <button onClick={() => setStyling(c)} aria-label={`Change ${c.name} icon and colour`}><MTile icon={c.icon} color={c.color} /></button>
              <input className="ui-input flex-1" style={{ height: 34, background: 'transparent', padding: 0 }} defaultValue={c.name} aria-label="Name"
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) void act(() => updateCategory(db, c.id, { name: v })) }} />
              <input className="ui-input-sm" inputMode="decimal" placeholder="No limit" defaultValue={limit ?? ''} key={`${c.id}-${limit}`} aria-label={`${c.name} limit`}
                onBlur={(e) => saveLimit(c, e.target.value)} />
              <button className="ui-link" onClick={() => setRemoving(c)} aria-label={`More for ${c.name}`}>⋯</button>
            </div>
          )
        })}
        <div className="ui-row">
          <MTile icon={DEFAULT_ICON} />
          <input className="ui-input flex-1" placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void add() }} />
          <button className="ui-link" onClick={add} disabled={!name.trim()}>Add</button>
        </div>
      </div>

      <section className="ui-section">
        <MLabel tone="var(--accent)">Accounts that count toward spending</MLabel>
        <div className="ui-card">
          {accounts.map((a) => (
            <label key={a.id} className="ui-row">
              <span className="ui-row-main"><span className="ui-row-name">{a.name}{a.mask ? <span className="ui-row-mask"> ··{a.mask}</span> : null}</span></span>
              <input type="checkbox" checked={a.include_in_spending} onChange={(e) => act(() => setIncludeInSpending(db, a.id, e.target.checked))} />
            </label>
          ))}
        </div>
      </section>

      <CsvImport accounts={accounts} />

      {iconSheet}

      <ConfirmSheet
        open={!!removing}
        title={removing?.hidden ? `Show ${removing?.name}?` : `Hide ${removing?.name}?`}
        message={removing?.hidden ? 'It comes back on Limits and in the picker.' : 'Hidden categories keep their history but leave Limits and the picker. To delete it for good, hide it first, then choose again.'}
        confirmLabel={removing?.hidden ? 'Show' : 'Hide'}
        onCancel={() => setRemoving(null)}
        onConfirm={() => { const c = removing!; setRemoving(null); void act(() => updateCategory(db, c.id, { hidden: !c.hidden })) }}
      />
      {cats.some((c) => c.hidden) && (
        <section className="ui-section">
          <MLabel tone="var(--bad)">Delete a hidden category</MLabel>
          <div className="ui-card">
            {cats.filter((c) => c.hidden).map((c) => (
              <DeleteRow key={c.id} c={c} onDelete={() => act(() => deleteCategory(db, c.id))} />
            ))}
          </div>
        </section>
      )}
    </MoneyPage>
  )
}

function DeleteRow({ c, onDelete }: { c: Category; onDelete: () => void }) {
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="ui-row">
      <span className="ui-row-main ui-row-name">{c.name}</span>
      <button className="ui-link ui-danger" onClick={() => setConfirm(true)}>Delete</button>
      <ConfirmSheet open={confirm} destructive title={`Delete ${c.name}?`} message="Its transactions become uncategorized, and its rules and limits go with it. This can’t be undone."
        confirmLabel="Delete" onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); onDelete() }} />
    </div>
  )
}

/** The first character a person would call one emoji (flags and skin tones included), or null. */
export function firstEmoji(text: string): string | null {
  const t = text.trim()
  if (!t) return null
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  const first = seg ? seg.segment(t)[Symbol.iterator]().next().value?.segment ?? null : Array.from(t)[0]
  return first && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(first) ? first : null
}

/** Next Dollar's icon grid, any emoji typed in, and the colour. */
function IconSheet({ c, onClose, onSave }: { c: Category; onClose: () => void; onSave: (patch: { icon: string; color: string }) => void }) {
  const [icon, setIcon] = useState(c.icon)
  const [color, setColor] = useState(c.color)
  const [typed, setTyped] = useState('')
  const own = firstEmoji(typed)
  const desk = !useIsMobile()
  return (
    <Sheet open onClose={onClose} title={c.name} className={desk ? `${SHEET} dk-money-dialog` : SHEET} size="half"
      action={<button className="text-[15px] font-bold" style={{ color: 'var(--hero-value)' }} onClick={() => onSave({ icon, color })}>Save</button>}>
      <div className="ui-sheet">
        <div className="mt-3 flex justify-center"><MTile icon={icon} color={color} size={64} /></div>
        <span className="ui-label">Icon</span>
        <div className="ui-icons">
          {ICON_CHOICES.map((e) => (
            <button key={e} className={icon === e ? 'on' : ''} onClick={() => setIcon(e)} aria-label={`Icon ${e}`}>{e}</button>
          ))}
        </div>
        <span className="ui-label">Or any emoji</span>
        <div className="flex gap-2">
          <input className="ui-input flex-1" placeholder="Type or paste an emoji" value={typed} aria-label="Any emoji"
            onChange={(e) => { setTyped(e.target.value); const f = firstEmoji(e.target.value); if (f) setIcon(f) }}
            onKeyDown={desk ? (e) => { if (e.key === 'Enter') onSave({ icon, color }) } : undefined} />
        </div>
        {typed.trim() && !own && <p className="ui-row-sub mt-2">That isn’t an emoji.</p>}
        <span className="ui-label">Colour</span>
        <div className="ui-chips">
          {PALETTE.map((p) => (
            <button key={p} className={`ui-swatch ${color === p ? 'on' : ''}`} style={{ background: p }} onClick={() => setColor(p)} aria-label={`Colour ${p}`} />
          ))}
        </div>
      </div>
    </Sheet>
  )
}
