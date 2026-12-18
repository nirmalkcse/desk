/**
 * How this server lets people in, asked once per visit. Kept apart from the sign-in screens so the app shell
 * can decide whether to open on the front door without loading them. `false` means there's no server to ask.
 */
import { useEffect, useState } from 'react'
import { api } from './auth'

export interface Ways { signup: 'open' | 'invite'; mail: boolean; door?: boolean; ways: { id: string; name: string }[] }
let known: Ways | false | null = null
const subs = new Set<(w: Ways | false) => void>()
let asking = false
function ask() {
  if (known !== null || asking) return
  asking = true
  void api<Ways>('auth/ways').then(w => w, () => false as const).then(w => { known = w; asking = false; subs.forEach(f => f(w)) })
}
export function useWays(): Ways | false | null {
  const [w, set] = useState(known)
  useEffect(() => { if (known !== null) { set(known); return } subs.add(set); ask(); return () => { subs.delete(set) } }, [])
  return w
}
