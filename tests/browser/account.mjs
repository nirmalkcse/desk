// A proper account (design plan D3): a front door that's a page, a profile with your photo, never asked your name
// again once signed in, templates you keep, and admin pages that don't exist for anyone who doesn't run the server.
import { chromium } from 'playwright-core'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
const base = process.env.DESK ?? 'http://localhost:8799'
let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
const b = await chromium.launch({ channel: 'chrome', headless: true })
const c = await b.newContext({ viewport: { width: 1280, height: 860 } }), p = await c.newPage(); p.setDefaultTimeout(15000)
const wait = ms => p.waitForTimeout(ms)

await p.goto(base + '/#logbook'); await wait(900)
await p.locator('.dock .me').click(); await p.locator('.rise-row', { hasText: 'Sign in' }).click(); await wait(700)
ok('signing in is a page of its own', await p.evaluate(() => location.hash) === '#signin' && await p.locator('.page.front .acct').count() === 1 && await p.locator('.overlay .acct').count() === 0)
await p.locator('.acct input[aria-label="Your name"]').fill('Rae Ramos'); await p.locator('input[type=email]').fill('rae@'); await p.locator('input[type=password]').focus(); await wait(150)
ok('an email is checked when you leave it, not while typing', await p.locator('#acct-email-err').count() === 1 && await p.locator('input[type=email]').getAttribute('aria-invalid') === 'true')
await p.locator('input[type=email]').fill('rae@acct.test'); await p.locator('input[type=password]').fill('short'); await p.locator('input[type=email]').focus(); await wait(150)
ok('a short password says why', await p.locator('#acct-pass-err').count() === 1)
await p.locator('input[type=password]').fill('a long test password'); await p.locator('.acct .btn.primary').click(); await wait(1500)
ok('afterwards, back where you were', await p.evaluate(() => location.hash) === '#logbook')

await p.goto(base + '/#room-acctroom1'); await wait(1800)
ok('signed in, a room never asks your name', await p.locator('.gate input').count() === 0)

await p.goto(base + '/#me'); await wait(1200)
ok('your profile shows your badge', (await p.locator('.ac-badge .badge-text > b').innerText()) === 'Rae Ramos')
const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.badge-face').click()]); await fc.setFiles(path.resolve('public/icon-192.png')); await wait(1800)
ok('a photo you add shows on your badge and in the dock', await p.locator('.ac-badge .av img').count() === 1 && await p.locator('.dock .av img').count() === 1)
await p.locator('input[aria-label="Your name"]').fill('Rae R.'); await p.locator('input[aria-label="Your name"]').blur(); await wait(800)
ok('changing your name changes it everywhere', (await p.locator('.ac-badge .badge-text > b').innerText()) === 'Rae R.')

await p.goto(base + '/#admin'); await wait(1200)
ok('the admin page is nothing to someone who doesn’t run the server', /nothing here/.test(await p.locator('.page').innerText()))
const db = new DatabaseSync(path.join(process.env.DESK_DATA, 'desk.db')); const me = db.prepare("SELECT id FROM users WHERE email = 'rae@acct.test'").get()
db.prepare('INSERT INTO server_admins (user_id, by_id, at) VALUES (?, ?, ?)').run(me.id, me.id, Date.now()); db.close()
await p.goto(base + '/#me'); await wait(1200)
ok('whoever runs it finds the way in on their profile', await p.locator('.ac-nav a[href="#me-server"]').count() === 1)
await p.locator('.ac-nav a[href="#me-server"]').click(); await wait(600)
ok('one click to the server admin', await p.locator('a[href="#admin"]').count() === 1)
await p.goto(base + '/#admin'); await wait(1500)
ok('and the admin page opens on how things are', /running|need/.test(await p.locator('.admin-say').innerText()) && await p.locator('.admin-people li').count() >= 1)

// A template you keep.
await p.goto(base + '/#desk'); await wait(600)
await p.keyboard.press('Control+k'); await wait(300); await p.keyboard.type('Ops'); await wait(200); await p.getByRole('option', { name: /New space “Ops”/ }).click(); await wait(900)
await p.getByRole('button', { name: 'More' }).click(); await p.getByRole('menuitem', { name: 'Save as a template' }).click(); await wait(300)
await p.locator('input[aria-label="Template name"]').fill('Ops weekly'); await p.getByRole('button', { name: 'Save template' }).click(); await wait(500)
await p.locator('.rail .rk:has(.rk-new)').hover(); await p.locator('.rail .rk:has(.rk-new)').click(); await wait(600)
ok('it waits under “Yours” next time you make a space', await p.locator('.ns-group', { hasText: 'Yours' }).count() === 1 && await p.locator('.presets button', { hasText: 'Ops weekly' }).count() === 1)

await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
