/*
 * When something breaks, the Desk server you use is told what and where, so it can be fixed.
 * Never what you wrote: only the error itself. Nothing leaves for anyone else, and with no server
 * it simply stays here.
 */
import { apiUrl } from './server'
let told = 0
const seen = new Set<string>()
export function oops(e: unknown, where = '') {
  const err = e instanceof Error ? e : new Error(String(e)), key = err.message + (err.stack ?? '').slice(0, 200)
  if (told >= 5 || seen.has(key) || import.meta.env.DEV) return
  told++; seen.add(key)
  void fetch(apiUrl('api/oops'), { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: err.message, stack: err.stack, where: where || location.hash.replace(/[^#/a-z-].*$/i, ''), version: __DESK_VERSION__ }) }).catch(() => {})
}
export function watchForErrors() {
  addEventListener('error', e => { if (e.error) oops(e.error) })
  addEventListener('unhandledrejection', e => oops(e.reason, 'promise'))
}
