import { useSyncExternalStore } from 'react'
import { apiUrl } from './server'

export interface Account { id: string; name: string; color: number; email: string }
export interface SpaceRef { id: string; name: string; role: 'owner' | 'editor' | 'viewer'; org?: string | null }
export interface OrgRef { id: string; name: string; role: 'owner' | 'admin' | 'member' | 'guest'; /** Something to do before its spaces open. */ needs?: 'two-step' }
interface Auth { token: string; user: Account }

const KEY = 'desk:auth'
let auth: Auth | null = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } })()
const subs = new Set<() => void>()
const set = (a: Auth | null) => {
  auth = a
  try { a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY) } catch { /* storage blocked */ }
  subs.forEach(f => f())
}
export const getAuth = () => auth
export const onAuth = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useAuth = () => useSyncExternalStore(onAuth, getAuth, getAuth)

export class ApiError extends Error { constructor(public status: number, public code: string) { super(code) } }

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(apiUrl(`api/${path}`), {
      method,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch { throw new ApiError(0, 'offline') }
  const j = await r.json().catch(() => null) as (T & { error?: string }) | null
  if (!r.ok || !j) {
    // Our session ended (expired or signed out elsewhere): forget it locally too.
    if (r.status === 401 && auth && !path.startsWith('auth/')) set(null)
    throw new ApiError(r.status, j?.error ?? (r.status === 404 || !j ? 'offline' : 'failed'))
  }
  return j
}

export const AUTH_MESSAGE: Record<string, string> = {
  'wrong-login': 'Email or password is wrong',
  'email-taken': 'Account exists. Sign in.',
  'weak-password': '8+ characters',
  'bad-email': 'Check the email',
  'bad-name': 'Add your name',
  'slow-down': 'Too many tries. Wait a minute.',
  offline: 'Server unreachable',
  failed: 'Something went wrong',
}

type Session = { token: string; user: Account; spaces: SpaceRef[] }
export async function signUp(name: string, email: string, password: string, color: number) {
  const r = await api<Session>('auth/signup', 'POST', { name, email, password, color }); set({ token: r.token, user: r.user }); return r.spaces
}
export async function signIn(email: string, password: string) {
  const r = await api<Session>('auth/login', 'POST', { email, password }); set({ token: r.token, user: r.user }); return r.spaces
}
export async function signOut() { try { await api('auth/logout', 'POST') } catch { /* already gone */ } set(null) }
export interface Me { user: Account; spaces: SpaceRef[]; orgs: OrgRef[]; verified: boolean; twoStep: boolean; hasPassword: boolean }
export async function refreshMe() { const r = await api<Me>('me'); if (auth && JSON.stringify(auth.user) !== JSON.stringify(r.user)) set({ ...auth, user: r.user }); return r }
export async function updateMe(p: { name?: string; color?: number }) { const r = await api<{ user: Account }>('me', 'PATCH', p); if (auth) set({ ...auth, user: r.user }) }
