// Runs the browser tests against a throwaway Desk server with temporary data.
// npm run check:browser            all of them
// npm run check:browser -- music   just these
// Needs Chrome installed and a build (npm run build).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const want = process.argv.slice(2), all = fs.readdirSync('tests/browser').filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4)), run = want.length ? want : all
const PORT = process.env.TEST_PORT ?? '8796', home = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-test-')), env = { ...process.env, PORT, DESK_DATA: home, DESK_DOOR: process.env.DESK_DOOR ?? 'off', DESK_AI: 'on', DESK_AI_URL: 'http://localhost:8797', DESK_AI_MODEL: 'test', DESK_CAPTIONS_URL: 'http://localhost:8797', DESK_BACKUPS: '0', DESK_NO_ENVFILE: '1', DESK: `http://localhost:${PORT}` }; delete env.DB_PATH; delete env.DATA_DIR; delete env.DATABASE_URL
// PG=1: the same tests on a real Postgres.
const pg = process.env.PG ? await (await import('./pg.mts')).realPostgres(54331) : null; if (pg) env.DATABASE_URL = pg.url
fs.mkdirSync('.shots', { recursive: true })
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
for (let i = 0; i < 80 && !await fetch(`${env.DESK}/healthz`).then(r => r.ok, () => false); i++) await new Promise(r => setTimeout(r, 150))
let failed = []
for (const t of run) {
  const out = []; const code = await new Promise(r => { const p = spawn(process.execPath, [`tests/browser/${t}.mjs`], { env }); const k = setTimeout(() => p.kill(), 240_000); for (const s of [p.stdout, p.stderr]) s.on('data', d => out.push(d)); p.on('exit', c => { clearTimeout(k); r(c) }) })
  const text = Buffer.concat(out).toString(), bad = code || /^FAIL|FAILED$/m.test(text) || !/ALL PASSED/.test(text); if (bad) failed.push(t)
  console.log(bad ? `✗ ${t}\n${text.split('\n').filter(l => !l.startsWith('PASS')).slice(0, 14).join('\n')}` : `✓ ${t} (${(text.match(/^PASS/gm) ?? []).length} checks)`)
}
server.kill(); await new Promise(r => setTimeout(r, 400)); await pg?.stop(); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 })
console.log(failed.length ? `\n${failed.length} failed: ${failed.join(', ')}` : '\nAll browser tests passed'); process.exit(failed.length ? 1 : 0)
