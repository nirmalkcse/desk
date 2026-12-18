// The world of Desk (design plan D5): a kitchen-timer dial you turn, slips that tear away, a ribbon on today, a share
// link that's a key on a tag, and none of it moving when someone asks for less motion.
import { chromium } from 'playwright-core'
const base = process.env.DESK ?? 'http://localhost:8799'
let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
const b = await chromium.launch({ channel: 'chrome', headless: true })
const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); p.setDefaultTimeout(15000)
await p.goto(base + '/#desk'); await p.waitForTimeout(800)
await p.getByRole('button', { name: 'Load a sample workspace' }).first().click(); await p.waitForTimeout(800)

// A slip tears away when flicked, and springs back from a nudge.
const slip = p.locator('.toast').last(), sb = await slip.boundingBox(), y = sb.y + sb.height / 2
await p.mouse.move(sb.x + 30, y); await p.mouse.down(); await p.mouse.move(sb.x + 60, y, { steps: 6 }); await p.waitForTimeout(250); await p.mouse.up(); await p.waitForTimeout(700)
ok('a nudged slip springs back', await p.locator('.toast').count() >= 1 && Math.abs((await slip.boundingBox()).x - sb.x) < 3)
await p.mouse.move(sb.x + 30, y); await p.mouse.down(); await p.mouse.move(sb.x + 260, y, { steps: 3 }); await p.mouse.up(); await p.waitForTimeout(900)
ok('a flicked slip tears away', await p.locator('.toast:not(.bye)').count() === 0)

// The kitchen timer.
await p.locator('.dock .tm').click(); await p.waitForTimeout(400)
const dial = p.locator('.dial svg'), d = await dial.boundingBox()
await p.mouse.move(d.x + d.width / 2, d.y + 8); await p.mouse.down(); await p.mouse.move(d.x + d.width / 2, d.y + d.height - 8, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(300)
ok('turning the dial to six o’clock sets half an hour', (await p.locator('.tsheet .dial-time').innerText()).trim() === '30:00')
await dial.focus(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(150)
ok('the arrow keys turn it five minutes at a time', (await p.locator('.tsheet .dial-time').innerText()).trim() === '25:00' && await dial.getAttribute('aria-valuenow') === '25')
await p.keyboard.press('Escape'); await p.mouse.click(5, 5)

// The Logbook's ribbon, and a share link as a key on a tag.
await p.goto(base + '/#logbook'); await p.waitForTimeout(900)
ok('a ribbon marks today in the week', await p.locator('.lb-bar.now').evaluate(e => getComputedStyle(e, '::before').content !== 'none'))
await p.goto(base + '/#drawer'); await p.waitForTimeout(400)
ok('the Drawer slides out', await p.locator('.drawer-page').evaluate(e => getComputedStyle(e).animationName === 'drawer-out'))

// Less motion: the moments stand still.
const q = await (await b.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })).newPage()
await q.goto(base + '/#drawer'); await q.waitForTimeout(500)
ok('with reduced motion, the Drawer doesn’t move', await q.locator('.drawer-page').evaluate(e => getComputedStyle(e).animationName === 'none'))

await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
