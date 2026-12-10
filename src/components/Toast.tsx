import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

type Tone = 'ok' | 'error'
interface Toast { id: number; text: string; tone: Tone; action?: { label: string; run: () => void } }

const Ctx = createContext<(text: string, opts?: { tone?: Tone; action?: Toast['action'] }) => void>(() => {})

/** One pill at the bottom of the window, like a macOS HUD. Errors stay longer. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null)
  const show = useCallback((text: string, opts?: { tone?: Tone; action?: Toast['action'] }) => {
    setToast({ id: Date.now(), text, tone: opts?.tone ?? 'ok', action: opts?.action })
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.tone === 'error' || toast.action ? 6000 : 2600)
    return () => clearTimeout(t)
  }, [toast])

  return (
    <Ctx.Provider value={show}>
      {children}
      {toast && (
        <div
          key={toast.id}
          role="status"
          className={cn(
            'fixed bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+12px)] left-1/2 z-[60] flex max-w-[min(560px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2 text-[13.5px] font-medium shadow-float md:bottom-6 md:text-[12.5px]',
            toast.tone === 'error' ? 'bg-red text-white' : 'bg-label text-window',
          )}
        >
          <span className="truncate">{toast.text}</span>
          {toast.action && (
            <button
              onClick={() => { toast.action!.run(); setToast(null) }}
              className="shrink-0 rounded-full bg-white/20 px-2.5 py-0.5 font-semibold"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  )
}

export const useToast = () => useContext(Ctx)
