import { useEffect, useRef } from 'react'
import { cn } from '@/lib/cn'
import { BottomSheet } from './BottomSheet'

interface Props {
  open: boolean
  title: string
  message: string
  confirmLabel: string
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** An alert-like sheet sized to its content: Return confirms, Escape cancels. */
export function ConfirmSheet({ open, title, message, confirmLabel, destructive, onConfirm, onCancel }: Props) {
  const confirmRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    confirmRef.current?.focus({ preventScroll: true })
    // Capture phase, so Escape cancels only this alert and not the sheet under it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onCancel])

  return (
    <BottomSheet open={open} onClose={onCancel} size="content" label={title}>
      <div role="alertdialog" aria-labelledby="sheet-title" className="px-5 pt-1 pb-4 text-center">
        <h3 id="sheet-title" className="text-[17px] font-semibold">{title}</h3>
        <p className="mt-1.5 text-[15px] text-label-2">{message}</p>
        <div className="mt-5 flex flex-col gap-2">
          <button
            ref={confirmRef}
            onClick={onConfirm}
            className={cn('h-12 rounded-[12px] text-[17px] font-semibold text-on-accent outline-none focus-visible:ring-2 focus-visible:ring-accent/40', destructive ? 'bg-red' : 'bg-accent')}
          >
            {confirmLabel}
          </button>
          <button onClick={onCancel} className="h-12 rounded-[12px] bg-fill text-[17px] font-medium">
            Cancel
          </button>
        </div>
      </div>
    </BottomSheet>
  )
}
