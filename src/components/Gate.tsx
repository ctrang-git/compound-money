import { useEffect, useState, type ReactNode } from 'react'
import { api, SIGNED_OUT } from '@/lib/api'

interface Problem { name: string; problem: string; fix: string }
interface Status { problems: Problem[]; database: string; firstRun: boolean; signedIn: boolean; minPassword: number; plaidEnv: string | null }

/**
 * What stands between opening the app and using it: a setup checklist while something
 * is missing, then (first run only) choosing a password, then signing in, then the app.
 * Each screen says exactly what to do, so a person can finish setup with no other guide.
 */
export function Gate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<Status>('/api/status').then(setStatus).catch((e) => setError(e instanceof Error ? e.message : String(e)))
    const out = () => setStatus((s) => (s ? { ...s, signedIn: false } : s))
    window.addEventListener(SIGNED_OUT, out)
    return () => window.removeEventListener(SIGNED_OUT, out)
  }, [])

  if (error) return <Panel title="Can’t reach the app" body={<p>{error}</p>} action={<button className="ui-primary gold" onClick={() => location.reload()}>Try again</button>} />
  if (!status) return null
  if (status.problems.length || status.database !== 'ok') return <Setup status={status} />
  const done = () => setStatus({ ...status, firstRun: false, signedIn: true })
  if (status.firstRun) return <CreatePassword min={status.minPassword} onDone={done} />
  if (!status.signedIn) return <SignIn onDone={done} plaidEnv={status.plaidEnv} />
  return <>{children}</>
}

function Panel({ title, body, action }: { title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="ui-theme flex min-h-full items-center justify-center p-6" data-app="money">
      <div className="w-full max-w-[420px]">
        <h1 className="mb-3 text-[24px] font-bold text-label">{title}</h1>
        <div className="space-y-3 text-[15px] leading-relaxed text-label-2">{body}</div>
        {action && <div className="mt-6">{action}</div>}
      </div>
    </div>
  )
}

function Setup({ status }: { status: Status }) {
  return (
    <Panel
      title="Almost there"
      body={<>
        <p>Your app is running but can’t start yet. Fix what’s below, then press Check again.</p>
        <ol className="list-decimal space-y-3 pl-5">
          {status.problems.map((p) => (
            <li key={p.name}><b className="text-label">{p.name}</b> {p.problem}. {p.fix}</li>
          ))}
          {status.database !== 'ok' && !status.problems.some((p) => p.name === 'Database') && (
            <li><b className="text-label">Database</b> can’t be reached ({status.database}). In Vercel: your project → Storage, check the Neon database is connected to this project. Then Deployments → the top one → ⋯ → Redeploy.</li>
          )}
        </ol>
      </>}
      action={<button className="ui-primary gold" onClick={() => location.reload()}>Check again</button>}
    />
  )
}

const field = 'h-12 w-full rounded-xl bg-[var(--tile)] px-4 text-[17px] text-label outline-none'
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

function CreatePassword({ min, onDone }: { min: number; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mismatch = again.length > 0 && again !== password
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== again) return setError('The two passwords don’t match.')
    setBusy(true)
    setError(null)
    try {
      await api('/api/setup', { password, timezone: timezone() })
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  return (
    <Panel
      title="Your app is ready"
      body={<form onSubmit={submit} className="space-y-3">
        <p>Choose a password for it. You’ll type this to open the app on any device, so pick one you’ll remember and haven’t used anywhere else.</p>
        <input type="password" autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} placeholder={`Password (${min}+ characters)`} />
        <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={field} placeholder="Type it again" />
        {(error || mismatch) && <p className="text-[14px]" style={{ color: 'var(--bad)' }}>{error ?? 'The two passwords don’t match yet.'}</p>}
        <button className="ui-primary gold" disabled={busy || password.length < min || password !== again}>{busy ? 'Saving…' : 'Save and open'}</button>
      </form>}
    />
  )
}

function SignIn({ onDone, plaidEnv }: { onDone: () => void; plaidEnv: string | null }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/api/login', { password, timezone: timezone() })
      onDone()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  return (
    <Panel
      title="Compound Money"
      body={<form onSubmit={submit} className="space-y-3">
        <p>Enter your password.</p>
        <input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} placeholder="Password" />
        {error && <p className="text-[14px]" style={{ color: 'var(--bad)' }}>{error}</p>}
        <button className="ui-primary gold" disabled={busy || !password}>{busy ? 'Opening…' : 'Open'}</button>
        {plaidEnv === 'sandbox' && <p className="text-[13px]">Practice mode: only Plaid’s test banks connect.</p>}
      </form>}
    />
  )
}
