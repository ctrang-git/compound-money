// The month every Money tab shows. One value shared across Net worth, Spending
// and Goals; it starts at the current month whenever the app opens (a fresh
// load, or coming back after an hour in the background), so a month picked
// yesterday never lingers.

import { useSyncExternalStore } from 'react'
import { localDate } from '../date'

const RESUME_RESET_MS = 60 * 60_000

export const currentMonth = () => localDate().slice(0, 7)

let month = currentMonth()
const listeners = new Set<() => void>()
const emit = () => { for (const l of listeners) l() }

export function setMoneyMonth(next: string) {
  const clamped = next > currentMonth() ? currentMonth() : next
  if (clamped === month) return
  month = clamped
  emit()
}

/** Back to the current month, as on opening the app. */
export function resetMoneyMonth() {
  month = currentMonth()
  emit()
}

export const getMoneyMonth = () => month

let hiddenAt: number | null = null
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now()
    else if (hiddenAt != null && Date.now() - hiddenAt >= RESUME_RESET_MS) resetMoneyMonth()
  })
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** The shared month and its setter; `isCurrent` is true for this calendar month. */
export function useMoneyMonth() {
  const m = useSyncExternalStore(subscribe, getMoneyMonth, getMoneyMonth)
  return { month: m, setMonth: setMoneyMonth, isCurrent: m >= currentMonth(), thisMonth: currentMonth() }
}
