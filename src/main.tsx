import { startCalendars } from './lib/calendars'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist/wght.css'
import '@fontsource/kalam/latin-400.css'
import './styles/tokens.css'
import './styles.css'
import './styles/frame.css'
import './styles/screens.css'
import { init } from './lib/store'
import { App } from './ui/App'
import { initDesktop } from './lib/desktop'
import { startSync, syncUi } from './lib/sync'
import { toast } from './ui/ui'
import { loud, startPost } from './lib/post'
import { growDialogsFromTouch } from './ui/grow'
import { enableTilt } from './ui/tilt'
import { installPress } from './ui/press'
import { applySolid } from './ui/profile'
import { heard } from './ui/Knock'
import { readyKnockSound } from './lib/knock-sound'
import { hearNotificationClicks } from './lib/push'
import { Safe } from './ui/Safe'
import { watchForErrors } from './lib/oops'

watchForErrors()

init().then(() => {
  initDesktop()
  syncUi.notice = m => toast(m, undefined, 7000)
  startSync(); startPost(); startCalendars()
  loud.show = n => toast(`${n.by ?? 'Someone'} knocked: ${n.text}`, () => { location.hash = 'inbox' }, 15_000, 'Open')
  growDialogsFromTouch(document.getElementById('root')!)
  enableTilt()
  installPress()
  applySolid()
  loud.heard = heard; readyKnockSound(); hearNotificationClicks()
  createRoot(document.getElementById('root')!).render(<StrictMode><Safe whole><App /></Safe></StrictMode>)
})

// Open with no internet, and say so when a newer Desk has arrived. Never while developing, or in the desktop app.
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol.startsWith('http') && !('__TAURI_INTERNALS__' in window)) addEventListener('load', () => {
  const had = !!navigator.serviceWorker.controller
  void navigator.serviceWorker.register('./sw.js').catch(() => { /* blocked: it just needs the internet to open */ })
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('Desk was updated', () => location.reload(), 20_000, 'Reload') })
})

try {
  console.log('%cHello from Desk.%c\nYou found the console egg. Try ↑↑↓↓←→←→BA on a board.', 'font:600 15px system-ui;color:#2f4f86', 'font:13px system-ui;color:#6b6963')
} catch { /* no console */ }
