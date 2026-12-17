/*
 * Desk server: one small Node process.
 *  - /yjs/<room>   live documents and presence (live.ts); also passes call set-up between two people
 *  - /api/time     server clock, so shared timers agree across devices
 *  - /api/call     how to join a call: through LiveKit if it's set up, otherwise browser to browser
 *  - /api/ai       AI assist (ai.ts), for people who are signed in
 *  - /healthz      is it well? For load balancers and uptime checks
 *  - everything else: the built app from dist/ (production)
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { AccessToken } from 'livekit-server-sdk'
import { config } from './config'
import { bearer, clientIp, HttpError, json, log, readBody, safety, tooMany } from './http'
import { AiError, runAi, type Task } from './ai'
import { accountRoutes, healthy, hooks, roleIn, userFor } from './accounts'
import { inRoom, join, liveStats, readOnly, ROOM_ID, saveAll } from './live'
import { nightly } from './backup'
import { iceServers } from './ice'

const LK = config.livekit, started = Date.now()
/** Who is on each shared-space connection, so access changes can take effect immediately. */
const spaceConns = new Map<WebSocket, { space: string; user: string }>()
hooks.memberChanged = (space, user) => spaceConns.forEach((v, ws) => { if (v.space === space && v.user === user) ws.close(4003, 'access changed') })

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' }
// The desktop app runs from its own origin; allow it (and any listed in DESK_ORIGINS) to call the API.
const ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', ...config.origins])
let closing = false

const server = http.createServer(async (req, res) => {
  safety(req, res)
  try {
    const url = new URL(req.url ?? '/', 'http://x'), origin = req.headers.origin
    if (origin && ORIGINS.has(origin) && url.pathname.startsWith('/api/')) {
      res.setHeader('access-control-allow-origin', origin)
      res.setHeader('access-control-allow-headers', 'content-type, authorization')
      res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS')
      res.setHeader('vary', 'origin')
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
    }
    if (url.pathname === '/healthz') return closing || !healthy() ? json(res, 503, { ok: false }) : json(res, 200, { ok: true, up: Math.round((Date.now() - started) / 1000), ...liveStats() })
    if (url.pathname === '/api/time') return json(res, 200, { now: Date.now() })
    if (await accountRoutes(req, res, url, () => readBody(req))) return
    if (url.pathname === '/api/call' && req.method === 'POST') {
      const b = await readBody(req)
      if (!ROOM_ID.test(String(b.room ?? '')) || !b.identity || String(b.identity).length > 64) return json(res, 400, { error: 'bad-request' })
      // Relays and big calls cost the server something, so they're only for people who are in the room right now.
      const here = inRoom(b.key, b.room)
      if (!LK.url || !LK.key || !LK.secret) return json(res, 200, { mode: 'direct', iceServers: iceServers(here ? process.env : { STUN_URL: process.env.STUN_URL }) })
      if (!here) return json(res, 403, { error: 'not-in-room' })
      const at = new AccessToken(LK.key, LK.secret, { identity: String(b.identity), name: String(b.name ?? '').slice(0, 40), ttl: '2h' })
      at.addGrant({ room: b.room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true })
      return json(res, 200, { mode: 'livekit', url: LK.url, token: await at.toJwt() })
    }
    if (url.pathname === '/api/ai' && req.method === 'POST') {
      const me = userFor(bearer(req))
      if (!me && !config.aiOpen) return json(res, 401, { error: 'sign-in' })
      if (tooMany(`ai:${me?.id ?? clientIp(req)}`, Number(process.env.DESK_AI_PER_HOUR ?? 40), 3600_000)) return json(res, 429, { error: 'busy' })
      const b = await readBody(req)
      try { return json(res, 200, { result: await runAi(b.task as Task, b.input) }) }
      catch (e) {
        if (!(e instanceof AiError)) throw e
        log('ai', b.task, e.code, e.message)
        return json(res, { 'ai-off': 503, declined: 422, 'too-large': 413, 'bad-request': 400, busy: 429, failed: 502 }[e.code], { error: e.code })
      }
    }
    // Something broke in someone's browser. Kept in the server's own log, never sent anywhere else.
    if (url.pathname === '/api/oops' && req.method === 'POST') {
      if (tooMany(`oops:${clientIp(req)}`, 20)) return json(res, 429, { error: 'slow-down' })
      const b = await readBody(req, 8000), s = (v: unknown, n: number) => String(v ?? '').replace(/[\r\n]+/g, ' ↵ ').slice(0, n)
      log('browser error', s(b.message, 300), '|', s(b.where, 200), '|', s(b.stack, 1500), '|', s(b.version, 40)); return json(res, 200, { ok: true })
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not-found' })
    // Static app (production). Unknown paths fall back to index.html.
    let file = path.join(config.dist, decodeURIComponent(url.pathname))
    if (file !== config.dist && !file.startsWith(config.dist + path.sep)) return json(res, 403, { error: 'forbidden' })
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(config.dist, 'index.html')
    if (!fs.existsSync(file)) return json(res, 404, { error: 'not-built', hint: 'run npm run build' })
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' })
    fs.createReadStream(file).pipe(res)
  } catch (err) {
    if (err instanceof HttpError) return json(res, err.status, { error: err.code })
    if (err instanceof URIError || (err as { code?: string }).code === 'ERR_INVALID_URL') return json(res, 400, { error: 'bad-request' })
    log('http error', req.method, (req.url ?? '').split('?')[0], (err as Error).stack)
    if (!res.headersSent) json(res, 500, { error: 'server-error' }); else res.end()
  }
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 })
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy())
  const m = /^\/yjs\/([^/?]+)/.exec(req.url ?? ''), no = (why: string) => { socket.write(`HTTP/1.1 ${why}\r\n\r\n`); socket.destroy() }
  if (closing) return no('503 Service Unavailable')
  if (!m || !ROOM_ID.test(m[1])) return socket.destroy()
  // Shared spaces need a signed-in member; rooms stay open to anyone with the link.
  let viewer = false, who: { space: string; user: string } | null = null
  if (m[1].startsWith('space-')) {
    const user = userFor(new URL(req.url ?? '', 'http://x').searchParams.get('token')), role = user ? roleIn(m[1].slice(6), user.id) : null
    if (!role) return no('403 Forbidden')
    viewer = role === 'viewer'; who = { space: m[1].slice(6), user: user!.id }
  }
  wss.handleUpgrade(req, socket, head, ws => {
    if (viewer) readOnly.add(ws)
    if (who) { spaceConns.set(ws, who); ws.on('close', () => spaceConns.delete(ws)) }
    join(ws, m[1])
  })
})

/** Stop kindly: take no one new, save everything, then ask people to reconnect at slightly different moments. */
async function shutdown() {
  if (closing) return
  closing = true
  setTimeout(() => process.exit(1), 10_000).unref()
  server.close()
  try { await saveAll() } catch (e) { log('could not save everything', (e as Error).message) }
  wss.clients.forEach(c => c.close(1012, 'restarting'))
  await new Promise(r => setTimeout(r, 200)); await saveAll().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown)
process.on('unhandledRejection', e => log('unhandled', (e as Error)?.stack ?? e))
process.on('uncaughtException', e => { log('crash', e.stack); void saveAll().finally(() => process.exit(1)); setTimeout(() => process.exit(1), 5000).unref() })
nightly(saveAll)
server.listen(config.port, () => log(`Desk server on :${config.port}${LK.url ? ` · calls via ${LK.url}` : ' · calls go browser to browser'} · data in ${config.home}`))
