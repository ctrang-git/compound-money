// Plaid Link in the browser. Link's script comes from Plaid's CDN, as Plaid requires (WEB-010).
// The link token is remembered across the redirect an OAuth bank makes (OAUTH-003, OAUTH-004);
// that's the one Plaid value ever kept in the browser (DATA-002, DATA-004).

import { api } from '../api'

const SCRIPT = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js'
const PENDING_KEY = 'cm-plaid-link'

interface LinkMeta {
  institution?: { institution_id?: string; name?: string } | null
  link_session_id?: string
}
interface LinkError { error_type?: string; error_code?: string; display_message?: string | null; error_message?: string }
interface Handler { open: () => void; destroy?: () => void }
declare global {
  interface Window {
    Plaid?: {
      create: (o: {
        token: string; receivedRedirectUri?: string
        onSuccess: (publicToken: string, m: LinkMeta) => void
        onExit: (e: LinkError | null, m: LinkMeta & Record<string, unknown>) => void
        onEvent?: (name: string, m: Record<string, unknown>) => void
      }) => Handler
    }
  }
}

function loadScript(): Promise<void> {
  if (window.Plaid) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('Could not load Plaid Link. Check your connection.'))
    document.head.appendChild(s)
  })
}

interface Pending { token: string; itemId: string | null }
const readPending = (): Pending | null => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') } catch { return null } }
const clearPending = () => { try { localStorage.removeItem(PENDING_KEY) } catch { /* private mode */ } }

export const hasPendingLink = () => readPending() != null

/** Link's funnel goes to the server, with the session id Plaid support asks for (CONV-014, CONV-015). Best effort. */
const report = (event: string, metadata: Record<string, unknown>, error?: LinkError | null) => {
  void api('/api/plaid/link-event', { event, metadata, error: error ?? null }).catch(() => {})
}

export interface LinkOutcome { linked: boolean; added?: number }

async function run(pending: Pending, receivedRedirectUri?: string): Promise<LinkOutcome> {
  await loadScript()
  return new Promise((resolve, reject) => {
    const handler = window.Plaid!.create({
      token: pending.token,
      receivedRedirectUri,
      onEvent: (name, m) => { if (['OPEN', 'SELECT_INSTITUTION', 'OPEN_OAUTH', 'SUBMIT_CREDENTIALS', 'ERROR', 'HANDOFF', 'EXIT', 'FAIL_OAUTH', 'CLOSE_OAUTH'].includes(name)) report(name, m) },
      onSuccess: async (publicToken, meta) => {
        clearPending()
        handler.destroy?.()
        try {
          if (pending.itemId) {
            // Update mode: the access token is unchanged, so there's nothing to exchange (ITEM-003).
            await api('/api/plaid/updated', { itemId: pending.itemId })
            resolve({ linked: true })
          } else {
            // Exchanged right away: the public token is single-use and short-lived (GUIDE-013).
            const r = await api<{ results: { added?: number }[] }>('/api/plaid/exchange', {
              public_token: publicToken,
              institution: { id: meta.institution?.institution_id, name: meta.institution?.name },
              link_session_id: meta.link_session_id,
            })
            resolve({ linked: true, added: r.results.reduce((s, x) => s + (x.added ?? 0), 0) })
          }
        } catch (e) { reject(e) }
      },
      onExit: (err, meta) => {
        clearPending()
        handler.destroy?.()
        // No error means they closed Link themselves: nothing to report (WEB-003).
        if (err?.error_code) {
          report('EXIT_ERROR', meta, err)
          reject(new Error(err.display_message || `Plaid couldn’t connect (${err.error_code}). Try again.`))
        } else resolve({ linked: false })
      },
    })
    handler.open()
  })
}

export interface LinkStart { token: string; redirectMissing: string | null }

/** A fresh link token from the server (one per session, DATA-004). */
export async function fetchLinkToken(itemId: string | null): Promise<LinkStart> {
  const r = await api<{ link_token: string; redirect: boolean; redirectUri?: string }>('/api/plaid/link-token', itemId ? { itemId } : {})
  return { token: r.link_token, redirectMissing: r.redirect ? null : r.redirectUri ?? null }
}

/** Opens Link with a token fetched earlier (pre-initialized on screen load, CONV-003). */
export function openLink(start: LinkStart, itemId: string | null): Promise<LinkOutcome> {
  const pending = { token: start.token, itemId }
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(pending)) } catch { /* private mode: only an OAuth return needs it */ }
  return run(pending)
}

/** Fetches a token and opens Link in one go (Reconnect). */
export async function startLink(itemId: string | null): Promise<LinkOutcome> {
  return openLink(await fetchLinkToken(itemId), itemId)
}

/** Picks Link back up on the page an OAuth bank redirects to, with the same token (OAUTH-003). */
export async function resumeLink(href: string): Promise<LinkOutcome> {
  const pending = readPending()
  return pending ? run(pending, href) : { linked: false }
}

export const preloadLink = () => loadScript().catch(() => {})

export const syncNow = () =>
  api<{ results: { item: string; ok: boolean; added?: number; code?: string }[] }>('/api/plaid/sync', {})

export const removeLogin = (itemId: string) => api('/api/plaid/remove', { itemId })

/** The toast after Sync. */
export function syncMessage(r: { results: { ok: boolean; added?: number; item: string }[] }) {
  const n = r.results.reduce((s, x) => s + (x.added ?? 0), 0)
  const failed = r.results.filter((x) => !x.ok).map((x) => x.item)
  const base = `${n} new transaction${n === 1 ? '' : 's'}`
  return failed.length ? `${base}. ${failed.join(', ')} didn’t sync.` : base
}
