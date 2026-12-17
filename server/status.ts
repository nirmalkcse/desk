/*
 * How Desk is doing. /api/status is for everyone: is it working, and has it been. /metrics is for whoever
 * runs it: numbers Prometheus and Grafana read, only with the token set in DESK_METRICS. Neither says
 * anything about people or what they're working on.
 */
import { open } from './api'
import { app } from './api'
import { listBackups } from './backup'
import { bearer, log, tooMany, clientIp, type Req, type Res } from './http'
import * as hub from './hub'
import { liveStats } from './live'

const EDGES = [0.005, 0.025, 0.1, 0.5, 2.5, 10], started = Date.now()
const seen = new Map<string, { n: number; sum: number; under: number[] }>()
/** Pure: which part of Desk a request was for. Never the address itself, which can hold ids. */
export const partOf = (path: string) => (path.startsWith('/api/v1/') ? 'api' : path === '/mcp' ? 'mcp' : path.startsWith('/scim/') ? 'scim' : path.startsWith('/api/auth/') ? 'sign-in' : path.startsWith('/api/in/') ? 'code' : path.startsWith('/api/') ? 'app' : path.startsWith('/assets/') ? 'assets' : 'pages')
export function watch(req: Req, res: Res) {
  const at = performance.now(), part = partOf((req.url ?? '/').split('?')[0])
  res.once('close', () => { const k = `${part}|${Math.floor(res.statusCode / 100)}xx`, s = (performance.now() - at) / 1000, x = seen.get(k) ?? { n: 0, sum: 0, under: EDGES.map(() => 0) }; x.n++; x.sum += s; EDGES.forEach((e, i) => { if (s <= e) x.under[i]++ }); seen.set(k, x) })
}
let db = 0
const ping = async () => { const t = performance.now(); try { await app.db.get('SELECT 1 AS ok'); db = (performance.now() - t) / 1000; return true } catch { db = -1; return false } }
export async function metrics(req: Req, res: Res, url: URL): Promise<boolean> {
  if (url.pathname !== '/metrics') return false
  const want = process.env.DESK_METRICS; if (!want || bearer(req) !== want || tooMany(`metrics:${clientIp(req)}`, 120)) { res.writeHead(404); res.end(); return true }
  await ping(); const l = liveStats(), h = hub.stats(), m = process.memoryUsage(), one = (n: string, help: string, v: number) => `# HELP desk_${n} ${help}\n# TYPE desk_${n} gauge\ndesk_${n} ${v}\n`, waiting = (await app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM deliveries WHERE done IS NULL').catch(() => undefined))?.n ?? 0
  let t = one('up_seconds', 'Since this server started', Math.round((Date.now() - started) / 1000)) + one('people_connected', 'Browsers connected to shared spaces', h.connected) + one('spaces_open', 'Spaces someone has open', h.open) + one('rooms_open', 'Rooms and documents open', l.rooms) + one('people_in_rooms', 'Connections to rooms and documents', l.people) + one('database_seconds', 'How long the database took to answer (-1: it didn’t)', db) + one('memory_bytes', 'Memory in use', m.rss) + one('webhooks_waiting', 'Messages to other tools not delivered yet', waiting)
  t += '# HELP desk_request_seconds How long requests took\n# TYPE desk_request_seconds histogram\n'
  for (const [k, x] of seen) { const [part, status] = k.split('|'), l = `part="${part}",status="${status}"`; EDGES.forEach((e, i) => { t += `desk_request_seconds_bucket{${l},le="${e}"} ${x.under[i]}\n` }); t += `desk_request_seconds_bucket{${l},le="+Inf"} ${x.n}\ndesk_request_seconds_sum{${l}} ${x.sum.toFixed(4)}\ndesk_request_seconds_count{${l}} ${x.n}\n` }
  res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' }); res.end(t); return true
}

// ---------- a minute at a time ----------

const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10)
/** Pure: for each of the last days, how much of it Desk was up. Minutes nobody wrote down are minutes it was down, from the first day on. */
export function days(rows: { day: string; first: number; up: number; slow: number }[], now = Date.now(), n = 30) {
  const by = new Map(rows.map(r => [r.day, r])), born = rows[0]?.day
  return Array.from({ length: n }, (_, i) => { const t = now - (n - 1 - i) * 86400_000, day = dayOf(t), r = by.get(day); if (!born || day < born) return { day, up: null }; const from = day === born ? r!.first : Date.parse(day), to = day === dayOf(now) ? now : Date.parse(day) + 86400_000, all = Math.max(1, Math.floor((to - from) / 60_000)); return { day, up: Math.min(1, Math.round(((r?.up ?? 0) / all) * 10_000) / 10_000) } })
}
export function startStatus() {
  const beat = async () => { // several servers: whoever's first this minute writes it down
    const now = Date.now(), day = dayOf(now), minute = Math.floor(now / 60_000), ok = await ping(); if (!ok) return
    await app.db.run('INSERT INTO pulse (day, first, minute, up, slow) VALUES (?, ?, 0, 0, 0) ON CONFLICT (day) DO NOTHING', day, now); await app.db.run('UPDATE pulse SET up = up + 1, slow = slow + ?, minute = ? WHERE day = ? AND minute < ?', db > 0.5 ? 1 : 0, minute, day, minute)
  }
  void beat().catch(e => log('status', (e as Error).message)); setInterval(() => void beat().catch(() => {}), 60_000).unref()
}
open.get('status', async () => {
  const ok = await ping(), rows = ok ? await app.db.all('SELECT day, first, up, slow FROM pulse ORDER BY day DESC LIMIT 90') : [], last = listBackups().at(-1), d = days(rows.reverse() as never)
  const at = last && Date.parse(`${last.slice(0, 4)}-${last.slice(4, 6)}-${last.slice(6, 8)}T${last.slice(9, 11)}:${last.slice(11, 13)}:00Z`)
  return { ok, parts: [{ name: 'Working together', ok: true }, { name: 'Saving your work', ok }, ...(app.db.kind === 'sqlite' && Number(process.env.DESK_BACKUPS ?? 14) > 0 ? [{ name: 'Nightly backup', ok: !!at && Date.now() - at < 50 * 3600_000, at: at || null }] : [])], days: d }
})
