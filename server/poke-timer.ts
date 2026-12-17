// Dev helper: make a room's running focus block end in N seconds (for testing check-ins and auto-mute).
// Usage: npx tsx server/poke-timer.ts <roomId> [seconds]
import WebSocket from 'ws'
import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'

const [room, secs = '3'] = process.argv.slice(2)
const doc = new Y.Doc()
const ws = new WebSocket(`ws://localhost:${process.env.PORT ?? 8787}/yjs/${room}`)
ws.binaryType = 'arraybuffer'
const send = (w: (e: enc.Encoder) => void) => { const e = enc.createEncoder(); enc.writeVarUint(e, 0); w(e); ws.send(enc.toUint8Array(e)) }
doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== ws) send(e => sync.writeUpdate(e, u)) })
ws.on('open', () => send(e => sync.writeSyncStep1(e, doc)))
ws.on('message', (data: ArrayBuffer) => {
  const d = dec.createDecoder(new Uint8Array(data))
  if (dec.readVarUint(d) !== 0) return
  const e = enc.createEncoder(); enc.writeVarUint(e, 0)
  const kind = sync.readSyncMessage(d, e, doc, ws)
  if (enc.length(e) > 1) ws.send(enc.toUint8Array(e))
  if (kind === sync.messageYjsSyncStep2) {
    const t = doc.getMap('timer')
    doc.transact(() => { t.set('mode', 'focus'); t.set('endAt', Date.now() + Number(secs) * 1000) })
    setTimeout(() => { console.log('timer set to end in', secs, 's'); ws.close() }, 300)
  }
})
