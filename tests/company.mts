// A whole company at once: 10,000 people in 200 spaces, on several servers sharing one real Postgres,
// all on this one computer. Everyone's working; halfway, one server is switched off.
//   npx tsx tests/company.mts        PEOPLE=2000 SERVERS=3 for something smaller
import { fork, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
const PEOPLE = Number(process.env.PEOPLE ?? 10_000), EACH = 50, SERVERS = Number(process.env.SERVERS ?? 4), WORKERS = Number(process.env.WORKERS ?? 5), CARDS = 200, SECONDS = Number(process.env.SECONDS ?? 60), GAP = 30_000, PORTS = Array.from({ length: SERVERS }, (_, i) => 8780 - i), wait = (ms: number) => new Promise(r => setTimeout(r, ms))

if (process.argv[2] === 'people') { // ---------- one worker: a few thousand people ----------
  const from = Number(process.argv[3]), to = Number(process.argv[4]); let online = 0, sent = 0, acked = 0, heard = 0, moved = 0, busy = false; const lat: number[] = [], mine = new Map<string, string>(), downs: number[] = []
  class One {
    out = new Map<string, { at: number; m: string }>(); seq = 0; ready = false; ws!: WebSocket; s: string; n = 0; off = 0
    constructor(public i: number, public at: number) { this.s = `space-${Math.floor(i / EACH)}`; this.link() }
    link() {
      const ws = this.ws = new WebSocket(`ws://127.0.0.1:${PORTS[this.at]}/live`, { perMessageDeflate: false }); ws.on('error', () => {}); ws.on('open', () => ws.send(`{"t":"hi","token":"tok${this.i}"}`))
      ws.on('close', () => { if (this.ready) { online--; this.off = performance.now(); moved++ } this.ready = false; this.at = (this.at + 1 + Math.floor(Math.random() * (SERVERS - 1))) % SERVERS; setTimeout(() => this.link(), 200 + Math.random() * 3000) })
      ws.on('message', d => { const t = String(d); if (t.startsWith('{"t":"who"')) return; const m = JSON.parse(t); if (m.t === 'hi') ws.send(`{"t":"open","space":"${this.s}","seq":${this.seq}}`); else if (m.t === 'rows') { if (m.seq != null) this.seq = m.seq; if (m.ready) { this.ready = true; online++; if (this.off) { downs.push(performance.now() - this.off); this.off = 0 } for (const o of this.out.values()) ws.send(o.m) } } else if (m.t === 'ops') { this.seq = m.seq; heard++; this.done(m.op) } else if (m.t === 'ack') this.done(m.op); else if (m.t === 'no') { if (m.retry) setTimeout(() => { const o = this.out.get(m.op); if (o && this.ready) this.ws.send(o.m) }, 500) } })
    }
    done(op: string) { const o = this.out.get(op); if (!o) return; lat.push(performance.now() - o.at); this.out.delete(op); acked++ }
    edit() { const op = `${this.i}-${++this.n}`, card = `${this.s}-mine-${this.i}`; mine.set(card, op); const m = JSON.stringify({ t: 'push', space: this.s, op, changes: [{ k: 'cards', id: card, set: { id: card, spaceId: this.s, title: op } }] }); this.out.set(op, { at: performance.now(), m }); sent++; if (this.ready) this.ws.send(m) }
  }
  const all: One[] = []; for (let i = from; i < to; i++) { all.push(new One(i, i % SERVERS)); if (i % 40 === 0) await wait(40) }
  process.on('message', (m: string) => { if (m === 'work') { busy = true; for (const p of all) setTimeout(function go() { if (!busy) return; p.edit(); setTimeout(go, GAP * (0.5 + Math.random())) }, Math.random() * GAP) } else if (m === 'stop') busy = false; else if (m === 'report') { process.send!({ final: [...mine], lat: lat.filter((_, i) => i % Math.ceil(lat.length / 20_000) === 0), downs }) } })
  setInterval(() => process.send!({ online, sent, acked, heard, moved, waiting: all.reduce((n, p) => n + p.out.size, 0) }), 500)
} else { // ---------- the company ----------
  const { realPostgres } = await import('./pg.mts'), { default: pg } = await import('pg'), db = await realPostgres(54330, ['-c', 'max_connections=200', '-c', 'shared_buffers=512MB']), home = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-firm-'))
  const clean = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DESK_|DATA_DIR|DB_PATH|DATABASE_URL)/.test(k))), DESK_NO_ENVFILE: '1' }, up = PORTS.map(p => spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...clean, PORT: String(p), DESK_DATA: home, DATABASE_URL: db.url, DESK_BACKUPS: '0' }, stdio: ['ignore', 'ignore', 'inherit'] }))
  for (const p of PORTS) for (let i = 0; i < 200 && !await fetch(`http://127.0.0.1:${p}/healthz`).then(r => r.ok, () => false); i++) await wait(150)
  const q = new pg.Client(db.url); await q.connect(); const now = Date.now(), SP = Math.ceil(PEOPLE / EACH)
  await q.query(`INSERT INTO users (id, email, name, color, pass, created) SELECT 'u' || i, 'u' || i || '@x.co', 'Person ' || i, i % 8, 'none', ${now} FROM generate_series(0, ${PEOPLE - 1}) i`); await q.query("INSERT INTO orgs (id, name, created) VALUES ('o', 'Big', 1)"); await q.query(`INSERT INTO org_members (org_id, user_id, role, joined) SELECT 'o', 'u' || i, 'member', 1 FROM generate_series(0, ${PEOPLE - 1}) i`)
  await q.query(`INSERT INTO spaces (id, name, created, org_id, next_n) SELECT 'space-' || i, 'Space ' || i, 1, 'o', ${CARDS} FROM generate_series(0, ${SP - 1}) i`); await q.query(`INSERT INTO members (space_id, user_id, role, joined) SELECT 'space-' || (i / ${EACH}), 'u' || i, 'editor', 1 FROM generate_series(0, ${PEOPLE - 1}) i`)
  await q.query(`INSERT INTO space_rows (space_id, kind, id, seq, gone, data) SELECT 'space-' || s, 'cards', 'space-' || s || '-k' || k, 0, 0, json_build_object('id', 'space-' || s || '-k' || k, 'spaceId', 'space-' || s, 'title', 'Task ' || k, 'notes', repeat('Context and links. ', 8), 'n', k)::text FROM generate_series(0, ${SP - 1}) s, generate_series(1, ${CARDS}) k`)
  for (let i = 0; i < PEOPLE; i += 5000) await q.query('INSERT INTO sessions (hash, user_id, created, seen) SELECT * FROM unnest($1::text[], $2::text[], $3::bigint[], $3::bigint[])', [Array.from({ length: Math.min(5000, PEOPLE - i) }, (_, j) => crypto.createHash('sha256').update('tok' + (i + j)).digest('hex')), Array.from({ length: Math.min(5000, PEOPLE - i) }, (_, j) => 'u' + (i + j)), Array.from({ length: Math.min(5000, PEOPLE - i) }, () => now)])
  await q.query('ANALYZE'); console.log(`${SERVERS} servers, one Postgres, ${SP} spaces, ${(SP * CARDS).toLocaleString('en')} cards`)
  const stat: any[] = [], crew = Array.from({ length: WORKERS }, (_, w) => { const c = fork('tests/company.mts', ['people', String(Math.floor((PEOPLE * w) / WORKERS)), String(Math.floor((PEOPLE * (w + 1)) / WORKERS))], { execArgv: ['--import', 'tsx', '--max-old-space-size=3000'], env: process.env }); c.on('message', (m: any) => { if (m.final) stat[w].end = m; else stat[w] = { ...stat[w], ...m } }); stat[w] = {}; return c }), sum = (k: string) => stat.reduce((n, s) => n + (s[k] ?? 0), 0)
  let t = performance.now(); while (sum('online') < PEOPLE && performance.now() - t < 300_000) await wait(250); console.log(`${sum('online').toLocaleString('en')} people connected in ${((performance.now() - t) / 1000).toFixed(0)} s`); if (sum('online') < PEOPLE) process.exitCode = 1
  crew.forEach(c => c.send('work')); await wait(SECONDS * 500); const before = sum('online'); up[0].kill('SIGKILL'); t = performance.now(); await wait(1200); console.log(`one server switched off: ${(before - sum('online')).toLocaleString('en')} people lost their connection`)
  // it isn't in the list any more, as a load balancer would see to
  while (sum('online') < PEOPLE && performance.now() - t < 180_000) await wait(200); console.log(`everyone was back on another server in ${((performance.now() - t) / 1000).toFixed(0)} s`); await wait(Math.max(0, SECONDS * 500 - (performance.now() - t)))
  crew.forEach(c => c.send('stop')); t = performance.now(); while (sum('waiting') && performance.now() - t < 60_000) await wait(300); await wait(800); crew.forEach(c => c.send('report')); while (stat.some(s => !s.end)) await wait(100)
  const lat = stat.flatMap(s => s.end.lat).sort((a: number, b: number) => a - b), pct = (p: number) => Math.round(lat[Math.floor(lat.length * p)]), want = new Map<string, string>(stat.flatMap(s => s.end.final)), have = new Map((await q.query("SELECT id, data::json->>'title' AS t FROM space_rows WHERE id LIKE '%-mine-%'")).rows.map(r => [r.id, r.t])), lost = [...want].filter(([k, v]) => have.get(k) !== v)
  console.log(`${sum('sent').toLocaleString('en')} changes made, ${sum('acked').toLocaleString('en')} confirmed, ${sum('heard').toLocaleString('en')} deliveries`); console.log(`confirmed in ${pct(.5)} ms typically, 95% within ${pct(.95)} ms, 99% within ${pct(.99)} ms (including the switch-off)`); console.log(lost.length ? `FAIL ${lost.length} changes lost: ${JSON.stringify(lost.slice(0, 3))}` : `PASS nothing lost: all ${want.size.toLocaleString('en')} people’s last change is there`)
  for (const p of PORTS.slice(1)) { const h = await (await fetch(`http://127.0.0.1:${p}/healthz`)).json() as any; console.log(`server ${p}: ${h.connected} people`) }
  crew.forEach(c => c.kill()); up.forEach(u => u.kill()); await q.end(); await wait(800); await db.stop(); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }); process.exit(lost.length || sum('acked') !== sum('sent') ? 1 : process.exitCode ?? 0)
}
