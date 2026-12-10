import { useRouteError } from 'react-router'

/** Replaces React Router's developer error page with something usable. */
export function ErrorScreen() {
  const error = useRouteError()
  const message = error instanceof Error ? error.message : String(error)
  console.error(error)
  return (
    <div className="flex h-full items-center justify-center bg-grouped p-8">
      <div className="w-[340px] rounded-[14px] bg-window p-6 text-center shadow-float">
        <h1 className="text-[15px] font-bold">Something went wrong</h1>
        <p className="mt-1.5 text-[12px] break-words text-label-2">{message}</p>
        <button onClick={() => location.reload()} className="mt-4 h-7 w-full rounded-[7px] bg-accent text-[13px] font-semibold text-on-accent">
          Reload
        </button>
      </div>
    </div>
  )
}
