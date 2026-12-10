// Hide balances: one switch, shared by Net worth and Investments, that masks what
// the owner owns (net worth, assets, cash and investment balances). Debts, changes and
// returns stay visible. Saved on the device so it survives a reload.

import { useSyncExternalStore } from 'react'
import { safeStorage } from '../apps'

const KEY = 'money.hideBalances'
export const MASK = '$•••••'

let hidden = safeStorage()?.getItem(KEY) === '1'
const listeners = new Set<() => void>()

export function setHideBalances(next: boolean) {
  if (next === hidden) return
  hidden = next
  try { safeStorage()?.setItem(KEY, next ? '1' : '0') } catch { /* private window */ }
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const get = () => hidden

/** The switch, its toggle, and `mask`, which swaps a formatted amount for dots while hidden. */
export function useHideBalances() {
  const h = useSyncExternalStore(subscribe, get, get)
  return { hidden: h, toggle: () => setHideBalances(!h), mask: (s: string) => (h ? MASK : s) }
}
