/*
 * A private room's connection: like any other, but everything is locked here first, with a key only the
 * link holds (AES-GCM, 256 bits, a new number for every box). The server keeps and passes on boxes it
 * can't open. Coming back after being away works the same: what it hasn't got is worked out here.
 */
import * as Y from 'yjs'
import * as aw from 'y-protocols/awareness'
import { wsUrl } from '../lib/server'
import { RoomConn } from './conn'

const BOX = 1, FLEETING = 2, WHOLE = 3, READY = 4, FOLD = 120
const un64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const isPrivate = (id: string) => id.startsWith('priv-')
/** The part the server may know. */
export const openId = (id: string) => id.split('.')[0]
export const canSeal = () => typeof crypto !== 'undefined' && !!crypto.subtle
/** A new private room: its name, and the key that never leaves the link. */
export const newPrivateId = () => `priv-${Array.from(crypto.getRandomValues(new Uint8Array(14)), n => 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('')}.${b64(crypto.getRandomValues(new Uint8Array(32)))}`

const text = new TextEncoder(), words = new TextDecoder()
export async function keysFrom(id: string) {
  const [room, secret] = id.split('.'), raw = un64(secret ?? ''); if (raw.length !== 32) throw new Error('no key')
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey', 'deriveBits']), how = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: text.encode(`desk ${room}`), info: text.encode(info) })
  return { room, proof: b64(new Uint8Array(await crypto.subtle.deriveBits(how('door'), base, 256))), key: await crypto.subtle.deriveKey(how('box'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) }
}
export type Keys = Awaited<ReturnType<typeof keysFrom>>
/** What kind of box it is, and which room it's for, are part of the lock: a box moved elsewhere won't open. */
const label = (k: Keys, kind: number) => text.encode(`${k.room} ${kind}`)
export async function seal(k: Keys, kind: number, what: Uint8Array) { const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(k, kind) as BufferSource }, k.key, what as BufferSource)), out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12); return out }
export async function unseal(k: Keys, kind: number, box: Uint8Array) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.slice(0, 12), additionalData: label(k, kind) as BufferSource }, k.key, box.slice(12))) }

export class SealedConn extends RoomConn {
  private keys: Promise<Keys>; private going: Promise<unknown> = Promise.resolve(); private boxes = 0; private up = false
  constructor(id: string) {
    super(id, null, false); this.keys = keysFrom(id); this.keys.catch(() => {})
    // The plain connection's own sending never runs: it has no socket. These take its place.
    this.doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== this && origin !== 'restore' && this.up) this.put(BOX, u) })
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => { if (origin === 'local') this.here([...added, ...updated, ...removed]) })
  }
  private here(ids: number[]) { const b = aw.encodeAwarenessUpdate(this.awareness, ids), m = new Uint8Array(b.length + 1); m.set(b, 1); this.put(FLEETING, m) }
  override signal(to: number, data: unknown) { const t = text.encode(JSON.stringify({ to, from: this.doc.clientID, data })), m = new Uint8Array(t.length + 1); m[0] = 1; m.set(t, 1); this.put(FLEETING, m) }
  /** Lock it and send it, in order. WHOLE is locked as a BOX: to the next person it's just the first one. */
  private put(type: number, what: Uint8Array, upto = 0) {
    const ws = this.ws; if (!ws || ws.readyState !== WebSocket.OPEN) return
    this.going = this.going.then(async () => { const box = await seal(await this.keys, type === WHOLE ? BOX : type, what), m = new Uint8Array(9 + box.length); m[0] = type; new DataView(m.buffer).setFloat64(1, upto, true); m.set(box, 9); if (ws.readyState === WebSocket.OPEN) ws.send(m) }).catch(e => console.warn('private room', e))
  }
  protected override async connect() {
    if (this.closed) return
    let k: Keys; try { k = await this.keys } catch { this.locked = true; this.status = 'offline'; this.bump(); return }
    if (this.closed) return
    let ws: WebSocket; try { ws = new WebSocket(wsUrl(`yjs/${k.room}`), ['desk', `desk.proof.${k.proof}`]) } catch { return this.fail() }
    ws.binaryType = 'arraybuffer'; this.ws = ws; this.up = false; this.boxes = 0
    // What the server has, so that coming back we can tell what it hasn't.
    const theirs = new Y.Doc(); let line: Promise<unknown> = Promise.resolve(), bad = 0
    ws.onopen = () => { this.failures = 0 }
    ws.onmessage = e => { const m = new Uint8Array(e.data as ArrayBuffer), type = m[0], seq = new DataView(m.buffer).getFloat64(1, true), box = m.slice(9); line = line.then(async () => {
      if (type === BOX) { this.boxes++; let u: Uint8Array; try { u = await unseal(k, BOX, box) } catch { if (bad++ === 0) console.warn('a box that doesn’t open'); return } if (!this.up) Y.applyUpdate(theirs, u); Y.applyUpdate(this.doc, u, this) }
      else if (type === FLEETING) { const u = await unseal(k, FLEETING, box).catch(() => null); if (!u) return; if (u[0] === 0) { const before = this.awareness.getStates().size; aw.applyAwarenessUpdate(this.awareness, u.slice(1), this); if (this.awareness.getStates().size > before && this.awareness.getLocalState()) this.here([this.doc.clientID]) } else { const s = JSON.parse(words.decode(u.slice(1))); if (s.to === this.doc.clientID) this.onSignal?.(s.from, s.data) } }
      else if (type === READY) {
        this.key = words.decode(box); this.up = true; this.synced = true; this.status = 'online'
        const more = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(theirs)); if (more.length > 2) this.put(BOX, more); theirs.destroy()
        // A long room is folded into one box now and then, by whoever comes in.
        if (this.boxes > FOLD) { this.put(WHOLE, Y.encodeStateAsUpdate(this.doc), seq); this.boxes = 1 }
        if (this.awareness.getLocalState()) this.here([this.doc.clientID]); this.bump()
      }
    }).catch(e => console.warn('private room', e)) }
    ws.onclose = () => { this.up = false; this.dropped() }
  }
  /** The link is missing its key, or it isn't a whole one. */
  locked = false
}
