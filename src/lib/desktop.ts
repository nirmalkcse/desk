/** Bridges to the desktop app (desktop/preload.cjs). Everything here is a no-op in the browser. */
export interface TrayTask { id: string; title: string; time: string | null; late: boolean }
interface Bridge {
  onQuickAdd(f: () => void): void; onTimerToggle(f: () => void): void; trayTitle(t: string): void; notify(title: string, body: string): void
  /** The tray panel: what's up next, and what it asks of the page. */
  trayState?(s: { next: TrayTask[]; left: number }): void
  onQuickAddText?(f: (text: string) => void): void
  onOpenCard?(f: (id: string) => void): void
}
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as unknown as { deskApp?: Bridge }).deskApp : undefined)
export const isDesktop = () => !!bridge()

export async function initDesktop() {
  const b = bridge(); if (!b) return
  b.onQuickAdd(() => { location.hash = 'desk'; setTimeout(() => dispatchEvent(new Event('desk:quickadd')), 80) })
  b.onTimerToggle(() => dispatchEvent(new Event('desk:timer-toggle')))
  // The tray panel: add from there without opening Desk, open a task from its list, and keep its list current.
  b.onQuickAddText?.(async text => { const { capture } = await import('../ui/bits'); capture(text, null) })
  b.onOpenCard?.(async id => { const { setUI } = await import('../ui/ui'); if (!/^s-|^desk$/.test(location.hash.slice(1))) location.hash = 'desk'; setUI({ card: id }) })
  if (!b.trayState) return
  const [{ getState, subscribe, dueBetween }, { todayKey }] = await Promise.all([import('./store'), import('./dates')])
  let t = 0, last = ''
  const send = () => {
    const today = todayKey(), open = dueBetween(getState(), '', today).filter(c => !c.doneAt && !c.archivedAt)
    open.sort((a, c) => (a.due ?? '').localeCompare(c.due ?? '') || (a.time ?? '99').localeCompare(c.time ?? '99'))
    const next = open.slice(0, 4).map(c => ({ id: c.id, title: c.title, time: c.time, late: !!c.due && c.due < today }))
    const json = JSON.stringify([next, open.length]); if (json === last) return; last = json
    b.trayState!({ next, left: open.length })
  }
  send(); subscribe(() => { clearTimeout(t); t = window.setTimeout(send, 400) })
}

let lastTitle = ''
export async function trayTitle(title: string) {
  const b = bridge(); if (!b || title === lastTitle) return
  lastTitle = title; b.trayTitle(title)
}

/** A native notification on desktop; a browser one only if the tab is hidden and permission was given. */
export async function notify(title: string, body: string) {
  const b = bridge(); if (b) { b.notify(title, body); return }
  try { if (document.hidden && Notification.permission === 'granted') new Notification(title, { body, icon: './icon.svg' }) } catch { /* unsupported */ }
}

/** Ask once, from a click, so focus-end notifications can reach a hidden tab. */
export function askNotifyOnce() {
  try {
    if (isDesktop() || Notification.permission !== 'default' || localStorage.getItem('desk:notify-asked')) return
    localStorage.setItem('desk:notify-asked', '1')
    Notification.requestPermission().catch(() => {})
  } catch { /* unsupported */ }
}
