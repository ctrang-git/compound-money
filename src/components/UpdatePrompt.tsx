import { useEffect, useState } from 'react'
import { applyUpdate, onUpdateReady } from '@/lib/sw'

/** "New version" pill once a newer build's worker is waiting (M1 gate). */
export function UpdatePrompt() {
  const [ready, setReady] = useState(false)
  useEffect(() => onUpdateReady(setReady), [])
  if (!ready) return null
  return (
    <div
      role="status"
      className="fixed top-[calc(var(--safe-top)+8px)] left-1/2 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-full bg-label py-1.5 pr-1.5 pl-4 text-[13px] font-medium whitespace-nowrap text-window shadow-float md:top-auto md:bottom-6"
    >
      New version available
      <button onClick={applyUpdate} className="rounded-full bg-accent px-3 py-1 font-semibold text-on-accent">Reload</button>
    </div>
  )
}
