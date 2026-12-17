import { uid } from '../lib/store'
import { getAuth } from '../lib/auth'

export interface Me { id: string; name: string; color: number }
const KEY = 'desk:me'

export function getMe(): Me {
  // Signed in: rooms show your account name and colour.
  const a = getAuth()
  if (a) return { id: a.user.id, name: a.user.name, color: a.user.color }
  try {
    const m = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (m?.id) return m
  } catch { /* storage blocked */ }
  return { id: uid(), name: '', color: Math.floor(Math.random() * 8) }
}
export function saveMe(m: Me) { try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* ignore */ } }
/** First letters of the first two real words (“Capstone · Fintech app” → CF). */
export const initials = (n: string) => n.trim().split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).slice(0, 2).map(w => (w.match(/[\p{L}\p{N}]/u)?.[0] ?? '').toUpperCase()).join('') || '?'
