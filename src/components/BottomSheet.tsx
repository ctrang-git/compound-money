import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { Sheet, useVirtualKeyboard } from 'react-modal-sheet'
import { cn } from '@/lib/cn'
import { useSheetLock, willOpenKeyboard } from '@/lib/scrollLock'
import { useIsMobile } from '@/lib/useMobile'

/**
 * The one sheet every Compound overlay uses: Next Dollar's engine
 * (react-modal-sheet v5 on motion) with Next Dollar's settings
 * (~/Documents/tally/src/components/BottomSheet.jsx) in Compound's colours.
 *
 * - Drag: the whole sheet follows the finger 1:1 and a flick dismisses it.
 *   Content drags it only once scrolled to the top.
 * - detent "default": 100% minus the top safe area minus 34px. `half` clamps
 *   that to about 56% of the screen with maxHeight (the lib owns height, not maxHeight).
 *   `content` sizes to its content (the alert-like confirm).
 * - iOS's sheet curve over 500 ms.
 * - A 56px grab header that holds the title, Cancel and Save, so the keyboard
 *   never covers the action.
 * - The lib's own scroll lock is off (it force-focused a field under a lifted
 *   finger); useSheetLock is Next Dollar's working subset plus its focus
 *   handler.
 * - The lib disables drag while the keyboard is up, so pulling down on the
 *   header (or on content at scroll top) lowers the keyboard first; the next
 *   pull dismisses.
 */
export type SheetSize = 'full' | 'half' | 'content'

const IOS_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1]
// Half the real screen and a bit more (index.css: lvh in the home-screen app,
// where iOS 26's dvh comes up ~59pt short and 52dvh read as under half).
const HALF = 'var(--sheet-half)'
const LOWER_KEYBOARD_PX = 10

const Dismiss = createContext<() => void>(() => {})
/** Close the enclosing sheet with its slide-out; the caller's onClose runs at the end. */
export const useDismiss = () => useContext(Dismiss)

/** A button that closes the enclosing sheet with its slide-out. */
export function SheetClose({ className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const dismiss = useDismiss()
  return <button {...rest} onClick={dismiss} className={className}>{children}</button>
}

/** Sheets portal into SheetRoot (so Money's theme reaches them), else into body. */
const mountPoint = () => document.getElementById('sheet-root') ?? document.body

interface SheetProps {
  open: boolean
  onClose: () => void
  size?: SheetSize
  /** Drawn inside the 56px grab zone, under the grabber. */
  header?: ReactNode
  /** Pinned under the content and above the keyboard (a toolbar). */
  footer?: ReactNode
  label?: string
  /** On the sheet panel: theming hooks such as Money's `ui-sheet-panel`. */
  className?: string
  /** Only the header drags: for content with its own gestures or scrollers. */
  disableContentDrag?: boolean
  /** The content manages its own scrolling (inner lists, a filling textarea). */
  disableScroll?: boolean
  scrollRef?: React.RefObject<HTMLDivElement | null>
  onCloseEnd?: () => void
  children: ReactNode
}

/** A bottom sheet on the phone; the same content as a centred dialog on the desktop. */
export function BottomSheet(props: SheetProps) {
  return useIsMobile() ? <PhoneSheet {...props} /> : <DeskDialog {...props} />
}

/**
 * The desktop's version of a sheet: a centred panel that fades and settles in,
 * closes on Escape or a click outside, and keeps the sheet's header row
 * (Cancel, title, Save) and pinned footer. "content" is the narrow confirm; a
 * sheet that manages its own scrolling gets a fixed height to fill.
 */
function DeskDialog({ open, onClose, size = 'full', header, footer, label, className, disableScroll = false, scrollRef, onCloseEnd, children }: SheetProps) {
  const [closing, setClosing] = useState(false)
  useEffect(() => { if (!open) setClosing(false) }, [open])
  const shown = open && !closing
  const last = useRef({ header, footer, children })
  if (open) last.current = { header, footer, children }
  const drawn = last.current
  const state = useRef({ closing, onClose, onCloseEnd })
  state.current = { closing, onClose, onCloseEnd }

  // Stacked dialogs: only the topmost answers Escape, the backdrop and Tab.
  const token = useRef({})
  const isTop = () => deskStack[deskStack.length - 1] === token.current
  const requestClose = () => setClosing(true)
  const panel = useRef<HTMLDivElement>(null)
  // Where focus was when it opened, read before a field inside can autofocus.
  const returnTo = useRef<Element | null>(null)
  const wasShown = useRef(false)
  if (shown && !wasShown.current) returnTo.current = document.activeElement
  wasShown.current = shown

  useEffect(() => {
    if (!shown) return
    const me = token.current
    deskStack.push(me)
    const node = panel.current
    if (node && !node.contains(document.activeElement)) node.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (deskStack[deskStack.length - 1] !== me) return
      // Focus inside another dialog laid over this one (the search palette, a popover): its keys are its own.
      const at = document.activeElement
      if (at && node && !node.contains(at) && at.closest('[role="dialog"]')) return
      if (e.key === 'Escape') { e.stopPropagation(); setClosing(true) }
      else if (e.key === 'Tab' && node) trapTab(e, node)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      const i = deskStack.lastIndexOf(me)
      if (i >= 0) deskStack.splice(i, 1)
      const active = document.activeElement
      const back = returnTo.current
      if (back instanceof HTMLElement && back.isConnected && (!active || active === document.body || node?.contains(active))) {
        back.focus({ preventScroll: true })
      }
    }
  }, [shown])

  return createPortal(
    <Dismiss.Provider value={requestClose}>
      <AnimatePresence
        onExitComplete={() => {
          const s = state.current
          if (s.closing) { setClosing(false); s.onClose() }
          s.onCloseEnd?.()
        }}
      >
        {shown && (
          <motion.div
            key="dialog"
            className="dk-dialog-back ob-sheet-root"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onMouseDown={(e) => { if (e.target === e.currentTarget && isTop()) requestClose() }}
          >
            <motion.div
              ref={panel}
              role="dialog"
              aria-label={label}
              aria-modal
              tabIndex={-1}
              style={{ outline: 'none' }}
              className={cn('dk-dialog ob-sheet', size === 'content' && 'content', disableScroll && 'fill', className)}
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.985 }}
              transition={{ duration: 0.2, ease: IOS_EASE }}
            >
              <div className="dk-dialog-head" style={{ minHeight: drawn.header ? undefined : 14 }}>{drawn.header}</div>
              <div ref={scrollRef} className={cn('dk-dialog-body', disableScroll && 'fill')}>{drawn.children}</div>
              {drawn.footer && <div className="shrink-0">{drawn.footer}</div>}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Dismiss.Provider>,
    mountPoint(),
  )
}

/** The desktop dialogs now open, bottom first. */
const deskStack: object[] = []

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

/** Tab and Shift+Tab wrap inside the dialog instead of reaching the page behind it. */
function trapTab(e: KeyboardEvent, node: HTMLElement) {
  const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)]
  const active = document.activeElement
  if (!items.length) { e.preventDefault(); node.focus({ preventScroll: true }); return }
  const first = items[0]
  const lastItem = items[items.length - 1]
  const inside = !!active && node.contains(active) && active !== node
  if (e.shiftKey && (!inside || active === first)) { e.preventDefault(); lastItem.focus() }
  else if (!e.shiftKey && (!inside || active === lastItem)) { e.preventDefault(); first.focus() }
}

function PhoneSheet({
  open, onClose, size = 'full', header, footer, label, className, disableContentDrag = false, disableScroll = false,
  scrollRef, onCloseEnd, children,
}: SheetProps) {
  // A close the sheet starts (drag, backdrop, Escape) slides out first and
  // tells the caller at the end, so a caller that unmounts the sheet on close
  // still gets the exit. While it slides, the last content stays drawn.
  const [closing, setClosing] = useState(false)
  useEffect(() => { if (!open) setClosing(false) }, [open])
  const shown = open && !closing
  const requestClose = () => setClosing(true)
  const last = useRef({ header, footer, children })
  if (open) last.current = { header, footer, children }
  const drawn = last.current

  useSheetLock(shown)
  const panel = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // A half sheet with a focused field grows to full, so the field clears the keyboard.
  const [isKeyboardOpen, setKeyboardOpen] = useState(false)
  const watchKeyboard = shown && size === 'half'
  useEffect(() => { if (!watchKeyboard) setKeyboardOpen(false) }, [watchKeyboard])

  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setClosing(true) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shown])

  // Pull down with the keyboard up: lower the keyboard first.
  const pull = useRef<{ y: number; armed: boolean } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    const active = document.activeElement
    if (!willOpenKeyboard(active) || !panel.current?.contains(active)) { pull.current = null; return }
    const inHeader = (e.target as Element).closest('.react-modal-sheet-header-container')
    const atTop = (scrollRef?.current ?? scroller.current)?.scrollTop === 0
    pull.current = { y: e.touches[0].clientY, armed: !!inHeader || (atTop && !disableContentDrag) }
  }
  const onTouchMove = (e: React.TouchEvent) => {
    const p = pull.current
    if (!p?.armed || e.touches[0].clientY - p.y < LOWER_KEYBOARD_PX) return
    pull.current = null
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  const maxHeight = size === 'half' && !isKeyboardOpen ? HALF : undefined
  const containerStyle: CSSProperties = {
    right: 0,
    marginLeft: 'auto',
    marginRight: 'auto',
    maxWidth: 520,
    backgroundColor: 'var(--sheet-bg)',
    color: 'var(--sheet-fg, inherit)',
    borderTopLeftRadius: 'var(--sheet-radius)',
    borderTopRightRadius: 'var(--sheet-radius)',
    boxShadow: 'none',
    ...(maxHeight ? { maxHeight } : {}),
  }

  return (
    <Dismiss.Provider value={requestClose}>
    {watchKeyboard && <KeyboardWatch onChange={setKeyboardOpen} />}
    <Sheet
      isOpen={shown}
      onClose={requestClose}
      onCloseEnd={() => {
        if (closing) { setClosing(false); onClose() }
        onCloseEnd?.()
      }}
      detent={size === 'content' ? 'content' : 'default'}
      tweenConfig={{ ease: IOS_EASE, duration: 0.5 }}
      disableScrollLocking
      mountPoint={mountPoint()}
      className="ob-sheet-root"
      // Above the tab bar and the logger's old layer (40); below toasts (60).
      style={{ zIndex: 51 }}
    >
      <Sheet.Container
        ref={panel}
        role="dialog"
        aria-label={label}
        aria-modal
        className={cn('ob-sheet', className)}
        style={containerStyle}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
      >
        {/* flexShrink 0: the container is a fixed-height flex column and the lib's
            header has no shrink guard, so overflowing content squeezed it. */}
        <Sheet.Header style={{ height: header ? undefined : 56, minHeight: 56, flexShrink: 0, display: 'block' }}>
          <div className="mx-auto pt-1.5 pb-0.5"><div className="mx-auto h-[5px] w-9 rounded-full bg-fill-2" /></div>
          {drawn.header}
        </Sheet.Header>
        <Sheet.Content
          scrollRef={scrollRef ?? scroller}
          disableDrag={disableContentDrag}
          disableScroll={disableScroll}
          // The inner scroller is the element that actually scrolls.
          scrollStyle={{
            overscrollBehavior: 'contain',
            ...(disableScroll ? { display: 'flex', flexDirection: 'column' } : {}),
            // A footer rides the keyboard itself, so the content doesn't pad for it too.
            ...(footer ? { paddingBottom: 0 } : {}),
          }}
        >
          {drawn.children}
          {!footer && !disableScroll && <div aria-hidden style={{ height: 'env(safe-area-inset-bottom)' }} />}
        </Sheet.Content>
        {footer && (
          <div className="shrink-0" style={{ marginBottom: 'var(--keyboard-inset-height, 0px)' }}>
            {drawn.footer}
          </div>
        )}
      </Sheet.Container>
      <Sheet.Backdrop onTap={requestClose} style={{ backgroundColor: 'rgba(0,0,0,0.3)' }} />
    </Sheet>
    </Dismiss.Provider>
  )
}

/**
 * Mounted only while a half sheet is up: the lib's keyboard hook zeroes the
 * shared --keyboard-inset-height whenever an instance is disabled, so idle
 * sheets must not hold one.
 */
function KeyboardWatch({ onChange }: { onChange: (open: boolean) => void }) {
  const { isKeyboardOpen } = useVirtualKeyboard()
  useEffect(() => onChange(isKeyboardOpen), [isKeyboardOpen, onChange])
  return null
}

/**
 * The header row iOS sheets use: Cancel on the left, the title, the action on
 * the right. With no action there is no Cancel: a drag or a backdrop tap closes.
 */
export function SheetHeaderRow({ title, onCancel, cancelLabel = 'Cancel', action }: {
  title?: ReactNode
  /** true: Cancel just closes the sheet (with its slide-out). */
  onCancel?: (() => void) | true
  cancelLabel?: string
  action?: ReactNode
}) {
  const dismiss = useDismiss()
  const cancel = onCancel === true ? dismiss : onCancel
  return (
    <div className="grid h-11 grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 text-[17px]">
      <span className="justify-self-start">
        {cancel && <button onClick={cancel} className="text-[17px] text-accent">{cancelLabel}</button>}
      </span>
      <span className="truncate text-center font-semibold">{title}</span>
      <span className="justify-self-end">{action}</span>
    </div>
  )
}
