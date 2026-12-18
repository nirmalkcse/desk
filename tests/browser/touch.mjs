// Things that move like things (design plan D1): the card as a sheet you pull down on a phone, rows you
// swipe, one press for every control, and counts that roll. Real touch events, through Chrome's own protocol.
import { chromium } from 'playwright-core'
const base = process.env.DESK ?? 'http://localhost:8799'
let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
const b = await chromium.launch({ channel: 'chrome', headless: true })

const phone = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), p = await phone.newPage(); p.setDefaultTimeout(15000)
const cdp = await phone.newCDPSession(p)
const touch = async (pts, dt = 16) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pts[0]] }); for (const q of pts.slice(1)) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [q] }); await p.waitForTimeout(dt) } await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) }
const line = (x0, y0, x1, y1, n) => Array.from({ length: n + 1 }, (_, i) => ({ x: x0 + (x1 - x0) * i / n, y: y0 + (y1 - y0) * i / n }))
await p.goto(base + '/#desk'); await p.waitForTimeout(800)
await p.getByRole('button', { name: 'Load a sample workspace' }).first().click(); await p.waitForTimeout(1500)

// The card on a phone: a sheet from the bottom.
await p.goto(base + '/#s-demo-s-1'); await p.waitForTimeout(900)
await p.getByText('Practice pitch with a second-year').first().click(); await p.waitForTimeout(900)
const sheet = () => p.locator('.lift-paper').boundingBox()
const r = await sheet()
ok('the card opens as a sheet resting on the bottom edge', Math.abs(r.y + r.height - 844) < 2 && Math.abs(r.width - 390) < 2, `${Math.round(r.y + r.height)} / ${Math.round(r.width)}`)
const top = await p.locator('.lift-top').boundingBox(), tx = top.x + top.width / 2, ty = top.y + top.height / 2
await touch(line(tx, ty, tx, ty + 50, 10), 30); await p.waitForTimeout(900)
ok('a slow short pull springs back', await p.locator('.lift').count() === 1 && Math.abs((await sheet()).y - r.y) < 2)
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] })
for (const q of line(tx, ty, tx, ty - 200, 10).slice(1)) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [q] }); await p.waitForTimeout(16) }
const gave = r.y - (await sheet()).y
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(900)
ok('pulled up, it gives way less than the finger moves', gave > 10 && gave < 120, `${Math.round(gave)} px for 200`)
await touch(line(tx, ty, tx, ty + 160, 4), 12); await p.waitForTimeout(1000)
ok('a quick flick down puts it back', await p.locator('.lift').count() === 0)

// Rows you swipe (list view): right finishes, left puts it in the drawer, a slow nudge does nothing.
await p.getByRole('tab', { name: 'List' }).first().click(); await p.waitForTimeout(900)
const rowOf = t => p.locator('.row', { hasText: t }).first(), mid = async t => { const q = await rowOf(t).boundingBox(); return q.y + q.height / 2 }
const groups = async () => (await p.locator('h2[data-glide]').allTextContents()).join(' ')
const before = await groups()
let y = await mid('Appendix: risks and mitigations'); await touch(line(130, y, 170, y, 10), 30); await p.waitForTimeout(700)
ok('a slow nudge sideways does nothing', await groups() === before && await p.locator('.lift').count() === 0)
y = await mid('Appendix: risks and mitigations'); await touch(line(130, y, 340, y, 5), 12); await p.waitForTimeout(1200)
ok('a flick right finishes the card', /Done\s*4/.test(await groups()), await groups())
ok('…without opening it', await p.locator('.lift').count() === 0)
y = await mid('Submit final deck to judges'); await touch(line(330, y, 100, y, 5), 12); await p.waitForTimeout(1400)
ok('a flick left puts it in the drawer, with Undo', await rowOf('Submit final deck to judges').count() === 0 && await p.getByText('Put in the drawer').count() > 0)
await phone.close()

// One press, and counts that roll (desktop).
const desk = await b.newContext({ viewport: { width: 1280, height: 860 } }), d = await desk.newPage(); d.setDefaultTimeout(15000)
await d.goto(base + '/#desk'); await d.waitForTimeout(800)
await d.getByRole('button', { name: 'Load a sample workspace' }).first().click(); await d.waitForTimeout(1500)
await d.goto(base + '/#s-demo-s-1'); await d.waitForTimeout(900)
const share = d.getByRole('button', { name: 'Share' }).first(), sb = await share.boundingBox()
await d.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2); await d.mouse.down(); await d.waitForTimeout(140)
const sunk = await share.evaluate(e => parseFloat(getComputedStyle(e).scale))
await d.mouse.move(sb.x + sb.width / 2, sb.y + 300); await d.mouse.up(); await d.waitForTimeout(700)
const back = await share.evaluate(e => getComputedStyle(e).scale)
ok('a button sinks on the way down and comes back', sunk < 0.99 && sunk > 0.9 && (back === 'none' || parseFloat(back) === 1), `${sunk} → ${back}`)
const count = d.locator('.col-h .c').first()
ok('a column count reads as its number', (await count.textContent()).trim() === '3', JSON.stringify(await count.textContent()))
await d.locator('.card', { hasText: 'Appendix: risks and mitigations' }).locator('.check').click(); await d.waitForTimeout(900)
ok('…and changes when a card leaves', (await count.textContent()).trim() === '2', JSON.stringify(await count.textContent()))
await desk.close()

await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
