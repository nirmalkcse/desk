/*
 * Calling out to addresses people give us. Never to this machine or its private network, whatever the
 * address claims: the name is looked up here, checked, and then that exact place is called, so it can't
 * change its mind in between. (DESK_PRIVATE_HOOKS=on allows it, for a Desk inside a company network.)
 */
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

const allow = /^(1|on|true|yes)$/i.test(process.env.DESK_PRIVATE_HOOKS ?? '')
/** Pure: is this somewhere the outside world can't reach? */
export function isPrivate(ip: string): boolean {
  if (net.isIPv6(ip)) { const x = ip.toLowerCase(); const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x)?.[1]; if (v4) return isPrivate(v4); return x === '::' || x === '::1' || /^(fc|fd|fe[89ab]|ff|64:ff9b|2002)/.test(x) || x.startsWith('::ffff:') }
  const [a, b] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19))
}
export async function outside(url: string, o: { method?: string; headers?: Record<string, string>; body?: string | Buffer; max?: number; ms?: number } = {}, hops = 0): Promise<{ status: number; text: string }> {
  const u = new URL(url); if (!/^https?:$/.test(u.protocol) || u.username) throw new Error('only http and https addresses')
  const host = u.hostname.replace(/^\[|\]$/g, ''), found = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true })
  if (!allow && (!found.length || found.some(f => isPrivate(f.address)))) throw new Error('that address is inside a private network')
  const to = found[0], lib = u.protocol === 'https:' ? https : http
  let end: NodeJS.Timeout | undefined
  const r = await new Promise<{ status: number; text: string; go?: string }>((ok, no) => {
    const q = lib.request(u, { method: o.method ?? 'GET', headers: { 'user-agent': 'Desk', ...o.headers, ...(o.body != null ? { 'content-length': String(Buffer.byteLength(o.body)) } : {}) }, timeout: o.ms ?? 8000, lookup: (_h, opt, cb) => ((opt as { all?: boolean }).all ? (cb as any)(null, [to]) : cb(null, to.address, to.family)) }, s => {
      let n = 0; const parts: Buffer[] = []; s.on('data', c => { n += c.length; if (n > (o.max ?? 2_000_000)) { q.destroy(new Error('the answer is too long')); return } parts.push(c) }); s.on('end', () => ok({ status: s.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8'), go: s.statusCode && s.statusCode >= 300 && s.statusCode < 400 ? s.headers.location : undefined })); s.on('error', no)
    })
    end = setTimeout(() => q.destroy(new Error('it took too long')), (o.ms ?? 8000) * 1.5) // the whole of it, however slowly it trickles
    q.on('timeout', () => q.destroy(new Error('no answer in time'))); q.on('error', no); q.end(o.body)
  }).finally(() => clearTimeout(end))
  if (r.go && (o.method ?? 'GET') === 'GET' && hops < 3) return outside(new URL(r.go, u).href, o, hops + 1)
  return r
}
