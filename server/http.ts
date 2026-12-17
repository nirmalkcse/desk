/* Small HTTP helpers every route shares: answers, bodies, who's calling, limits and safety headers. */
import type http from 'node:http'
import { config } from './config'

export type Req = http.IncomingMessage
export type Res = http.ServerResponse

export const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)
export function json(res: Res, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
export class HttpError extends Error { constructor(public status: number, public code: string) { super(code) } }

export async function readRaw(req: Req, max: number): Promise<Buffer> {
  const parts: Buffer[] = []; let n = 0
  for await (const c of req) { n += (c as Buffer).length; if (n > max) throw new HttpError(413, 'too-large'); parts.push(c as Buffer) }
  return Buffer.concat(parts)
}
export async function readBody(req: Req, max = 200_000): Promise<any> {
  const raw = (await readRaw(req, max)).toString('utf8')
  try { const v = JSON.parse(raw || '{}'); return v && typeof v === 'object' ? v : {} } catch { throw new HttpError(400, 'bad-json') }
}
export const bearer = (req: Req) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null

/** Pure: the caller's address. Forwarded headers can be forged, so only as many hops as there are real proxies are believed. */
export function addressOf(socket: string | undefined, forwarded: string | undefined, proxies: number) {
  if (proxies > 0 && forwarded) { const hops = forwarded.split(',').map(s => s.trim()).filter(Boolean); const at = hops[Math.max(0, hops.length - proxies)]; if (at) return at }
  return socket ?? '?'
}
export const clientIp = (req: Req) => addressOf(req.socket.remoteAddress, String(req.headers['x-forwarded-for'] ?? ''), config.proxies)

const hits = new Map<string, number[]>()
/** True once a key has been used more than `max` times in `ms`. */
export function tooMany(key: string, max: number, ms = 60_000) {
  const now = Date.now(), list = (hits.get(key) ?? []).filter(t => now - t < ms)
  if (list.length >= max) { hits.set(key, list); return true }
  if (hits.size > 200_000 && !hits.has(key)) for (const k of hits.keys()) { hits.delete(k); if (hits.size <= 150_000) break } // the oldest go first
  list.push(now); hits.set(key, list); return false
}
// Forget keys nobody has used for an hour, so the list can't grow for ever.
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 3600_000) hits.delete(k) }, 600_000).unref()

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self' data:",
  "img-src 'self' data: blob: https:", "media-src 'self' data: blob:", "connect-src 'self' ws: wss: https:", "worker-src 'self' blob:",
  "frame-src 'self' https://www.youtube-nocookie.com https://open.spotify.com", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
].join('; ')
/** What browsers are told about every answer: no foreign scripts, no framing, no guessing of types. */
export function safety(req: Req, res: Res) {
  res.setHeader('content-security-policy', CSP)
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-frame-options', 'DENY')
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin') // YouTube's player needs to know which site it's on
  res.setHeader('permissions-policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()')
  res.setHeader('cross-origin-opener-policy', 'same-origin')
  if (config.url.startsWith('https:') || (config.proxies && req.headers['x-forwarded-proto'] === 'https')) res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains')
}
