import { chromium } from 'playwright-core'
let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
const person = async (name, color, colorScheme = 'dark') => {
  const c = await b.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1.5, colorScheme }); await c.addInitScript(([n, k]) => { if (location.hostname === 'localhost') localStorage.getItem('desk:me') || localStorage.setItem('desk:me', JSON.stringify({ id: n, name: n, color: k })) }, [name, color])
  const p = await c.newPage(); p.errs = []; p.out = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('request', r => { const h = new URL(r.url()).hostname; if (/youtube|ytimg|spotify/.test(h)) p.out.push(h) }); return p
}
const until = async (f, ms = 12000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f().catch(() => null); if (v) return v; await new Promise(r => setTimeout(r, 150)) } return v }
const room = (process.env.DESK ?? 'http://localhost:8799') + '/#room-rdeck' + Math.random().toString(36).slice(2, 8), M = p => p.locator('.music')
const A = await person('Maya', 4), B = await person('Dev', 6, 'light'); await A.goto(room); await B.goto(room); await M(A).scrollIntoViewIfNeeded()
const paste = async (p, u) => { await M(p).getByLabel('Music link').fill(u); await p.keyboard.press('Enter'); await p.waitForTimeout(250) }
const yt = p => p.frames().filter(f => /youtube/.test(f.url())), real = async p => { const f = yt(p)[0]; return f && f.evaluate(() => { const v = document.querySelector('video'); return v && { t: v.currentTime, paused: v.paused, vol: v.volume, muted: v.muted, d: v.duration } }) }
const frames = p => p.locator('iframe[data-desk-player]').count(), btn = (p, n) => M(p).getByRole('button', { name: n, exact: true })

await paste(A, 'https://music.youtube.com/watch?v=M7lc1UVf-VE&si=x'); ok('nothing loads for others', !B.out.length)
ok('starts for whoever adds it', await until(async () => { const v = await real(A); return v && !v.paused && v.t > 0.3 })); ok('one player', (await frames(A)) === 1)
ok('real title, service right', await until(async () => /Embedded Web Player/.test(await M(A).locator('.mu-now b').textContent())) && (await M(A).locator('.mu-now small').textContent()).startsWith('YouTube Music'))
await A.waitForTimeout(900); await M(A).scrollIntoViewIfNeeded(); await M(A).screenshot({ path: `.shots/k1.png` })
// Never two at once
for (let i = 0; i < 6; i++) { await M(A).locator('.mu-queue li button').first().click({ force: true }); await A.waitForTimeout(60) } await A.waitForTimeout(500); ok('clicking the song over and over never starts a second one', (await frames(A)) === 1 && yt(A).length === 1)
await A.evaluate(() => { const f = document.querySelector('iframe[data-desk-player]').cloneNode(); f.style.display = 'none'; document.body.append(f) }); await paste(A, 'https://youtu.be/jNQXAC9IVRw'); await M(A).locator('.mu-queue li').nth(1).locator('button').first().click(); await A.waitForTimeout(600)
ok('the second link joined the queue', (await M(A).locator('.mu-queue li').count()) === 2)

// Controls, checked against the real video
const play = async () => { if (await btn(A, 'Play').count()) await btn(A, 'Play').click() }
await until(async () => (await real(A))?.d > 0); await play(); await until(async () => !(await real(A)).paused)
await btn(A, 'Pause').click(); ok('pause pauses', await until(async () => (await real(A)).paused, 3000)); await btn(A, 'Play').click(); ok('play plays', await until(async () => !(await real(A)).paused, 3000))
ok('next is off at the end of the queue', await btn(A, 'Next').isDisabled()); await btn(A, 'Previous').click(); await A.waitForTimeout(400)
let d = await until(async () => { const v = await real(A); return v?.d > 1000 && v.d }, 6000); if (!d) { await btn(A, 'Previous').click(); d = await until(async () => { const v = await real(A); return v?.d > 1000 && v.d }, 6000) } ok('previous goes back one', !!d, `${Math.round(d)}s`)
await until(async () => !(await real(A)).paused && (await real(A)).t > .2)
const s = M(A).locator('.mu-scrub'), r = await s.boundingBox(); await A.mouse.move(r.x + r.width * .2, r.y + 13); await A.mouse.down(); await A.mouse.move(r.x + r.width * .5, r.y + 13, { steps: 8 }); await A.waitForTimeout(250); await M(A).screenshot({ path: `.shots/k2.png` }); await A.mouse.up()
ok('dragging the line seeks', await until(async () => Math.abs((await real(A)).t / d - .5) < .02, 5000), `${((await real(A)).t / d * 100).toFixed(1)}%`)
// Some stretches of this video never finish loading in headless Chrome, and where a drag lands depends on the layout.
// The clock check is about keeping time while the sound plays, so if the sought spot doesn't play, go back to the start, which always does.
{ const t0 = (await real(A)).t; if (!await until(async () => (await real(A)).t > t0 + .4, 5000)) { await s.focus(); await A.keyboard.press('Home'); await until(async () => { const v = await real(A); return v.t > .5 && v.t < 30 }, 10000) } }
await A.waitForTimeout(1500) // let Desk's clock re-anchor to the video once it plays
const l1 = await M(A).locator('.mu-line .num').first().textContent(); await A.waitForTimeout(2100); const l2 = await M(A).locator('.mu-line .num').first().textContent(), v = await real(A); const sec = x => x.split(':').reduce((a, y) => a * 60 + +y, 0); ok('the clock keeps time with the sound', Math.abs(sec(l2) - v.t) < 1.5 && l1 !== l2, `${l2} vs ${v.t.toFixed(1)}s`)
await s.focus(); const t0 = (await real(A)).t; await A.keyboard.press('ArrowRight'); ok('arrow keys move 5 seconds', await until(async () => (await real(A)).t - t0 > 4, 3000))
await btn(A, 'Next').click(); ok('next plays the next one', await until(async () => { const v = await real(A); return v.d < 60 && !v.paused }, 8000)); ok('in the same player', (await frames(A)) === 1)
await btn(A, 'Mute the music').click(); ok('mute mutes', await until(async () => (await real(A)).muted, 3000)); await btn(A, 'Turn the music’s sound on').click(); await M(A).locator('.mu-vol2').hover(); await M(A).getByLabel('Music volume').fill('40'); ok('volume follows', await until(async () => { const v = await real(A); return !v.muted && Math.abs(v.vol - .4) < .12 }, 3000))
ok('others see the same queue, with names', await until(async () => /Me at the zoo/.test(await M(B).locator('.mu-queue').textContent()), 5000)); await M(B).scrollIntoViewIfNeeded(); await M(B).screenshot({ path: `.shots/k3.png` })

// Off to another page and back
const f = yt(A)[0]; await f.evaluate(() => { window.__m = 1 }); await A.evaluate(() => { location.hash = 'desk' }); await A.waitForTimeout(900)
ok('follows you without restarting', (await A.locator('.mu-float.on iframe').count()) === 1 && (await yt(A)[0].evaluate(() => window.__m)) === 1); await A.screenshot({ path: `.shots/k4.png` })
await A.locator('.mu-float').getByRole('button', { name: 'Previous' }).click(); await A.waitForTimeout(300); ok('controls work from there', await until(async () => (await real(A)).t < 4, 3000)); await A.locator('.mu-float').getByRole('button', { name: /^Pause|^Play/ }).click()
await A.evaluate(h => { location.hash = h }, new URL(room).hash); await A.waitForTimeout(900); ok('and comes home', (await M(A).locator('iframe').count()) === 1 && (await frames(A)) === 1)
await M(A).locator('.mu-queue li.on').hover(); await M(A).locator('.mu-queue li.on').getByRole('button', { name: /Remove/ }).click(); ok('removing the one playing stops it', await until(async () => (await frames(A)) === 0, 3000)); await A.waitForTimeout(400)
await A.locator('.toast button', { hasText: 'Undo' }).last().click(); ok('undo restores the queue', await until(async () => (await M(A).locator('.mu-queue li').count()) === 2, 3000))
await paste(A, 'https://spotify.link/Abc'); await M(A).locator('.mu-queue li').nth(2).locator('button').first().click(); ok('a Jam explains itself', await until(() => M(A).locator('.mu-out', { hasText: 'Jams only run' }).count(), 3000)); await M(A).screenshot({ path: `.shots/k5.png` })
for (const [n, p] of Object.entries({ A, B })) if (p.errs.length) { bad++; console.log('errors', n, p.errs.slice(0, 3)) }
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED')
