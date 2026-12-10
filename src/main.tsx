import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './ui.css'
import App from './App'
import { trackKeyboard } from './lib/viewport'
import { pinWindow } from './lib/pinWindow'
import { registerServiceWorker } from './lib/sw'
import { markStatusBar } from './lib/statusBar'
import { appTheme, THEMES } from './lib/apps'

if (import.meta.env.PROD) registerServiceWorker().catch((e) => console.warn('Service worker not registered:', e))

// One app, one theme: Money's navy, on the whole document (sheets and toasts render outside the shell).
const root = document.documentElement
root.classList.add('ui-theme')
root.dataset.app = 'money'
for (const [k, v] of Object.entries(appTheme('money'))) root.style.setProperty(k, v)
root.style.background = THEMES.money.page
document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => { m.content = THEMES.money.page })

markStatusBar()
trackKeyboard()
if (matchMedia('(pointer: coarse)').matches) pinWindow()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
