import { useCallback, useEffect, useState } from 'react'
import { api, db } from '@/lib/api'
import { loadLogins } from '@/lib/money/data'
import { removeLogin, startLink } from '@/lib/money/link'
import { syncedLabel } from '@/lib/money/accounts'
import { useToast } from '../Toast'
import { BankTile, errText, InlineConfirm, MLabel, MoneyPage } from './ui'

type Logins = Awaited<ReturnType<typeof loadLogins>>

/** Settings: the banks this app is connected to (reconnect or disconnect), and signing out. */
export function SettingsView() {
  const toast = useToast()
  const [logins, setLogins] = useState<Logins | null>(null)
  const [env, setEnv] = useState<string>('')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try { setLogins(await loadLogins(db)) } catch (e) { toast(errText(e), { tone: 'error' }) }
  }, [toast])
  useEffect(() => {
    void refresh()
    api<{ plaidEnv: string }>('/api/status').then((s) => setEnv(s.plaidEnv)).catch(() => {})
  }, [refresh])

  const reconnect = async (id: string) => {
    setBusy(true)
    try { if ((await startLink(id)).linked) toast('Reconnected') } catch (e) { toast(errText(e), { tone: 'error' }) }
    finally { setBusy(false); await refresh() }
  }
  const remove = async (id: string) => {
    setBusy(true)
    setConfirm(null)
    try { await removeLogin(id); toast('Disconnected') } catch (e) { toast(errText(e), { tone: 'error' }) }
    finally { setBusy(false); await refresh() }
  }
  const signOut = async () => {
    await api('/api/logout', {}).catch(() => {})
    location.href = '/'
  }

  return (
    <MoneyPage title="Settings">
      <MLabel>Connected banks</MLabel>
      <div className="ui-card">
        {logins?.length === 0 && <p className="ui-note p-4">No banks yet. Add one from Net worth.</p>}
        {logins?.map((l) => (
          <div key={l.id}>
            <div className="ui-row-btn" style={{ cursor: 'default' }}>
              <BankTile name={l.institution_name} logo={l.logo} color={l.primary_color} fallback="#5b8cff" />
              <div className="ui-row-main">
                <p className="ui-row-name">{l.institution_name}</p>
                <p className="ui-row-sub">{l.status === 'ok' ? syncedLabel(l.last_synced_at) : l.status === 'login_required' ? 'Needs you to sign in again' : l.error_code === 'ERROR' ? 'Didn’t sync: a problem in this app, not your bank' : `Didn’t sync (${l.error_code})`}</p>
              </div>
              <span className="flex gap-3">
                <button className="ui-top-action" disabled={busy} onClick={() => reconnect(l.id)}>Reconnect</button>
                <button className="ui-top-action" style={{ color: 'var(--bad)' }} disabled={busy} onClick={() => setConfirm(l.id)}>Remove</button>
              </span>
            </div>
            {confirm === l.id && (
              <div className="px-4 pb-4">
                <InlineConfirm
                  title={`Disconnect ${l.institution_name}?`}
                  message="Plaid stops reading this bank, and its accounts and transactions are deleted from this app. Your categories, goals and rules stay. You can link it again later."
                  confirmLabel="Disconnect" destructive onCancel={() => setConfirm(null)} onConfirm={() => remove(l.id)} />
              </div>
            )}
          </div>
        ))}
      </div>

      <section className="ui-section">
        <MLabel>This app</MLabel>
        <div className="ui-card p-4">
          <p className="ui-row-sub" style={{ whiteSpace: 'normal' }}>
            Banks: <b>{env === 'production' ? 'your real banks (Production)' : 'Plaid’s test banks only (practice mode)'}</b>.
            {env !== 'production' && ' To use your real banks: remove the test banks here first, then in Vercel replace PLAID_SECRET with your Production secret and redeploy. The app notices the switch on its own.'}
          </p>
        </div>
      </section>

      <section className="ui-section">
        <button className="ui-primary" onClick={signOut}>Sign out</button>
      </section>
    </MoneyPage>
  )
}
