import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// A leaf module on purpose: the app screens import DeskActions, and the shell
// imports the app list, which imports the app screens. Keeping the slot here
// (no app imports) keeps that from closing a cycle (see SheetRoot, PR 76).

/** Where a page puts its own buttons: the right of the desktop app bar. Null on the phone. */
export const ActionSlot = createContext<HTMLElement | null>(null)

/** A page's actions (New task, the month, Settings), drawn in the app bar. Renders nothing on the phone. */
export function DeskActions({ children }: { children: ReactNode }) {
  const slot = useContext(ActionSlot)
  return slot ? createPortal(children, slot) : null
}
