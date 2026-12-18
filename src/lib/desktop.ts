/** Bridges to the desktop app (desktop/preload.cjs). Everything here is a no-op in the browser. */
interface Bridge { onQuickAdd(f: () => void): void; onTimerToggle(f: () => void): void; trayTitle(t: string): void; notify(title: string, body: string): void }
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as unknown as { deskApp?: Bridge }).deskApp : undefined)
export const isDesktop = () => !!bridge()

export async function initDesktop() {
  const b = bridge(); if (!b) return
  b.onQuickAdd(() => { location.hash = 'desk'; setTimeout(() => dispatchEvent(new Event('desk:quickadd')), 80) })
  b.onTimerToggle(() => dispatchEvent(new Event('desk:timer-toggle')))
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
