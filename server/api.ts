/* A tiny router. A handler returns what to answer with, or throws HttpError; who's asking is already worked out. */
import { bearer, clientIp, HttpError, json, readBody, type Req, type Res } from './http'
import type { Db } from './db'

export interface User { id: string; email: string; name: string; color: number; /** The version of their uploaded photo, if any. */ photo?: string | null }
export interface Ask { req: Req; res: Res; url: URL; ip: string; params: string[]; me: User; token: string; body: () => Promise<any>; q: (k: string) => string }
export class Reply { constructor(public status: number, public body: unknown) {} }
type Handler = (a: Ask) => unknown
interface Route { method: string; at: RegExp; open: boolean; run: Handler }
const routes: Route[] = []
const add = (method: string, open: boolean) => (at: string, run: Handler) => { routes.push({ method, open, run, at: new RegExp(`^/api/${at.replace(/:[a-z]+/g, '([^/]+)')}$`) }) }
/** Only for people who are signed in. */
export const get = add('GET', false), post = add('POST', false), patch = add('PATCH', false), del = add('DELETE', false)
/** For anyone. */
export const open = { get: add('GET', true), post: add('POST', true) }
export const no = (status: number, code: string): never => { throw new HttpError(status, code) }

/** Set once, when the server starts. */
export const app = { db: null as unknown as Db, userFor: (async () => null) as (token: string | null, ip?: string) => Promise<User | null> }

export async function handle(req: Req, res: Res, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith('/api/')) return false
  let known = false
  for (const r of routes) {
    const m = r.at.exec(url.pathname)
    if (!m) continue
    known = true
    if (r.method !== req.method) continue
    const token = bearer(req), ip = clientIp(req), me = r.open && !token ? null : await app.userFor(token, ip)
    if (!me && !r.open) { json(res, 401, { error: 'signed-out' }); return true }
    let params: string[]; try { params = m.slice(1).map(decodeURIComponent) } catch { throw new HttpError(400, 'bad-request') }
    const out = await r.run({ req, res, url, ip, params, me: me!, token: token ?? '', body: () => readBody(req, r.open ? 64_000 : 2_000_000), q: k => url.searchParams.get(k) ?? '' })
    if (!res.headersSent && !res.writableEnded) { if (out instanceof Reply) json(res, out.status, out.body); else json(res, 200, out ?? { ok: true }) }
    return true
  }
  if (known) { json(res, 405, { error: 'wrong-method' }); return true }
  return false
}
