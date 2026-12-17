/*
 * Being in a room, apart from looking at it. The session holds the connection, who you are,
 * the door and the shared timer, so a call (and the timer) carry on while you're on your
 * desk or a board. The room page and the call each hold it open; it closes when both let go.
 */
import type * as Y from 'yjs'
import { RoomConn } from './conn'
import { isPrivate, SealedConn } from './sealed'
import type { Me } from './me'
import { getState, logFocus } from '../lib/store'
import { notify } from '../lib/desktop'
import { wellDone } from './ambience'
import { sounds, toast } from '../ui/ui'

export type Door = 'open' | 'knock' | 'closed'
export interface Msg { id: string; by: string; name: string; color: number; text: string; at: number }
/** What someone in a call is sending. `sid` changes every time they join. */
export interface InCall { sid: string; mic: boolean; cam: boolean; screen: boolean }
/** A pointer over a shared screen, 0–1000 across and down. `ink` is the line being drawn. */
export interface Point { on: number; x: number; y: number; ink?: { id: number; p: number[] } | null }
export interface Peer {
  cid: number; user: Me; goal?: string; away?: boolean; knocking?: boolean; react?: { e: string; t: number }; coffee?: number
  call?: InCall | null; hand?: number | null; point?: Point | null; typing?: number; note?: unknown; cap?: { text: string; at: number } | null
}
export interface SharedTimer { mode: 'focus' | 'break'; endAt: number | null; left: number; focusMin: number; breakMin: number; round: number }

export class RoomSession {
  conn: RoomConn
  me: Me | null = null
  /** The goal to ask about after a focus block. */
  checkin: string | null = null
  /** Messages that arrived while the room wasn't on screen. */
  unread = 0
  /** How many room pages are showing this session (0 or 1 in practice). */
  pages = 0
  /** Set by the call: a focus block started, so mute. */
  onFocusStart: (() => void) | null = null
  private prev = { round: -1, running: false }
  private iv: ReturnType<typeof setInterval> | undefined
  private busy = false

  constructor(public id: string) {
    this.conn = isPrivate(id) ? new SealedConn(id) : new RoomConn(id, null, false)
    void this.conn.restore(`room:${id}`).then(() => this.conn.start())
    this.conn.subscribe(() => this.settle())
    this.conn.doc.getArray<Msg>('chat').observe(e => {
      if (e.transaction.local || !this.conn.synced || this.pages) return
      for (const d of e.changes.delta) if (d.insert) this.unread += (d.insert as unknown[]).length
    })
  }

  get meta() { return this.conn.doc.getMap<unknown>('meta') }
  get allowed() { return this.conn.doc.getMap<boolean>('allowed') }
  /** No server: the room works on this device, alone. */
  get solo() { return this.conn.status === 'offline' && !this.conn.synced }
  get ready() { return this.conn.synced || this.solo }
  get door() { return (this.meta.get('door') as Door) ?? 'open' }
  get member() { return !!this.me && !!this.allowed.get(this.me.id) }
  get name() { return (this.meta.get('name') as string) ?? 'Room' }

  /** Walk in as someone. Safe to call again. */
  enter(me: Me) {
    this.me = me
    this.conn.awareness.setLocalState({ ...(this.conn.awareness.getLocalState() ?? {}), user: me, away: document.hidden })
    if (!this.iv) {
      this.iv = setInterval(() => this.tick(), 1000)
      document.addEventListener('visibilitychange', this.vis)
    }
    this.settle()
  }
  private vis = () => this.field('away', document.hidden)
  /** Set one presence field, only if it changed. */
  field(k: string, v: unknown) {
    const s = this.conn.awareness.getLocalState()
    if (s && s[k] !== v) this.conn.awareness.setLocalStateField(k, v)
  }

  private settle() {
    if (!this.me || !this.ready || this.busy) return
    this.busy = true
    const { me, meta, allowed, conn: { doc } } = this
    // The first person in sets the room up; with the door open, everyone else is let in.
    if (!meta.get('createdAt') || (this.door === 'open' && !allowed.get(me.id))) doc.transact(() => {
      if (!meta.get('createdAt')) {
        meta.set('createdAt', Date.now())
        meta.set('name', getState().rooms.find(r => r.id === this.id)?.name ?? 'New room')
        meta.set('door', 'open'); meta.set('muteInFocus', true)
        const t = doc.getMap('timer')
        t.set('mode', 'focus'); t.set('endAt', null); t.set('left', 25 * 60000); t.set('focusMin', 25); t.set('breakMin', 5); t.set('round', 0)
      }
      if (meta.get('door') === 'open' && !allowed.get(me.id)) allowed.set(me.id, true)
    })
    this.field('knocking', !this.member && this.door === 'knock')
    this.busy = false
    this.tick()
  }

  /** Resolves once we're inside, or with why not. */
  async inside(ms = 6000): Promise<'in' | 'door' | 'alone'> {
    const end = Date.now() + ms
    for (;;) {
      if (this.solo) return 'alone'
      if (this.member && this.conn.synced) return 'in'
      if (this.ready && this.door !== 'open') return 'door'
      if (Date.now() > end) return 'alone'
      await new Promise(r => setTimeout(r, 60))
    }
  }

  everyone(): Peer[] {
    return [...this.conn.awareness.getStates()].filter(([, s]) => s?.user).map(([cid, s]) => ({ cid, ...(s as Omit<Peer, 'cid'>) }))
  }
  /** One entry per person (someone may have two tabs open). A tab in the call wins, then one in view. */
  people(): Peer[] {
    const rank = (p: Peer) => (p.call ? 2 : 0) + (p.away ? 0 : 1)
    const by = new Map<string, Peer>()
    for (const p of this.everyone()) { const q = by.get(p.user.id); if (!q || rank(p) > rank(q)) by.set(p.user.id, p) }
    return [...by.values()]
  }

  timer(): SharedTimer {
    const t = this.conn.doc.getMap<unknown>('timer')
    const n = (k: string, d: number) => (t.get(k) as number) ?? d
    return { mode: (t.get('mode') as 'focus' | 'break') ?? 'focus', endAt: (t.get('endAt') as number | null) ?? null, left: n('left', 25 * 60000), focusMin: n('focusMin', 25), breakMin: n('breakMin', 5), round: n('round', 0) }
  }

  private tick() {
    if (!this.me || !this.ready || this.busy) return
    this.busy = true
    const T = this.timer(), now = this.conn.now(), doc = this.conn.doc, tm = doc.getMap<unknown>('timer') as Y.Map<unknown>
    // One client (the lowest id present) advances the timer, so it moves exactly once.
    const ids = this.everyone().map(p => p.cid)
    if (T.endAt && T.endAt <= now && Math.min(...ids) === doc.clientID) doc.transact(() => {
      if (T.mode === 'focus') { tm.set('mode', 'break'); tm.set('endAt', now + T.breakMin * 60000); tm.set('round', T.round + 1) }
      else { tm.set('mode', 'focus'); tm.set('endAt', null); tm.set('left', T.focusMin * 60000) }
    })
    const p = this.prev
    if (p.round >= 0 && T.round > p.round && T.mode === 'break') {
      logFocus(T.focusMin)
      notify('Focus block done', `${T.breakMin}-minute break in ${this.name}.`)
      if (getState().prefs.sound) sounds.chime()
      wellDone()
      const goal = this.conn.awareness.getLocalState()?.goal as string | undefined
      if (goal) this.checkin = goal
      if (!goal || !this.pages) toast(`Break · ${T.breakMin} min`)
    }
    const running = T.mode === 'focus' && !!T.endAt
    if (running && !p.running && p.round >= 0 && this.meta.get('muteInFocus') !== false) this.onFocusStart?.()
    this.prev = { round: T.round, running }
    this.busy = false
  }

  destroy() {
    clearInterval(this.iv)
    document.removeEventListener('visibilitychange', this.vis)
    this.conn.destroy()
  }
}

const open = new Map<string, { s: RoomSession; refs: number }>()
/** Hold a room open. Every call needs a matching closeRoom. */
export function openRoom(id: string): RoomSession {
  let e = open.get(id)
  if (!e) { e = { s: new RoomSession(id), refs: 0 }; open.set(id, e) }
  e.refs++
  return e.s
}
export function closeRoom(id: string) {
  const e = open.get(id)
  if (e && --e.refs <= 0) { open.delete(id); e.s.destroy() }
}
