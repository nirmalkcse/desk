/** Reach me when Desk is closed: the browser's own push channel, asked for only when it matters. */
import { api } from './auth'

export const canPush = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const reg = () => navigator.serviceWorker.ready
export async function pushing(): Promise<boolean> { if (!canPush() || Notification.permission !== 'granted') return false; try { return !!await (await reg()).pushManager.getSubscription() } catch { return false } }
/** Turn it on (asking the browser for permission, from a click) or off. Says whether it ended up on. */
export async function setPushing(on: boolean): Promise<boolean> {
  if (!canPush()) return false
  const r = await reg(), had = await r.pushManager.getSubscription()
  if (!on) { if (had) { await api('push/subscribe', 'DELETE', { endpoint: had.endpoint }).catch(() => {}); await had.unsubscribe().catch(() => {}) } return false }
  if ((await Notification.requestPermission()) !== 'granted') return false
  const { key } = await api<{ key: string }>('push/key')
  const sub = had ?? await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)) })
  await api('push/subscribe', 'POST', sub.toJSON()); return true
}
/** While Desk is open but hidden: a system notification (with actions where the browser has them), silent, because Desk plays its own sound. */
export function osNotify(m: { title: string; body: string; tag: string; url: string; ring?: boolean; id?: string }) {
  if (!canPush() || !document.hidden || Notification.permission !== 'granted') return
  const sw = navigator.serviceWorker.controller
  if (sw) sw.postMessage({ t: 'notify', m }); else try { new Notification(m.title, { body: m.body, tag: m.tag, silent: true, icon: './icon-192.png' }) } catch { /* unsupported */ }
}
/** A notification was clicked: go where it points. */
export function hearNotificationClicks() { if (canPush()) navigator.serviceWorker.addEventListener('message', e => { if (e.data?.t === 'go' && typeof e.data.url === 'string' && e.data.url.startsWith(location.origin)) location.href = e.data.url }) }
