/** Small, testable pieces of the room chat. */

/** Split a message into plain text and links. Trailing punctuation stays out of the link. */
export function links(t: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = []
  let at = 0
  for (const m of t.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let u = m[0].replace(/[.,!?;:'’”]+$/, '')
    // Keep a closing bracket only if the link opened one.
    while (u.endsWith(')') && u.split('(').length < u.split(')').length) u = u.slice(0, -1)
    if (!URL.canParse(u)) continue
    if (m.index > at) out.push({ text: t.slice(at, m.index) })
    out.push({ text: u, url: u })
    at = m.index + u.length
  }
  if (at < t.length) out.push({ text: t.slice(at) })
  return out
}

interface Reacts { get(k: string): number | undefined; set(k: string, v: number): unknown; delete(k: string): void; forEach(f: (v: number, k: string) => void): void }
/** One entry per person, emoji and message, so two people reacting at once never overwrite each other. */
const keyOf = (msg: string, e: string, user: string) => `${msg}|${e}|${user}`

export function reactionsFor(m: Reacts, msg: string): [string, string[]][] {
  const by = new Map<string, { at: number; who: string[] }>()
  m.forEach((at, k) => {
    const [id, e, user] = k.split('|')
    if (id !== msg) return
    const x = by.get(e) ?? { at, who: [] }
    x.at = Math.min(x.at, at); x.who.push(user); by.set(e, x)
  })
  return [...by].sort((a, b) => a[1].at - b[1].at).map(([e, x]) => [e, x.who])
}
export function toggleReaction(m: Reacts, msg: string, e: string, user: string) {
  const k = keyOf(msg, e, user)
  if (m.get(k)) m.delete(k); else m.set(k, Date.now())
}
