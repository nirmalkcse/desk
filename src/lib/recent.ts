/** What you opened last (cards, spaces, rooms, documents), kept on this device only, newest first. */
export type Recent = { k: 'card' | 'space' | 'room' | 'doc'; id: string; at: number }
const KEY = 'desk:recent'
export function recent(): Recent[] { try { return JSON.parse(localStorage.getItem(KEY) || '[]') as Recent[] } catch { return [] } }
export function touchRecent(k: Recent['k'], id: string) {
  try { localStorage.setItem(KEY, JSON.stringify([{ k, id, at: Date.now() }, ...recent().filter(r => !(r.k === k && r.id === id))].slice(0, 20))) } catch { /* private mode */ }
}

/** One edit apart (a letter missing, extra, wrong, or two swapped): the typos people actually make. */
export function oneOff(a: string, b: string) {
  if (a === b) return true
  const la = a.length, lb = b.length
  if (Math.abs(la - lb) > 1) return false
  let i = 0; while (i < la && i < lb && a[i] === b[i]) i++
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}
/** Every word of the query is in the label, allowing one typo in words of four letters or more. */
export function forgiving(label: string, q: string) {
  const words = label.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return q.split(/\s+/).filter(Boolean).every(w => label.toLowerCase().includes(w) || (w.length >= 4 && words.some(l => oneOff(w, l) || oneOff(w, l.slice(0, w.length)) || oneOff(w, l.slice(0, w.length + 1)))))
}
