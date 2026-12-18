/* What's waiting for you: kept in step with the server, quiet unless someone knocks. */
import { useSyncExternalStore } from 'react'
import { api, getAuth, onAuth } from './auth'
import { hears } from './sync'
import { isDesktop, notify } from './desktop'

export interface Notice { id: string; at: number; kind: string; by: { id: string; name: string; color: number } | null; space: string | null; card: string | null; text: string; seen: boolean }
interface Post { list: Notice[]; waiting: number }
let post: Post = { list: [], waiting: 0 }
const subs = new Set<() => void>(), set = (p: Post) => { post = p; subs.forEach(f => f()) }
export const getPost = () => post
export const usePost = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, getPost, getPost)
export const SAYS: Record<string, (w: string) => string> = { invite: w => `${w} called you into`, assigned: w => `${w} gave you this`, handed: w => `${w} is handing you this`, said: w => `${w} answered`, agreed: w => `${w} said yes`, mention: w => `${w} mentioned you`, reply: w => `${w} answered`, slip: w => `${w} left you a note`, knock: w => `${w} knocked`, asked: w => `${w} needs your yes`, freed: w => `${w} finished what you asked for`, meet: w => `${w} asks you, before a meeting`, ready: () => 'Everyone has answered, and nobody needs to talk', off: w => `${w} called it off. Everything’s settled`, form: w => `${w} sent a request` }
/** Set by the app: something that can't wait. */
export const loud = { show: (_n: { by: string | null; text: string }) => {}, heard: (_m: any) => {} }

export async function refreshPost() { if (!getAuth()) return set({ list: [], waiting: 0 }); try { set(await api<Post>('notices')) } catch { /* offline: what we had */ } }
export function seen(ids?: string[]) { const now = post.list.filter(n => !n.seen && (!ids || ids.includes(n.id))); if (!now.length) return; set({ ...post, list: post.list.map(n => (now.includes(n) ? { ...n, seen: true } : n)) }); void api('notices/seen', 'POST', ids ? { ids } : {}).catch(() => {}) }
export function forget(id: string) { set({ ...post, list: post.list.filter(n => n.id !== id) }); void api(`notices/${id}`, 'DELETE').catch(() => {}) }
/** Let the server hold your messages until this block ends. It tells nobody why. */
export function focusUntil(ends: number) { if (getAuth()) void api('me/focus', 'POST', { ends }).then(() => { if (!ends) void refreshPost() }).catch(() => {}) }
export function startPost() {
  hears.set('notice', m => { void refreshPost(); loud.heard(m); if (m.loud && !m.ring) loud.show({ by: m.by, text: m.text }); if (isDesktop() && (m.loud || m.ring)) void notify(m.ring ? `${m.by ?? 'Someone'} is calling you` : `${m.by ?? 'Someone'} knocked`, m.text) })
  onAuth(() => void refreshPost()); void refreshPost()
  setInterval(() => { if (document.visibilityState === 'visible') void refreshPost() }, 300_000)
}
