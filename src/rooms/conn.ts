import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import * as aw from 'y-protocols/awareness'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'
import { kvGet, kvSet } from '../lib/db'
import { apiUrl, wsUrl } from '../lib/server'

export type Status = 'connecting' | 'online' | 'offline'
const MSG_SYNC = 0, MSG_AWARENESS = 1, MSG_SIGNAL = 2, MSG_KEY = 3

/**
 * A room's live document and presence, kept in sync with the Desk server.
 * Edits apply locally first; the CRDT merges everyone's changes without conflicts.
 */
export class RoomConn {
  doc = new Y.Doc()
  awareness = new aw.Awareness(this.doc)
  status: Status = 'connecting'
  synced = false
  /** Server clock minus ours, so timers agree across devices. */
  offset = 0
  /** Proves to the server that we're really in here, when asking to join a call. New with each connection. */
  key = ''
  protected ws: WebSocket | null = null
  private subs = new Set<() => void>()
  private v = 0
  protected failures = 0
  protected closed = false
  private retry: ReturnType<typeof setTimeout> | undefined
  /** Called whenever the connection drops (e.g. access to a shared space changed). */
  onClose: (() => void) | null = null
  /** A call set-up message from one other person (see mesh.ts). */
  onSignal: ((from: number, data: unknown) => void) | null = null

  /** token: for shared spaces (members only). */
  constructor(public id: string, private token: string | null = null, autoConnect = true) {
    this.doc.on('update', (u: Uint8Array, origin: unknown) => {
      if (origin !== this && origin !== 'restore') this.send(MSG_SYNC, e => sync.writeUpdate(e, u))
      if (this.keep) this.save()
      this.bump()
    })
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === 'local') this.send(MSG_AWARENESS, e => enc.writeVarUint8Array(e, aw.encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed])))
      this.bump()
    })
    if (autoConnect) this.start()
  }

  start() {
    if (this.closed) return
    void this.connect(); void this.clock()
    // No answer in a few seconds (no server, or a sandbox that never connects): carry on alone.
    this.wait = setTimeout(() => { if (!this.synced) { this.alone = true; this.status = 'offline'; this.bump() } }, 4000)
  }

  /** Keep a copy of the doc on this device, so a room works (and remembers) with no server. */
  keep = false
  private alone = false
  private saveT: ReturnType<typeof setTimeout> | undefined
  private wait: ReturnType<typeof setTimeout> | undefined
  async restore(key: string) {
    this.keep = true; this.copy = key
    const saved = await kvGet(key).catch(() => null)
    if (saved) Y.applyUpdate(this.doc, saved, 'restore')
  }
  private copy = ''
  private save() { clearTimeout(this.saveT); this.saveT = setTimeout(() => { void kvSet(this.copy, Y.encodeStateAsUpdate(this.doc)).catch(() => {}) }, 400) }

  now = () => Date.now() + this.offset
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  version = () => this.v
  bump() { this.v++; this.subs.forEach(f => f()) }

  /** Send something to one person only. Lost if either side is offline; callers retry. */
  signal(to: number, data: unknown) {
    this.send(MSG_SIGNAL, e => { enc.writeVarUint(e, to); enc.writeVarUint(e, this.doc.clientID); enc.writeVarString(e, JSON.stringify(data)) })
  }

  private async clock() {
    try {
      const t0 = Date.now()
      const r = await fetch(apiUrl('api/time'), { cache: 'no-store' })
      const { now } = await r.json()
      this.offset = now - (t0 + Date.now()) / 2
    } catch { /* keep local clock */ }
  }

  protected connect(): void | Promise<void> {
    if (this.closed) return
    const url = wsUrl(`yjs/${this.id}`)
    let ws: WebSocket
    // The token goes in a header, not the address, so it never ends up in a log.
    try { ws = this.token ? new WebSocket(url, ['desk', `desk.token.${this.token}`]) : new WebSocket(url) } catch { return this.fail() }
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    ws.onopen = () => {
      this.failures = 0
      this.send(MSG_SYNC, e => sync.writeSyncStep1(e, this.doc))
      if (this.awareness.getLocalState()) this.send(MSG_AWARENESS, e => enc.writeVarUint8Array(e, aw.encodeAwarenessUpdate(this.awareness, [this.doc.clientID])))
    }
    ws.onmessage = ev => {
      const d = dec.createDecoder(new Uint8Array(ev.data as ArrayBuffer))
      const type = dec.readVarUint(d)
      if (type === MSG_SYNC) {
        const e = enc.createEncoder()
        enc.writeVarUint(e, MSG_SYNC)
        const kind = sync.readSyncMessage(d, e, this.doc, this)
        if (enc.length(e) > 1) ws.send(enc.toUint8Array(e))
        if (kind === sync.messageYjsSyncStep2 && !this.synced) { this.synced = true }
        if (this.status !== 'online') { this.status = 'online' }
        this.bump()
      } else if (type === MSG_AWARENESS) {
        aw.applyAwarenessUpdate(this.awareness, dec.readVarUint8Array(d), this)
      } else if (type === MSG_KEY) { this.key = dec.readVarString(d)
      } else if (type === MSG_SIGNAL) {
        dec.readVarUint(d) // to: us
        const from = dec.readVarUint(d)
        try { this.onSignal?.(from, JSON.parse(dec.readVarString(d))) } catch { /* not for this version */ }
      }
    }
    ws.onclose = () => this.dropped()
  }
  protected dropped() {
      this.ws = null; this.key = ''
      // Say so before people vanish from the list, so a call in progress knows it's our connection, not them leaving.
      if (this.status === 'online') this.status = 'connecting'
      this.onClose?.()
      // Others should stop seeing us right away; we re-announce on reconnect.
      aw.removeAwarenessStates(this.awareness, [...this.awareness.getStates().keys()].filter(k => k !== this.doc.clientID), this)
      this.fail()
  }

  protected fail() {
    if (this.closed) return
    this.failures++
    this.status = (this.failures >= 3 || this.alone) && !this.synced ? 'offline' : 'connecting'
    this.bump()
    // Everyone loses a restarting server at the same moment; coming back at different ones is kinder to it.
    this.retry = setTimeout(() => void this.connect(), Math.min(15000, 400 * 2 ** this.failures) * (0.5 + Math.random()))
  }

  /** Private rooms send their own way, locked. */
  private send(type: number, write: (e: enc.Encoder) => void) {
    if (this.constructor !== RoomConn) return
    if (this.ws?.readyState !== WebSocket.OPEN) return
    const e = enc.createEncoder()
    enc.writeVarUint(e, type)
    write(e)
    this.ws.send(enc.toUint8Array(e))
  }

  destroy() {
    if (this.keep && this.saveT) { clearTimeout(this.saveT); void kvSet(this.copy, Y.encodeStateAsUpdate(this.doc)).catch(() => {}) }
    this.closed = true
    clearTimeout(this.retry); clearTimeout(this.wait)
    aw.removeAwarenessStates(this.awareness, [this.doc.clientID], 'local')
    this.ws?.close()
    this.awareness.destroy()
    this.doc.destroy()
  }
}
