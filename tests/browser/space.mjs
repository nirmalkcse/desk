import { chromium } from 'playwright-core'
const URL = (process.env.DESK ?? 'http://localhost:8799') + '/', args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']
let bad = 0
const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
const until = async (f, ms = 10000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f().catch(() => null); if (v) return v; await new Promise(r => setTimeout(r, 150)) } return v }
const b = await chromium.launch({ channel: 'chrome', headless: true, args })
const person = async (name, color, opts = {}) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light', permissions: ['microphone', 'camera'], ...opts })
  const p = await ctx.newPage(); p.errs = []; p.on('console', m => m.type() === 'error' && p.errs.push(m.text())); p.on('pageerror', e => p.errs.push('PAGEERROR ' + e.message))
  await p.goto(URL)
  await p.evaluate(async ([name, color]) => {
    const r = await (await fetch('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, color, email: `${name.replace(" ","")}${Math.random().toString(36).slice(2)}@test.example`, password: crypto.randomUUID() }) })).json()
    localStorage.setItem('desk:auth', JSON.stringify({ token: r.token, user: r.user }))
  }, [name, color]); await p.reload()
  return { ctx, p }
}
const A = await person('Maya Rao', 4), B = await person('Dev Shah', 6), V = await person('Vik View', 2)
try {
  // Maya shares a space with one card
  await A.p.locator('a[href^="#s-"]').first().waitFor({ state: 'attached', timeout: 6000 }).catch(async () => { await A.p.screenshot({ path: `.shots/nospace.png` }) })
  await A.p.evaluate(() => { location.hash = document.querySelector('a[href^="#s-"]').getAttribute('href') }); await A.p.waitForTimeout(500)
  const inp = A.p.getByLabel('New card', { exact: true }).last(); await inp.fill('Draft the pitch'); await inp.press('Enter'); await A.p.waitForTimeout(400)
  await A.p.getByRole('button', { name: 'Share', exact: true }).click(); await A.p.getByRole('button', { name: 'Share this space' }).click()
  const invite = async role => { await A.p.getByLabel('Invite as').selectOption(role); await A.p.getByRole('button', { name: 'Create invite link' }).click(); return A.p.getByLabel('Invite link').inputValue() }
  const edit = await invite('editor'), view = await invite('viewer'); await A.p.getByRole('button', { name: 'Done', exact: true }).click()
  for (const [x, l] of [[B, edit], [V, view]]) { await x.p.goto(l); await x.p.reload(); await x.p.waitForFunction(() => location.hash.startsWith('#s-')); }
  await B.p.getByText('Draft the pitch').first().waitFor()
  ok('shared board opens for teammates', true)

  // Card presence + comments
  await B.p.locator('[data-card-id]', { hasText: 'Draft the pitch' }).click(); await B.p.getByLabel('Write a comment').waitFor()
  ok('card shows who has it open', await until(() => A.p.evaluate(() => { const a = document.querySelector('.card-who .av')?.getBoundingClientRect(), c = document.querySelector('.card-who')?.closest('.card').getBoundingClientRect(); return a && a.width < 24 && Math.abs(a.right - c.right) < 14 && a.right <= c.right && a.top >= c.top }), 4000))
  await B.p.getByLabel('Write a comment').fill('Can we lead with the pilot numbers?'); await B.p.keyboard.press('Enter')
  ok('comment count reaches the board', await until(() => A.p.locator('.card-talk').count(), 4000))
  await A.p.screenshot({ path: `.shots/s1-board.png` })
  await A.p.locator('[data-card-id]', { hasText: 'Draft the pitch' }).click(); await A.p.getByLabel('Write a comment').fill('Yes, adding them now'); await A.p.keyboard.press('Enter'); await A.p.waitForTimeout(700)
  ok('reply reaches them', await until(async () => (await B.p.locator('.talk-m p').count()) === 2, 4000)); await A.p.screenshot({ path: `.shots/s2-card.png` })
  await V.p.locator('[data-card-id]', { hasText: 'Draft the pitch' }).click(); await V.p.waitForTimeout(600)
  ok('viewer reads but can’t comment', (await V.p.locator('.talk-m p').count()) === 2 && (await V.p.getByLabel('Write a comment').count()) === 0)
  for (const x of [A, B, V]) await x.p.keyboard.press('Escape'); await A.p.keyboard.press('Escape'); await B.p.keyboard.press('Escape'); await A.p.waitForTimeout(500)

  // Dev is on another page; Maya calls from the board
  await B.p.evaluate(() => { location.hash = 'desk' }); await B.p.waitForTimeout(300)
  await A.p.getByRole('button', { name: 'Call', exact: true }).click(); await A.p.locator('.callbar .leave').waitFor()
  ok('call starts without leaving the board', await A.p.evaluate(() => location.hash.startsWith('#s-')))
  const t = B.p.locator('.toast', { hasText: 'started a call' }); await t.waitFor({ timeout: 5000 }); await B.p.screenshot({ path: `.shots/s3-notice.png` })
  ok('viewer sees Join on the board', await until(() => V.p.getByRole('button', { name: 'Join call' }).count(), 4000))
  await V.p.screenshot({ path: `.shots/s4-header.png` })
  await t.getByRole('button', { name: 'Join' }).click()
  ok('joins from the notice', await until(async () => (await A.p.locator('.cb-faces .av-wrap').count()) === 2))
  ok('stays on their page', await B.p.evaluate(() => location.hash === '#desk'))
  await A.p.keyboard.press('m'); ok('M works on a board', await until(() => B.p.locator('.cb-faces .talking').count(), 6000))
  await A.p.waitForTimeout(400); await A.p.screenshot({ path: `.shots/s5-oncall.png` })
  await A.p.getByRole('button', { name: 'Leave the call' }).click(); await B.p.getByRole('button', { name: 'Leave the call' }).click()
  ok('join button clears when the call ends', await until(async () => (await V.p.getByRole('button', { name: 'Join call' }).count()) === 0, 5000))

  // Door shut: calling lands at the door, not in the call
  const rid = await A.p.evaluate(() => { location.hash = [...document.querySelectorAll('a[href^="#room-"]')][0].getAttribute('href'); return location.hash })
  await A.p.locator('.door-btn').click(); await A.p.waitForTimeout(500); await A.p.screenshot({ path: `.shots/s7-door.png` }); await A.p.getByRole('radio', { name: /^Knock first/ }).click(); await A.p.waitForTimeout(400)
  const G = await person('Guest', 1); await G.p.evaluate(h => { location.hash = h }, rid)
  ok('a guest has to knock', await until(() => G.p.getByText('Knock, knock').count(), 5000) && await until(() => A.p.getByText('is knocking').count(), 4000))
  await A.p.getByRole('button', { name: 'Let in' }).click(); ok('and gets in when let in', await until(() => G.p.getByRole('button', { name: 'Start a call' }).count(), 4000))

  // Phone
  const M = await person('Mo Phone', 3, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await A.p.waitForTimeout(800); await A.p.screenshot({ path: `.shots/s8-ajar.png` }); await A.p.locator('.door-btn').click(); await A.p.getByRole('radio', { name: /^Open/ }).click(); ok('no dot and no selector in the top bar', (await A.p.locator('.room-top .live-dot, .room-top .seg').count()) === 0); await M.p.evaluate(h => { location.hash = h }, rid)
  await A.p.getByRole('button', { name: 'Start a call' }).click(); await M.p.getByRole('button', { name: 'Join call' }).click(); await M.p.locator('.callbar .leave').waitFor()
  await A.p.getByRole('button', { name: 'Turn camera on' }).click(); await until(() => M.p.locator('.st-tile video').count()); await M.p.waitForTimeout(1200)
  const fits = await M.p.evaluate(() => { const r = document.querySelector('.callbar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth })
  ok('call bar fits a phone', fits); await M.p.screenshot({ path: `.shots/s6-phone.png` })
  for (const [n, x] of Object.entries({ A, B, V, G, M })) if (x.p.errs.length) console.log('console', n, x.p.errs.slice(0, 5))
} catch (e) { bad++; console.log('CRASH', e.message.slice(0, 500)); await A.p.screenshot({ path: `.shots/crash-a.png` }); await B.p.screenshot({ path: `.shots/crash-b.png` }) }
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED')
