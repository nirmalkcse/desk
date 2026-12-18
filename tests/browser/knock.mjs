// Knocks (design plan D4): calling someone into a room rings on their screen; Not now sends a word back; Join walks
// them in; while they focus, the call waits. Two people, two browsers.
import { chromium } from 'playwright-core'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
const base = process.env.DESK ?? 'http://localhost:8799'
let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
const until = async (f, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f().catch(() => false)) return Date.now() - t + 1; await new Promise(r => setTimeout(r, 50)) } return 0 }
async function person(name, email) {
  const r = await fetch(base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, email, password: 'a long test password' }) }).then(r => r.json())
  const c = await b.newContext({ viewport: { width: 1280, height: 860 } }); await c.addInitScript(a => { if (location.hostname === 'localhost') localStorage.setItem('desk:auth', a) }, JSON.stringify({ token: r.token, user: r.user }))
  const p = await c.newPage(); p.setDefaultTimeout(15000); p.token = r.token; p.id = r.user.id; return p
}
const A = await person('Ada Lin', 'ada@knock.test'), B = await person('Ben Ito', 'ben@knock.test')
const org = await fetch(base + '/api/orgs', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${A.token}` }, body: JSON.stringify({ name: 'Knock Co' }) }).then(r => r.json())
const db = new DatabaseSync(path.join(process.env.DESK_DATA, 'desk.db')); db.prepare("INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, 'member', ?)").run(org.id, B.id, Date.now()); db.close()

await B.goto(base + '/#desk'); await A.goto(base + '/#room-rknockroom1'); await A.waitForTimeout(1800); await B.waitForTimeout(800)
const callBen = async () => { await A.locator('.invite-menu > .btn').click(); await A.locator('.invite-pop .pick button', { hasText: 'Ben Ito' }).click() }
await callBen()
const t = await until(() => B.locator('.knock-slip', { hasText: 'Ada Lin is calling you into' }).count())
ok('calling someone in rings on their screen within a second and a half', t > 0 && t < 1500, `${t} ms`)
await B.screenshot({ path: '.shots/knock.png' })
await B.locator('.knock-slip .btn', { hasText: 'Not now' }).click(); await B.locator('.knock-slip .btn', { hasText: 'In 5 minutes' }).click()
const word = await until(async () => (await fetch(base + '/api/notices', { headers: { authorization: `Bearer ${A.token}` } }).then(r => r.json())).list.some(n => n.kind === 'slip' && /In 5 minutes/.test(n.text)))
ok('Not now sends a word back, at once', word > 0 && await B.locator('.knock-slip').count() === 0)
await callBen(); await until(() => B.locator('.knock-slip').count())
await B.locator('.knock-slip .btn', { hasText: 'Join' }).click(); await B.waitForTimeout(500)
ok('Join walks them in', await B.evaluate(() => location.hash) === '#room-rknockroom1')
await fetch(base + '/api/me/focus', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${B.token}` }, body: JSON.stringify({ ends: Date.now() + 3600_000 }) })
await B.goto(base + '/#desk'); await B.waitForTimeout(800); await callBen()
ok('while they focus, the call waits for their break', !(await until(() => B.locator('.knock-slip').count(), 2000)))
ok('…and the caller is told so', await until(() => A.getByText('will see it at their next break').count()) > 0)

await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
