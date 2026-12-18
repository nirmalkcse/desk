import { chromium } from 'playwright-core'
let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const start = async o => {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 }, ...o }); const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => m.type() === 'error' && p.errs.push(m.text()))
  await p.goto((process.env.DESK ?? 'http://localhost:8799') + '/#sample'); await p.waitForTimeout(900); await p.evaluate(() => { location.hash = 'desk' }); await p.waitForTimeout(500)
  for (const t of ['Email Sam today', 'Print the posters today']) { const i = p.getByLabel('New card', { exact: true }).last(); await i.fill(t); await i.press('Enter'); await p.waitForTimeout(150) }
  return p
}
const mid = async l => { const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2] }
const quiet = p => p.waitForFunction(() => !document.querySelector('.paper-stage,[data-live],.carried') && !document.documentElement.classList.contains('sticking'), null, { timeout: 9000 }).then(() => true, () => false)
const p = await start(); const note = t => p.locator('.note:not(.carried)', { hasText: t })
ok('a new note is put down, not just shown', (await p.locator('.note[data-live]').count()) > 0); ok('then lies still and stops using the graphics card', await quiet(p))
ok('the arc is gone', (await p.locator('.arc').count()) === 0)
const n0 = await p.locator('.note:not(.carried)').count(), grab = async (l, dx = 0, dy = 30) => { const [x, y] = await mid(l); await p.mouse.move(x + dx, y + dy); await p.mouse.down(); await p.mouse.move(x + dx + 12, y + dy + 4, { steps: 3 }); return [x, y] }

// Anywhere on the page
const spot = async (t, x, y) => { await grab(note(t)); await p.mouse.move(x, y, { steps: 14 }); await p.waitForTimeout(500); await p.mouse.up(); await p.waitForTimeout(150); await quiet(p); return mid(note(t)) }
{ const [x, y] = await spot('Email Sam', 1120, 130); const q = await note('Email Sam').evaluate(e => [e.offsetWidth, e.offsetHeight]); ok('and keeps its shape', Math.abs(q[0] - q[1]) < 2, q.join()); ok('sticks where you let go: top right', Math.hypot(x - 1120, y - 104) < 25 && await note('Email Sam').evaluate(e => e.classList.contains('placed')), `${x | 0},${y | 0}`) }
{ const [x, y] = await spot('Print the posters', 620, 640); ok('over the week too, without changing its day', Math.hypot(x - 620, y - 610) < 25 && (await p.locator('.note:not(.carried)').count()) === n0, `${x | 0},${y | 0}`) }
{ const before = await mid(note('Email Sam')); await p.evaluate(() => document.querySelector('.content').scrollTo(0, 120)); await p.waitForTimeout(200); const a = await mid(note('Email Sam')); ok('it scrolls with the page', Math.abs(before[1] - a[1] - 120) < 2); await p.evaluate(() => document.querySelector('.content').scrollTo(0, 0)) }
const kept = await mid(note('Email Sam')); await p.reload(); await p.waitForTimeout(1500); { const a = await mid(note('Email Sam')); ok('still there after a reload', Math.hypot(a[0] - kept[0], a[1] - kept[1]) < 3) }
await p.setViewportSize({ width: 960, height: 900 }); await p.waitForTimeout(400); { const r = await note('Email Sam').boundingBox(); ok('stays inside a smaller window', r.x >= 60 && r.x + r.width <= 960) } await p.setViewportSize({ width: 1280, height: 900 }); await p.waitForTimeout(300)
// Most recent on top
await spot('Email Sam', 640, 600); ok('the last one down lies on top', await p.evaluate(() => { const z = t => +[...document.querySelectorAll('.placed')].find(e => e.textContent.includes(t)).style.zIndex; return z('Email Sam') > z('Print the posters') }))
await p.locator('.sec-act', { hasText: 'Tidy up' }).click(); await p.waitForTimeout(700); ok('Tidy up puts them back in the row', (await p.locator('.placed').count()) === 0); await p.locator('.toast button', { hasText: 'Undo' }).last().click(); await p.waitForTimeout(400); ok('and can be undone', (await p.locator('.placed').count()) === 2); await p.locator('.sec-act', { hasText: 'Tidy up' }).click(); await p.waitForTimeout(700)

// Escape; small nudge
{ const was = await mid(note('Email Sam')); await grab(note('Email Sam')); await p.mouse.move(900, 300, { steps: 8 }); await p.keyboard.press('Escape'); await p.mouse.up(); await quiet(p); const a = await mid(note('Email Sam')); ok('Escape puts it back', Math.hypot(a[0] - was[0], a[1] - was[1]) < 3 && (await p.locator('.placed,.pages,.lift').count()) === 0) }
{ await grab(note('Email Sam')); await p.waitForTimeout(200); await p.mouse.up(); await quiet(p); ok('barely moved: it goes back in the row', (await p.locator('.placed').count()) === 0) }
// Calendar page, Done, click, tick
{ await grab(note('Email Sam')); await p.waitForTimeout(500); const pg = p.locator('.pg').nth(2), day = await pg.getAttribute('data-drop'), [x, y] = await mid(pg); await p.mouse.move(x, y, { steps: 12 }); await p.waitForTimeout(400); ok('the page lifts to take it', await pg.evaluate(e => e.classList.contains('taking'))); await p.screenshot({ path: `.shots/d2-over.png` }); await p.mouse.up(); await p.waitForTimeout(900); ok('dropping it there moves the day', (await note('Email Sam').count()) === 0 && await p.evaluate(() => document.querySelectorAll('.wk-day')[2].getAttribute('aria-label').includes('Email Sam')), day); await p.locator('.toast button', { hasText: 'Undo' }).last().click(); await p.waitForTimeout(500) }
{ await quiet(p); await grab(note('Email Sam')); await p.waitForTimeout(500); const [x, y] = await mid(p.locator('.pg.fin')); await p.mouse.move(x, y, { steps: 10 }); await p.waitForTimeout(200); await p.mouse.up(); await p.waitForTimeout(1200); ok('dropping on Done finishes it', await note('Email Sam').evaluate(e => e.classList.contains('done'))) }
await quiet(p); await note('Market sizing').click({ position: { x: 90, y: 130 } }); await p.waitForTimeout(600); ok('a plain click still opens the card', (await p.locator('.lift').count()) === 1); await p.keyboard.press('Escape'); await p.waitForTimeout(600)
await note('Market sizing').locator('.check').click(); await p.waitForTimeout(900); ok('ticking still works', await note('Market sizing').evaluate(e => e.classList.contains('done')))
// A breeze: only a real sweep, and softly
{ await p.mouse.move(20, 560); await quiet(p); await p.waitForTimeout(300)
  await p.evaluate(() => { window.__m = []; window.__live = 0; addEventListener('pointermove', e => __m.push([Math.round(e.timeStamp), e.clientX, e.clientY])); const f = () => { if (document.querySelector('.note[data-live]')) __live++; requestAnimationFrame(f) }; f() })
  await p.mouse.move(900, 572, { steps: 5 }); await p.waitForTimeout(1200); const [m, live] = await p.evaluate(() => [__m, __live]); ok('a quick sweep stirs notes it passes', live > 5, `${live} frames ${live ? '' : JSON.stringify(m)}`); await p.mouse.move(20, 300); ok('and they settle', await quiet(p)) }
// Leaving the page mid-hover leaves nothing behind
{ const [x, y] = await mid(p.locator('.wall .note').first()); await p.mouse.move(x, y + 60); await p.waitForTimeout(200); await p.evaluate(() => { location.hash = 'logbook' }); await p.waitForTimeout(400); ok('leaving the page cleans up', (await p.locator('.paper-stage').count()) === 0) }
ok('no errors', !p.errs.length, p.errs.slice(0, 3).join(' | '))

// A finger
const m = await start({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const cdp = await m.context().newCDPSession(m); await quiet(m)
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }), sc = () => m.evaluate(() => document.querySelector('.content').scrollTop)
await m.evaluate(() => document.querySelector('.wall').scrollIntoView({ block: 'start' })); await m.waitForTimeout(400)
const t = m.locator('.wall .note').nth(2), [tx, ty] = await mid(t), s0 = await sc()
await touch('touchStart', tx, ty); for (let i = 1; i < 10; i++) { await touch('touchMove', tx, ty - i * 12); await m.waitForTimeout(16) } await touch('touchEnd'); await m.waitForTimeout(400); ok('phone: swiping over notes still scrolls', (await sc()) !== s0)
await m.evaluate(s => { document.querySelector('.content').scrollTop = s }, s0); await m.waitForTimeout(300)
await touch('touchStart', tx, ty); await m.waitForTimeout(450); ok('phone: press and hold picks it up', (await m.locator('.pages').count()) === 1); for (let i = 1; i <= 12; i++) { await touch('touchMove', tx + i * 10, ty + i * 9); await m.waitForTimeout(18) } await m.waitForTimeout(300); await m.screenshot({ path: `.shots/d4-phone.png` }); await touch('touchEnd'); await quiet(m)
{ const r = await t.boundingBox(); ok('phone: sticks where you let go, on screen', r && r.x >= 0 && r.x + r.width <= 390, JSON.stringify(r)) } ok('phone: no errors', !m.errs.length, m.errs[0] ?? '')

// Reduced motion
const q = await start({ reducedMotion: 'reduce' }); { const n = q.locator('.note:not(.carried)', { hasText: 'Email Sam' }), [a, c] = await mid(n); await q.mouse.move(a, c); await q.waitForTimeout(200); ok('reduced motion: nothing moves on hover', (await q.locator('[data-live],.paper-stage').count()) === 0); await q.mouse.down(); await q.mouse.move(1100, 200, { steps: 5 }); await q.waitForTimeout(100); await q.mouse.up(); await q.waitForTimeout(300); const [x, y] = await mid(n); ok('reduced motion: you can still stick it anywhere', Math.hypot(x - 1100, y - 200) < 30, `${x | 0},${y | 0}`) }
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED')
