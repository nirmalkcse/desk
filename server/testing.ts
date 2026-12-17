/* For tests: a whole Desk server in this process, on whichever database, with a small client. */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import WebSocket from 'ws'
import { app, handle } from './api'
import { HttpError, json } from './http'
import type { Db } from './db'
import { migrate } from './schema'
import { belongs, userFor } from './auth'
import { orgsOf, spacesOf } from './access'
import './spaces'
import './orgs'
import './sso'
import * as hub from './hub'
import './notices'
import './files'
import './forms'
import { startHooks } from './hooks'
import './git'
import { startDocs } from './docs'
import { startLive } from './live'
import './calendars'
import { startRules } from './rules'
import { mcp } from './mcp'
import { v1 } from './v1'
import './company'
import './captions'
import './plugins'
import { scim } from './scim'
import './keeping'
import { startSearch } from './search'

void startHooks; void startRules
export async function serve(db: Db) {
  app.db = db; await migrate(db); app.userFor = userFor; belongs.spaces = spacesOf; belongs.orgs = orgsOf; await startDocs(); await startLive(); await hub.start(); await startSearch()
  const s = http.createServer((q, r) => { const u = new URL(q.url!, 'http://x'); void (async () => await v1(q, r, u) || await mcp(q, r, u) || await scim(q, r, u) || await handle(q, r, u))().then(ok => { if (!ok) json(r, 404, { error: 'not-found' }) }, e => { if (!r.headersSent) json(r, e instanceof HttpError ? e.status : 500, { error: e instanceof HttpError ? e.code : String(e?.stack ?? e) }) }) })
  s.on('upgrade', hub.upgrade); await new Promise<void>(r => s.listen(0, r)); const port = (s.address() as AddressInfo).port
  const call = async (method: string, path: string, body?: unknown, token?: string) => { const r = await fetch(`http://localhost:${port}/api/${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }), t = await r.text(); return { status: r.status, body: (() => { try { return JSON.parse(t) } catch { return t } })() as any } }
  let n = 0
  const join = async (name: string) => { const r = await call('POST', 'auth/signup', { name, email: `${name.toLowerCase()}${++n}@example.com`, password: 'a long password' }); return { name, token: r.body.token as string, id: r.body.user.id as string, email: r.body.user.email as string } }
  const connect = async (token: string) => {
    const ws = new WebSocket(`ws://localhost:${port}/live`), got: any[] = []; ws.on('message', d => got.push(JSON.parse(String(d)))); ws.on('error', () => {})
    await new Promise(r => ws.on('open', r)); ws.send(JSON.stringify({ t: 'hi', token }))
    const until = async (f: (m: any) => boolean, ms = 4000) => { for (const t = Date.now(); Date.now() - t < ms;) { const m = got.find(f); if (m) return m; await new Promise(r => setTimeout(r, 8)) } return null }
    return { ws, got, until, say: (m: object) => ws.send(JSON.stringify(m)) }
  }
  return { call, join, connect, port, close: async () => { s.closeAllConnections(); s.close(); await db.close() } }
}
