/** Bridges to the Tauri desktop shell. Everything here is a no-op in the browser. */
export const isDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export async function initDesktop() {
  if (!isDesktop()) return
  const { listen } = await import('@tauri-apps/api/event')
  await listen('quickadd', () => { location.hash = 'desk'; setTimeout(() => dispatchEvent(new Event('desk:quickadd')), 80) })
  await listen('timer-toggle', () => dispatchEvent(new Event('desk:timer-toggle')))
}

let lastTitle = ''
export async function trayTitle(title: string) {
  if (!isDesktop() || title === lastTitle) return
  lastTitle = title
  const { invoke } = await import('@tauri-apps/api/core')
  invoke('set_tray_title', { title }).catch(() => {})
}

/** A native notification on desktop; a browser one only if the tab is hidden and permission was given. */
export async function notify(title: string, body: string) {
  if (isDesktop()) {
    const n = await import('@tauri-apps/plugin-notification')
    let ok = await n.isPermissionGranted()
    if (!ok) ok = (await n.requestPermission()) === 'granted'
    if (ok) n.sendNotification({ title, body })
    return
  }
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
