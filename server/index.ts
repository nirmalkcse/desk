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
import * as Y from 'yjs'
import { AccessToken } from 'livekit-server-sdk'
import { config } from './config'
import { bearer, clientIp, HttpError, json, log, readBody, safety, tooMany } from './http'
import { AiError, runAi, type Task } from './ai'
import { app, handle } from './api'
import { openDb } from './db'
import { migrate } from './schema'
import { belongs, userFor } from './auth'
import { orgsOf, spacesOf } from './access'
import './spaces'
import './orgs'
import './sso'
import * as hub from './hub'
import { digest } from './notices'
import { docText, startSearch } from './search'
import { sweep } from './files'
import './forms'
import { startHooks } from './hooks'
import './git'
import './calendars'
import { startRules } from './rules'
import { mcp } from './mcp'
import { v1 } from './v1'
import './company'
import { scim } from './scim'
import './captions'
import './plugins'
import { admit, joinBlind, PRIVATE, startBlind } from './blind'
import { metrics, startStatus, watch } from './status'
import { startKeeping } from './keeping'
import { RANK, roleIn } from './access'
import { inRoom, join, liveStats, pass, readOnly, ROOM_ID, saveAll, settled, startLive } from './live'
import { startDocs } from './docs'
import { nightly } from './backup'
import { iceServers } from './ice'
import { offerSetupCode } from './admin'

const LK = config.livekit, started = Date.now()
app.db = await openDb()
app.userFor = userFor; belongs.spaces = spacesOf; belongs.orgs = orgsOf
// Several servers may start at once on a new database: one at a time, so they don't trip over each other.
await app.db.alone(async () => { await migrate(app.db); pass.secret = await app.db.secret('rooms'); await startDocs(); await startLive(); await startBlind(); await hub.start(); await startSearch() })
/** Which space a document is in. */
const docSpace = async (id: string) => await app.db.get<{ space_id: string; data: string }>("SELECT space_id, data FROM space_rows WHERE kind = 'things' AND id = ? AND gone = 0", id)
const docConns = new Map<WebSocket, { space: string; user: string }>()
await app.db.hear((ch, text) => { if (ch !== 'access') return; const [space, user] = JSON.parse(text); docConns.forEach((v, ws) => { if (v.space === space && (!user || v.user === user)) void roleIn(space, v.user).then(r => { if (!r || (RANK[r] < RANK.editor) !== readOnly.has(ws)) ws.close(4003, 'access changed') }) }) })
settled.push((id, doc) => { if (!id.startsWith('doc-')) return; const text = textOf(doc.getXmlFragment('default')); void docSpace(id.slice(4)).then(d => d && docText(d.space_id, id.slice(4), JSON.parse(d.data).name ?? '', text)).catch(e => log('doc text', (e as Error).message)) })
/** Can we still read the database? */
const healthy = async () => { try { return !!await app.db.get('SELECT 1 AS ok') } catch { return false } }

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' }
// The desktop app runs from its own origin; allow it (and any listed in DESK_ORIGINS) to call the API.
const ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', ...config.origins])
let closing = false
/** A document's words, without its shape. */
function textOf(n: Y.XmlFragment | Y.XmlElement): string { return n.toArray().map(x => (x instanceof Y.XmlText ? x.toDelta().map((d: { insert: unknown }) => (typeof d.insert === 'string' ? d.insert : '')).join('') : x instanceof Y.XmlElement ? (x.nodeName === 'mention' ? String(x.getAttribute('label') ?? '') : textOf(x) + '\n') : '')).join('') }

const server = http.createServer(async (req, res) => {
  safety(req, res); watch(req, res)
  try {
    const url = new URL(req.url ?? '/', 'http://x'), origin = req.headers.origin
    if (origin && ORIGINS.has(origin) && url.pathname.startsWith('/api/')) {
      res.setHeader('access-control-allow-origin', origin)
      res.setHeader('access-control-allow-headers', 'content-type, authorization')
      res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS')
      res.setHeader('vary', 'origin')
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
    }
    if (url.pathname === '/healthz') return closing || !await healthy() ? json(res, 503, { ok: false }) : json(res, 200, { ok: true, up: Math.round((Date.now() - started) / 1000), ...liveStats(), ...hub.stats() })
    if (url.pathname === '/api/time') return json(res, 200, { now: Date.now() })
    if (await metrics(req, res, url) || await v1(req, res, url) || await mcp(req, res, url) || await scim(req, res, url) || await handle(req, res, url)) return
    if (url.pathname === '/api/call' && req.method === 'POST') {
      const b = await readBody(req)
      if (!ROOM_ID.test(String(b.room ?? '')) || !b.identity || String(b.identity).length > 64) return json(res, 400, { error: 'bad-request' })
      // Relays and big calls cost the server something, so they're only for people who are in the room right now.
      const here = inRoom(b.key, b.room)
      // Private rooms are only ever browser to browser: a relay server would hear them.
      if (!LK.url || !LK.key || !LK.secret || b.direct === true || PRIVATE.test(String(b.room))) return json(res, 200, { mode: 'direct', iceServers: iceServers(here ? process.env : { STUN_URL: process.env.STUN_URL }) })
      if (!here) return json(res, 403, { error: 'not-in-room' })
      const at = new AccessToken(LK.key, LK.secret, { identity: String(b.identity), name: String(b.name ?? '').slice(0, 40), ttl: '2h' })
      at.addGrant({ room: b.room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true })
      return json(res, 200, { mode: 'livekit', url: LK.url, token: await at.toJwt() })
    }
    if (url.pathname === '/api/ai' && req.method === 'POST') {
      const me = await userFor(bearer(req))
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
    if (err instanceof HttpError) { if (err.status === 413) res.setHeader('connection', 'close'); return json(res, err.status, { error: err.code }) } // the rest of it is never read, so this connection can't be used again
    if (err instanceof URIError || (err as { code?: string }).code === 'ERR_INVALID_URL') return json(res, 400, { error: 'bad-request' })
    log('http error', req.method, (req.url ?? '').split('?')[0], (err as Error).stack)
    if (!res.headersSent) json(res, 500, { error: 'server-error' }); else res.end()
  }
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024, handleProtocols: p => (p.has('desk') ? 'desk' : false) })
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy())
  const m = /^\/yjs\/([^/?]+)/.exec(req.url ?? ''), no = (why: string) => { socket.write(`HTTP/1.1 ${why}\r\n\r\n`); socket.destroy() }
  if (closing) return no('503 Service Unavailable')
  // A page on some other site can't open a connection here with your browser.
  const from = req.headers.origin; if (from && !ORIGINS.has(from) && (() => { try { return new URL(from).host !== req.headers.host } catch { return true } })() && !config.proxies && !/^https?:\/\/localhost(:|$)/.test(from)) return no('403 Forbidden')
  if ((req.url ?? '').split('?')[0] === '/live') return hub.upgrade(req, socket, head)
  if (!m || !ROOM_ID.test(m[1])) return socket.destroy()
  // Shared spaces moved to /live. An older tab is told so, and its copy stays safe until it's reloaded.
  if (m[1].startsWith('space-')) return no('426 Upgrade Required')
  if (PRIVATE.test(m[1])) {
    const proof = /desk\.proof\.([\w-]+)/.exec(String(req.headers['sec-websocket-protocol'] ?? ''))?.[1] ?? ''
    if (tooMany(`priv:${clientIp(req)}`, 120)) return no('429 Too Many Requests')
    void admit(m[1], proof).then(ok => (ok ? wss.handleUpgrade(req, socket, head, ws => joinBlind(ws, m[1])) : no('403 Forbidden'))).catch(() => no('500 Server Error')); return
  }
  if (m[1].startsWith('priv-')) return no('400 Bad Request')
  // Documents belong to a space, so they're for the people in it. The token comes in a header browsers let pages set.
  if (m[1].startsWith('doc-')) {
    void (async () => {
      const token = /desk\.token\.([\w-]+)/.exec(String(req.headers['sec-websocket-protocol'] ?? ''))?.[1], me = await userFor(token), d = me && await docSpace(m[1].slice(4)), role = d ? await roleIn(d.space_id, me!.id) : null
      if (!role) return no('403 Forbidden')
      wss.handleUpgrade(req, socket, head, ws => { if (RANK[role] < RANK.editor) readOnly.add(ws); docConns.set(ws, { space: d!.space_id, user: me!.id }); ws.on('close', () => docConns.delete(ws)); join(ws, m[1]) })
    })().catch(() => no('500 Server Error'))
    return
  }
  wss.handleUpgrade(req, socket, head, ws => join(ws, m[1]))
})

/** Stop kindly: take no one new, save everything, then ask people to reconnect at slightly different moments. */
async function shutdown() {
  if (closing) return
  closing = true
  setTimeout(() => process.exit(1), 10_000).unref()
  server.close()
  try { await saveAll() } catch (e) { log('could not save everything', (e as Error).message) }
  wss.clients.forEach(c => c.close(1012, 'restarting')); hub.goodbye()
  await new Promise(r => setTimeout(r, 200)); await saveAll().catch(() => {}); await app.db.close().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown)
process.on('unhandledRejection', e => log('unhandled', (e as Error)?.stack ?? e))
process.on('uncaughtException', e => { log('crash', e.stack); void saveAll().finally(() => process.exit(1)); setTimeout(() => process.exit(1), 5000).unref() })
void offerSetupCode().catch(() => {}); nightly(saveAll); digest(); startHooks(); startRules(); startKeeping(); startStatus(); setInterval(() => void sweep().catch(() => {}), 86400_000).unref()
if (process.env.SMTP_URL && !config.url) log('DESK_URL isn’t set, so links in emails point at localhost. Set it to the address people use.')
server.listen(config.port, () => log(`Desk server on :${config.port}${LK.url ? ` · calls via ${LK.url}` : ' · calls go browser to browser'} · data in ${config.home}`))
