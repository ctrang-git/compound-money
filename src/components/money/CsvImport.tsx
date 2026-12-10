import { useRef, useState } from 'react'
import { db } from '@/lib/api'
import { detectFormat, FORMATS, parseCsv, readCsv, toImportRows, type CsvFormat, type CsvRow } from '@/lib/money/csvImport'
import { categorizeNow, importCsvRows, plaidStart, type CsvImportResult, type SpendAccount } from '@/lib/money/data'
import { useIsMobile } from '@/lib/useMobile'
import { Btn } from '../desktop/ui'
import { useToast } from '../Toast'
import { errText, MLabel, shortDate } from './ui'
import './desktop/plan.css'

/** The account a file most likely belongs to: same kind, and a mask that appears on its rows. */
function guess(accounts: SpendAccount[], kind: string, cards: Set<string>) {
  const same = accounts.filter((a) => a.kind === kind)
  return same.find((a) => a.mask && cards.has(a.mask)) ?? (same.length === 1 ? same[0] : null)
}

/**
 * Older history from a bank's CSV export, for the months Plaid didn't send.
 * Rows from the day Plaid's history starts are skipped; re-importing a file adds nothing.
 *
 * On the desktop this is the body only (the Categories screen puts it in its own titled
 * card): the same steps with desktop buttons, and the file can be dropped onto it.
 */
export function CsvImport({ accounts }: { accounts: SpendAccount[] }) {
  const mobile = useIsMobile()
  const [dropping, setDropping] = useState(false)
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{ text: string; name: string; format: CsvFormat; cards: Set<string> } | null>(null)
  const [accountId, setAccountId] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ rows: CsvRow[]; start: string | null } | null>(null)
  const [result, setResult] = useState<CsvImportResult | null>(null)
  const [busy, setBusy] = useState(false)

  const read = async (text: string, id: string) => {
    try {
      const [{ rows }, start] = await Promise.all([readCsv(text, id), plaidStart(db, id)])
      setPreview({ rows, start })
    } catch (e) { setPreview(null); toast(errText(e), { tone: 'error' }) }
  }

  const choose = async (f: File) => {
    setResult(null); setPreview(null)
    try {
      const text = await f.text()
      const [header] = parseCsv(text)
      const format = detectFormat(header ?? [])
      const { rows } = await readCsv(text, 'probe')
      const cards = new Set(rows.map((r) => r.card).filter((c): c is string => !!c))
      setFile({ text, name: f.name, format, cards })
      const g = guess(accounts, FORMATS[format].kind, cards)
      setAccountId(g?.id ?? null)
      if (g) await read(text, g.id)
    } catch (e) { setFile(null); toast(errText(e), { tone: 'error' }) }
  }

  const pick = async (id: string) => { setAccountId(id); if (file) await read(file.text, id) }

  const go = async () => {
    if (!preview || !accountId) return
    setBusy(true)
    try {
      const r = await importCsvRows(db, accountId, toImportRows(preview.rows) as unknown as Record<string, unknown>[])
      setResult(r); setPreview(null); setFile(null)
      void categorizeNow(db).catch(() => {})
    } catch (e) { toast(errText(e), { tone: 'error' }) } finally { setBusy(false) }
  }

  const kind = file ? FORMATS[file.format].kind : null
  const choices = accounts.filter((a) => a.kind === kind)
  const dates = preview?.rows.map((r) => r.date).sort() ?? []
  const adding = preview ? preview.rows.filter((r) => !preview.start || r.date < preview.start).length : 0

  if (!mobile) {
    return (
      <div className={`dk-money-p-csv${dropping ? ' over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)}
        onDrop={(e) => { e.preventDefault(); setDropping(false); const f = e.dataTransfer.files?.[0]; if (f && !busy) void choose(f) }}>
        <p className="dk-muted text-[13px] leading-snug">
          {Object.values(FORMATS).map((f) => f.label).join(', ')} exports. Rows from the day Plaid’s history starts are skipped, so nothing counts twice.
        </p>
        <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f) }} />
        {file && (
          <>
            <p className="mt-3 text-[13.5px] font-semibold">{file.name}: {FORMATS[file.format].label}. Which account?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {choices.map((a) => (
                <Btn key={a.id} size="sm" variant={accountId === a.id ? 'primary' : undefined} aria-pressed={accountId === a.id} onClick={() => pick(a.id)}>{a.name}{a.mask ? ` ··${a.mask}` : ''}</Btn>
              ))}
              {!choices.length && <span className="dk-muted text-[13px]">No {kind} account is linked for this file.</span>}
            </div>
          </>
        )}
        {preview && (
          <p className="mt-3 text-[13.5px] tabular-nums">
            {preview.rows.length} rows, {shortDate(dates[0])} to {shortDate(dates[dates.length - 1])}.{' '}
            {preview.start ? `Plaid starts ${shortDate(preview.start)}, so ${adding} rows before that will be added.` : `All ${adding} will be added.`}
          </p>
        )}
        {result && (
          <p className="mt-3 text-[13.5px] tabular-nums">Added {result.inserted}. {result.already_there ? `${result.already_there} were already there. ` : ''}{result.overlap_skipped ? `${result.overlap_skipped} overlapped Plaid and were skipped.` : ''}</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Btn disabled={busy} onClick={() => input.current?.click()}>{file ? 'Choose another file' : 'Choose CSV file'}</Btn>
          {preview && <Btn variant="primary" disabled={busy || !adding || !accountId} onClick={go}>{busy ? 'Importing…' : `Import ${adding}`}</Btn>}
          {!file && <span className="dk-muted text-[12px]">or drop the file here</span>}
        </div>
      </div>
    )
  }

  return (
    <section className="ui-section">
      <MLabel tone="var(--hero-value)">Older history from a CSV</MLabel>
      <div className="ui-card ui-card-pad">
        <p className="ui-row-sub" style={{ whiteSpace: 'normal' }}>
          {Object.values(FORMATS).map((f) => f.label).join(', ')} exports. Rows from the day Plaid’s history starts are skipped, so nothing counts twice.
        </p>
        <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f) }} />

        {file && (
          <>
            <p className="mt-3 text-[14px]">{file.name}: {FORMATS[file.format].label}. Which account?</p>
            <div className="ui-chips mt-2">
              {choices.map((a) => (
                <button key={a.id} className={`ui-chip ${accountId === a.id ? 'on' : ''}`} onClick={() => pick(a.id)}>{a.name}{a.mask ? ` ··${a.mask}` : ''}</button>
              ))}
            </div>
          </>
        )}
        {preview && (
          <p className="mt-3 text-[14px]">
            {preview.rows.length} rows, {shortDate(dates[0])} to {shortDate(dates[dates.length - 1])}.{' '}
            {preview.start ? `Plaid starts ${shortDate(preview.start)}, so ${adding} rows before that will be added.` : `All ${adding} will be added.`}
          </p>
        )}
        {result && (
          <p className="mt-3 text-[14px]">Added {result.inserted}. {result.already_there ? `${result.already_there} were already there. ` : ''}{result.overlap_skipped ? `${result.overlap_skipped} overlapped Plaid and were skipped.` : ''}</p>
        )}
        <div className="mt-3 flex gap-2">
          <button className="ui-chip" disabled={busy} onClick={() => input.current?.click()}>{file ? 'Choose another file' : 'Choose CSV file'}</button>
          {preview && <button className="ui-chip on" disabled={busy || !adding || !accountId} onClick={go}>{busy ? 'Importing…' : `Import ${adding}`}</button>}
        </div>
      </div>
    </section>
  )
}
