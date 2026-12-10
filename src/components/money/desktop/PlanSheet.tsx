// Money's sheets on the desktop. The phone gets the sheet it always had; the
// desktop's dialog gains what a pointer and a keyboard expect: a close button
// when there is no Cancel, a real Save button, and Enter to save.

import type { KeyboardEvent, ReactNode } from 'react'
import { useIsMobile } from '@/lib/useMobile'
import { BottomSheet, SheetClose, SheetHeaderRow, type SheetSize } from '../../BottomSheet'
import { Sheet } from '../../Sheet'
import { SHEET } from '../ui'
import './plan.css'

/** The panel class for a Money sheet: on the desktop it also takes the dialog's pointer styles. */
export const sheetClass = (mobile: boolean) => (mobile ? SHEET : `${SHEET} dk-money-p-dlg`)

/** A Money sheet: `Sheet` on the phone, unchanged. On the desktop the same content in a dialog with a close button (or Cancel beside the action). */
export function MoneySheet({ open, onClose, title, action, size, children }: {
  open: boolean; onClose: () => void; title?: ReactNode; action?: ReactNode; size: SheetSize; children: ReactNode
}) {
  const mobile = useIsMobile()
  if (mobile) return <Sheet open={open} onClose={onClose} title={title} action={action} className={SHEET} size={size}>{children}</Sheet>
  return (
    <BottomSheet open={open} onClose={onClose} size={size} className={sheetClass(false)} label={typeof title === 'string' ? title : undefined}
      header={(
        <SheetHeaderRow title={title} onCancel={action ? true : undefined}
          action={action ?? <SheetClose className="ui-sheet-x" aria-label="Close" title="Close (Esc)">✕</SheetClose>} />
      )}>
      {children}
    </BottomSheet>
  )
}

/** The Save in a form sheet's header: the phone's gold text button, a filled button on the desktop. */
export function SheetSave({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const mobile = useIsMobile()
  if (mobile) return <button className="text-[15px] font-bold" style={{ color: 'var(--hero-value)' }} disabled={disabled} onClick={onClick}>Save</button>
  return <button className="dk-btn primary sm" disabled={disabled} onClick={onClick} title="Save (Enter)">Save</button>
}

/** Desktop only: Enter in a field runs `run` (a form's Save, a ledger's Add). Undefined on the phone, where the keyboard's return key must not save. */
export function useEnterKey(run: () => void) {
  const mobile = useIsMobile()
  if (mobile) return undefined
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' || e.repeat || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return
    if ((e.target as HTMLElement).tagName !== 'INPUT') return
    e.preventDefault()
    run()
  }
}
