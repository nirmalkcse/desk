/*
 * Desk server: one small Node process.
 *  - /yjs/<room>   WebSocket relay for room documents (Yjs sync + awareness), saved to disk
 *  - /api/time     server clock, so shared timers agree across devices
 *  - /yjs also carries call set-up messages from one person to another (never stored)
 *  - /api/call     how to join a call: through LiveKit if it's set up, otherwise browser to browser
 *  - everything else: the built app from dist/ (production)
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import * as aw from 'y-protocols/awareness'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'
import { AccessToken } from 'livekit-server-sdk'
import { AiError, allow, runAi, type Task } from './ai'
import { accountRoutes, hooks, roleIn, userFor } from './accounts'
import { iceServers } from './ice'

const PORT = Number(process.env.PORT ?? 8787)
const DATA = path.resolve(process.env.DATA_DIR ?? 'data/rooms')
const DIST = path.resolve('dist')
const LK = { url: process.env.LIVEKIT_URL ?? '', key: process.env.LIVEKIT_API_KEY ?? '', secret: process.env.LIVEKIT_API_SECRET ?? '' }
const ROOM_ID = /^[a-z0-9-]{6,48}$/
const MSG_SYNC = 0, MSG_AWARENESS = 1, MSG_SIGNAL = 2
const MAX_SIGNAL = 64 * 1024

fs.mkdirSync(DATA, { recursive: true })
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)

interface Room { id: string; doc: Y.Doc; awareness: aw.Awareness; conns: Map<WebSocket, Set<number>>; saveTimer?: NodeJS.Timeout }
/** Connections that may only read (viewers of a shared space). */
const readOnly = new WeakSet<WebSocket>()
/** Who is on each shared-space connection, so access changes can take effect immediately. */
const spaceConns = new Map<WebSocket, { space: string; user: string }>()
hooks.memberChanged = (space, user) => spaceConns.forEach((v, ws) => { if (v.space === space && v.user === user) ws.close(4003, 'access changed') })
const rooms = new Map<string, Room>()

function save(r: Room) {
  clearTimeout(r.saveTimer)
  const file = path.join(DATA, `${r.id}.bin`)
  fs.writeFileSync(file + '.tmp', Y.encodeStateAsUpdate(r.doc))
  fs.renameSync(file + '.tmp', file) // atomic: never a half-written room
}

function send(ws: WebSocket, data: Uint8Array) {
  if (ws.readyState === ws.OPEN) ws.send(data, err => { if (err) ws.close() })
}

function getRoom(id: string): Room {
  let r = rooms.get(id)
  if (r) return r
  const doc = new Y.Doc()
  const file = path.join(DATA, `${id}.bin`)
  if (fs.existsSync(file)) Y.applyUpdate(doc, fs.readFileSync(file))
  const awareness = new aw.Awareness(doc)
  awareness.setLocalState(null) // the server has no presence of its own
  r = { id, doc, awareness, conns: new Map() }
  const room = r
  doc.on('update', (update: Uint8Array) => {
    const e = enc.createEncoder()
    enc.writeVarUint(e, MSG_SYNC)
    sync.writeUpdate(e, update)
    const msg = enc.toUint8Array(e)
    room.conns.forEach((_, c) => send(c, msg))
    clearTimeout(room.saveTimer)
    room.saveTimer = setTimeout(() => save(room), 1500)
  })
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const changed = [...added, ...updated, ...removed]
    if (origin && room.conns.has(origin as WebSocket)) {
      const ids = room.conns.get(origin as WebSocket)!
      // Someone who reconnects keeps their id: it moves to the new connection, so the old one closing can't remove them.
      ;[...added, ...updated].forEach(id => { room.conns.forEach((other, c) => { if (c !== origin) other.delete(id) }); ids.add(id) })
      removed.forEach(id => ids.delete(id))
    }
    const e = enc.createEncoder()
    enc.writeVarUint(e, MSG_AWARENESS)
    enc.writeVarUint8Array(e, aw.encodeAwarenessUpdate(awareness, changed))
    const msg = enc.toUint8Array(e)
    room.conns.forEach((_, c) => send(c, msg))
  })
  rooms.set(id, r)
  return r
}

function onConnection(ws: WebSocket, id: string) {
  const r = getRoom(id)
  r.conns.set(ws, new Set())
  ws.binaryType = 'arraybuffer'
  ws.on('message', (data: ArrayBuffer) => {
    try {
      const d = dec.createDecoder(new Uint8Array(data))
      const e = enc.createEncoder()
      const type = dec.readVarUint(d)
      if (type === MSG_SYNC) {
        // Viewers may ask for state (step 1) but their updates are dropped.
        if (readOnly.has(ws) && dec.peekVarUint(d) !== sync.messageYjsSyncStep1) return
        enc.writeVarUint(e, MSG_SYNC)
        sync.readSyncMessage(d, e, r.doc, ws)
        if (enc.length(e) > 1) send(ws, enc.toUint8Array(e))
      } else if (type === MSG_AWARENESS) {
        aw.applyAwarenessUpdate(r.awareness, dec.readVarUint8Array(d), ws)
      } else if (type === MSG_SIGNAL) {
        // Call set-up, passed to one person. The sender must hold the id they write from; anything else is dropped.
        const to = dec.readVarUint(d), from = dec.readVarUint(d)
        if ((data as ArrayBuffer).byteLength > MAX_SIGNAL || !r.conns.get(ws)?.has(from)) return
        for (const [c, ids] of r.conns) if (ids.has(to)) { send(c, new Uint8Array(data)); break }
      }
    } catch (err) {
      log('bad message', id, (err as Error).message)
      ws.close(1003, 'bad message')
    }
  })
  let alive = true
  ws.on('pong', () => { alive = true })
  const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 30000)
  ws.on('close', () => {
    clearInterval(ping)
    aw.removeAwarenessStates(r.awareness, [...(r.conns.get(ws) ?? [])], null)
    r.conns.delete(ws)
    if (!r.conns.size) { save(r); r.doc.destroy(); rooms.delete(id) }
  })
  // Greet: our state vector, then everyone's presence.
  const e = enc.createEncoder()
  enc.writeVarUint(e, MSG_SYNC)
  sync.writeSyncStep1(e, r.doc)
  send(ws, enc.toUint8Array(e))
  const states = [...r.awareness.getStates().keys()]
  if (states.length) {
    const a = enc.createEncoder()
    enc.writeVarUint(a, MSG_AWARENESS)
    enc.writeVarUint8Array(a, aw.encodeAwarenessUpdate(r.awareness, states))
    send(ws, enc.toUint8Array(a))
  }
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp' }

function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  let raw = ''
  for await (const chunk of req) { raw += chunk; if (raw.length > 200_000) throw new Error('too large') }
  return JSON.parse(raw || '{}')
}

// The desktop app runs from its own origin; allow it (and any listed in DESK_ORIGINS) to call the API.
const ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', ...(process.env.DESK_ORIGINS ?? '').split(',').filter(Boolean)])

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const origin = req.headers.origin
  if (origin && ORIGINS.has(origin) && url.pathname.startsWith('/api/')) {
    res.setHeader('access-control-allow-origin', origin)
    res.setHeader('access-control-allow-headers', 'content-type, authorization')
    res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS')
    res.setHeader('vary', 'origin')
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
  }
  try {
    if (url.pathname === '/api/time') return json(res, 200, { now: Date.now() })
    if (await accountRoutes(req, res, url, () => readBody(req) as Promise<any>)) return
    if (url.pathname === '/api/call' && req.method === 'POST') {
      const b = await readBody(req) as { room?: string; identity?: string; name?: string }
      if (!b.room || !ROOM_ID.test(b.room) || !b.identity || b.identity.length > 64) return json(res, 400, { error: 'bad-request' })
      if (!LK.url || !LK.key || !LK.secret) return json(res, 200, { mode: 'direct', iceServers: iceServers() })
      const at = new AccessToken(LK.key, LK.secret, { identity: b.identity, name: String(b.name ?? '').slice(0, 40), ttl: '6h' })
      at.addGrant({ room: b.room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true })
      return json(res, 200, { mode: 'livekit', url: LK.url, token: await at.toJwt() })
    }
    if (url.pathname === '/api/ai' && req.method === 'POST') {
      const b = await readBody(req) as { task?: Task; input?: unknown }
      if (!allow(req.socket.remoteAddress ?? '?')) return json(res, 429, { error: 'busy' })
      try { return json(res, 200, { result: await runAi(b.task as Task, b.input) }) }
      catch (e) {
        if (e instanceof AiError) {
          log('ai', b.task, e.code, e.message)
          return json(res, { 'ai-off': 503, declined: 422, 'too-large': 413, 'bad-request': 400, busy: 429, failed: 502 }[e.code], { error: e.code })
        }
        throw e
      }
    }
    // Static app (production). Unknown paths fall back to index.html.
    let file = path.join(DIST, decodeURIComponent(url.pathname))
    if (!file.startsWith(DIST)) return json(res, 403, { error: 'forbidden' })
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html')
    if (!fs.existsSync(file)) return json(res, 404, { error: 'not-built', hint: 'run npm run build' })
    const ext = path.extname(file)
    res.writeHead(200, { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' })
    fs.createReadStream(file).pipe(res)
  } catch (err) {
    log('http error', req.url, (err as Error).message)
    json(res, 500, { error: 'server-error' })
  }
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 })
server.on('upgrade', (req, socket, head) => {
  const m = /^\/yjs\/([^/?]+)/.exec(req.url ?? '')
  if (!m || !ROOM_ID.test(m[1])) return socket.destroy()
  // Shared spaces need a signed-in member; rooms stay open to anyone with the link.
  let viewer = false, who: { space: string; user: string } | null = null
  if (m[1].startsWith('space-')) {
    const user = userFor(new URL(req.url ?? '', 'http://x').searchParams.get('token'))
    const role = user ? roleIn(m[1].slice(6), user.id) : null
    if (!role) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy() }
    viewer = role === 'viewer'
    who = { space: m[1].slice(6), user: user!.id }
  }
  wss.handleUpgrade(req, socket, head, ws => {
    if (viewer) readOnly.add(ws)
    if (who) { spaceConns.set(ws, who); ws.on('close', () => spaceConns.delete(ws)) }
    onConnection(ws, m[1])
  })
})

const shutdown = () => { rooms.forEach(save); process.exit(0) }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown)
server.listen(PORT, () => log(`Desk server on :${PORT}${LK.url ? ` · voice via ${LK.url}` : ' · calls go browser to browser'}`))
