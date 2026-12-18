import { useSyncExternalStore } from 'react'
import { apiUrl } from './server'

export interface Account { id: string; name: string; color: number; email: string; photo?: string | null }
export interface SpaceRef { id: string; name: string; role: 'owner' | 'editor' | 'commenter' | 'viewer'; org?: string | null }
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

/** Like api, for answers that aren't JSON. */
export async function apiText(path: string): Promise<string> { const r = await fetch(apiUrl(`api/${path}`), { headers: auth ? { authorization: `Bearer ${auth.token}` } : {} }); if (!r.ok) throw new ApiError(r.status, 'failed'); return r.text() }

export const AUTH_MESSAGE: Record<string, string> = {
  'wrong-code': 'That code isn’t right. Codes change every 30 seconds.',
  'start-again': 'That took too long. Start again.',
  'wrong-password': 'That isn’t your current password',
  'sign-in-again': 'Sign in again first, then try this',
  'link-used': 'That link has been used, or has expired. Ask for a new one.',
  'invite-only': 'You need an invitation to join this Desk',
  'use-company-sign-in': 'Your organisation uses its own sign-in. Choose it above.',
  'passkey-failed': 'That passkey didn’t work',
  'passkey-cancelled': 'No passkey was used',
  'required-by-organisation': 'Your organisation asks for this, so it stays on',
  'last-owner': 'You’re the only owner of something shared. Make someone else an owner first.',
  'no-mail': 'This Desk can’t send email. Ask whoever runs it for a link.',
  'no-guests': 'This organisation doesn’t allow guests',
  forbidden: 'You don’t have permission for that',
  'wrong-login': 'Email or password is wrong',
  'email-taken': 'Account exists. Sign in.',
  'weak-password': '8+ characters',
  'bad-email': 'Check the email',
  'bad-name': 'Add your name',
  'slow-down': 'Too many tries. Wait a minute.',
  offline: 'Server unreachable',
  failed: 'Something went wrong',
}

export type Session = { token: string; user: Account; spaces: SpaceRef[]; orgs: OrgRef[] }
export const enter = (r: Session) => set({ token: r.token, user: r.user })
export async function signOut() { try { await api('auth/logout', 'POST') } catch { /* already gone */ } set(null) }
export interface Me { user: Account; spaces: SpaceRef[]; orgs: OrgRef[]; verified: boolean; twoStep: boolean; hasPassword: boolean; /** Runs this server. */ admin?: boolean }
export async function refreshMe() { const r = await api<Me>('me'); if (auth && JSON.stringify(auth.user) !== JSON.stringify(r.user)) set({ ...auth, user: r.user }); return r }
export async function updateMe(p: { name?: string; color?: number }) { const r = await api<{ user: Account }>('me', 'PATCH', p); if (auth) set({ ...auth, user: r.user }) }
