import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist/wght.css'
import '@fontsource/kalam/latin-400.css'
import './styles.css'
import { init } from './lib/store'
import { App } from './ui/App'
import { initDesktop } from './lib/desktop'
import { startSync, syncUi } from './lib/sync'
import { toast } from './ui/ui'
import { growDialogsFromTouch } from './ui/grow'
import { enableTilt } from './ui/tilt'
import { Safe } from './ui/Safe'
import { watchForErrors } from './lib/oops'

watchForErrors()

init().then(() => {
  initDesktop()
  syncUi.notice = m => toast(m, undefined, 7000)
  startSync()
  growDialogsFromTouch(document.getElementById('root')!)
  enableTilt()
  createRoot(document.getElementById('root')!).render(<StrictMode><Safe whole><App /></Safe></StrictMode>)
})

try {
  console.log('%cHello from Desk.%c\nYou found the console egg. Try ↑↑↓↓←→←→BA on a board.', 'font:600 15px system-ui;color:#2f4f86', 'font:13px system-ui;color:#6b6963')
} catch { /* no console */ }
