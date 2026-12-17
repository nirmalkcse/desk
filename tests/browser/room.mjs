import { chromium } from 'playwright-core'
// A voice made of nothing but sine waves, switching on and off like speech. No recording needed.
import fs from 'node:fs'; import os from 'node:os'
const voiceFile = os.tmpdir().replace(/\\/g, '/') + '/desk-test-voice.wav'
{ const R = 48000, n = R * 4, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(R, 24); b.writeUInt32LE(R * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) { const t = i / R, on = t % 2 < 1.5 ? 1 : 0; b.writeInt16LE(Math.round(on * 20000 * (Math.sin(t * 2 * Math.PI * 160) + 0.6 * Math.sin(t * 2 * Math.PI * 320) + 0.4 * Math.sin(t * 2 * Math.PI * 720)) / 2), 44 + i * 2) } fs.writeFileSync(voiceFile, b) }
const URL = (process.env.DESK ?? 'http://localhost:8799') + '/'
const args = (media, voice) => [`--use-fake-device-for-media-stream=display-media-type=${media}`, ...(voice ? ['--use-file-for-fake-audio-capture=' + voiceFile] : []), '--use-fake-ui-for-media-stream', '--auto-select-tab-capture-source-by-title=Quarterly plan', '--autoplay-policy=no-user-gesture-required']
let bad = 0
const ok = (n, v, extra = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, extra) }
const open = async (name, color, scheme = 'light', media = 'monitor', voice = false) => {
  const b = await chromium.launch({ channel: 'chrome', headless: true, args: args(media, voice) })
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: scheme, permissions: ['microphone', 'camera', 'clipboard-write'] })
  await ctx.addInitScript(([name, color]) => {
    localStorage.getItem('desk:me') || localStorage.setItem('desk:me', JSON.stringify({ id: 'u-' + name.toLowerCase(), name, color }))
    // Watch connections, to check media really flows.
    const R = window.RTCPeerConnection; window.__pcs = []
    window.RTCPeerConnection = class extends R { constructor(...a) { super(...a); window.__pcs.push(this) } }
  }, [name, color])
  const p = await ctx.newPage()
  p.errs = []
  p.on('console', m => { if (['error', 'warning'].includes(m.type())) p.errs.push(m.text()) })
  p.on('pageerror', e => p.errs.push('PAGEERROR ' + e.message))
  return { b, ctx, p, name }
}
const rx = (p, kind) => p.evaluate(async kind => {
  let n = 0
  for (const pc of window.__pcs) if (pc.connectionState === 'connected') (await pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === kind) n += kind === 'video' ? r.framesDecoded || 0 : r.totalAudioEnergy || 0 })
  return n
}, kind)
const until = async (f, ms = 12000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f().catch(() => null); if (v) return v; await new Promise(r => setTimeout(r, 150)) } return v }
const btn = (p, n) => p.locator('.callbar').getByRole('button', { name: n, exact: true })

const A = await open('Maya', 4, 'light', 'browser', true), B = await open('Dev', 6, 'dark'), C = await open('Priya', 1)
try {
  const room = URL + '#room-rtestroom' + Math.random().toString(36).slice(2, 8)
  await A.p.goto(room); await A.p.getByRole('button', { name: 'Start a call' }).waitFor()
  await A.p.screenshot({ path: `.shots/a1-before.png` })
  await A.p.getByRole('button', { name: 'Start a call' }).click()
  await btn(A.p, 'Unmute').waitFor()
  ok('starts a call with no LiveKit', true)
  await B.p.goto(room)
  const join = B.p.getByRole('button', { name: 'Join call' }); await join.waitFor()
  ok('others see the call before joining', true)
  await B.p.screenshot({ path: `.shots/b1-join.png` })
  const t0 = Date.now(); await join.click()
  ok('connects', await until(() => B.p.evaluate(() => window.__pcs.some(x => x.connectionState === 'connected'))), `${Date.now() - t0} ms`)

  // Sound
  await btn(A.p, 'Unmute').click(); await btn(A.p, 'Mute').waitFor()
  ok('voice arrives', await until(async () => (await rx(B.p, 'audio')) > 0.0001))
  ok('speaking ring shows for the listener', await until(() => B.p.evaluate(() => !!document.querySelector('.cb-faces .talking'))))
  ok('no renegotiation to unmute: one connection each', (await A.p.evaluate(() => window.__pcs.length)) === 1)
  await btn(A.p, 'Mute').click(); await new Promise(r => setTimeout(r, 900))
  const e1 = await rx(B.p, 'audio'); await new Promise(r => setTimeout(r, 1500)); const e2 = await rx(B.p, 'audio')
  ok('muting really silences', e2 - e1 < 1e-4, `energy +${(e2 - e1).toExponential(1)}`)
  // Hold M to talk
  await A.p.locator('.room-top').click({ position: { x: 500, y: 5 } }); await A.p.keyboard.down('m'); await new Promise(r => setTimeout(r, 600))
  const held = await btn(A.p, 'Mute').count(); await A.p.keyboard.up('m'); await new Promise(r => setTimeout(r, 200))
  ok('hold M to talk, release to mute', held === 1 && (await btn(A.p, 'Unmute').count()) === 1)
  ok('“you’re muted” hint appears when talking muted', await until(() => A.p.evaluate(() => document.querySelector('.cb-note')?.textContent.includes('muted')), 9000))

  // Cameras
  await btn(A.p, 'Turn camera on').click()
  ok('camera arrives', await until(async () => (await rx(B.p, 'video')) > 5))
  await btn(B.p, 'Turn camera on').click(); await until(async () => (await rx(A.p, 'video')) > 5)
  await new Promise(r => setTimeout(r, 900)); await A.p.screenshot({ path: `.shots/a2-cams.png` })

  // Screen: a real tab capture
  const doc = await A.ctx.newPage()
  await doc.setContent('<title>Quarterly plan</title><body style="font:28px system-ui;background:#fff;margin:60px"><h1>Quarterly plan</h1><p>Launch the pilot in March</p><p>Hire two designers</p><p>Review pricing with finance</p><i id=x style="display:block;width:60px;height:8px;background:#2f4f86"></i><script>let n=0;setInterval(()=>x.style.marginLeft=(n=(n+6)%500)+"px",50)</script>')
  await A.p.bringToFront(); await A.p.evaluate(() => { const g = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices); window.__asked = []; navigator.mediaDevices.getDisplayMedia = o => { window.__asked.push(o); return g(o) } })
  await btn(A.p, 'Share your screen').click(); await A.p.getByRole('dialog', { name: 'Choose what to share' }).waitFor(); await A.p.waitForTimeout(400); await A.p.screenshot({ path: `.shots/a3-box.png` })
  ok('opening the box shares nothing yet', (await A.p.evaluate(() => window.__asked.length)) === 0)
  await A.p.locator('.sb-card', { hasText: 'Tab' }).click()
  const shared = await until(() => btn(A.p, 'Stop sharing').count(), 6000)
  ok('screen share starts', shared, shared ? '' : A.p.errs.slice(-2).join(' | '))
  await B.p.locator('.st-big .st-point').waitFor({ timeout: 8000 }).catch(() => {})
  const before = await rx(B.p, 'video'); await new Promise(r => setTimeout(r, 2000))
  ok('screen arrives as the main picture', (await B.p.locator('.st-big .st-point').count()) === 1 && (await rx(B.p, 'video')) > before)

  const asked = await A.p.evaluate(() => window.__asked[0]); ok('asks for exactly a tab, with its sound', asked.video.displaySurface === 'browser' && asked.audio === true && asked.monitorTypeSurfaces === 'exclude')
  // Change it without stopping
  await A.p.locator('.st-big').hover(); await A.p.getByRole('button', { name: 'Change' }).click(); await A.p.locator('.sb-card', { hasText: 'App window' }).click()
  ok('changing swaps the share in place', await until(() => A.p.evaluate(() => window.__asked.length === 2 && !!document.querySelector('.st-big video')), 4000) && (await btn(A.p, 'Stop sharing').count()) === 1)
  const v1 = await rx(B.p, 'video'); await new Promise(r => setTimeout(r, 1500)); ok('viewers keep seeing it after the change', (await rx(B.p, 'video')) > v1)

  // Point and draw on it
  const box = await B.p.locator('.st-point').boundingBox()
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * y]
  await B.p.mouse.move(...at(.2, .3)); await B.p.mouse.down()
  for (let i = 0; i <= 20; i++) { await B.p.mouse.move(...at(.2 + i * .012, .3 + Math.sin(i / 3) * .03)); await new Promise(r => setTimeout(r, 25)) }
  ok('pointer shows on the sharer’s side', await until(() => A.p.locator('.st-cur').count(), 3000))
  ok('drawing shows on the sharer’s side', await until(() => A.p.locator('.st-point polyline').count(), 3000))
  const pos = await A.p.evaluate(() => { const c = document.querySelector('.st-cur'); return [c.style.left, c.style.top] })
  ok('pointer lands in the same spot', Math.abs(parseFloat(pos[0]) - 44) < 2, pos.join(' '))
  await A.p.screenshot({ path: `.shots/a3-share.png` }); await B.p.screenshot({ path: `.shots/b3-share.png` })
  await B.p.mouse.up(); ok('the line fades by itself', await until(async () => (await A.p.locator('.st-point polyline').count()) === 0, 5000))

  // A third person, then leave the page and keep the call
  await C.p.goto(room); await C.p.getByRole('button', { name: 'Join call' }).click()
  ok('third person connects to both', await until(() => C.p.evaluate(() => window.__pcs.filter(x => x.connectionState === 'connected').length === 2)))
  ok('late joiner sees the screen', await until(async () => (await C.p.locator('.st-big video').count()) && (await rx(C.p, 'video')) > 5))
  await B.p.evaluate(() => { location.hash = 'desk' }); await B.p.locator('.callmini video').waitFor({ timeout: 5000 }).catch(() => {})
  const f1 = await rx(B.p, 'video'); await new Promise(r => setTimeout(r, 1500))
  ok('call follows you to another page', (await B.p.locator('.callbar').count()) === 1 && (await rx(B.p, 'video')) > f1)
  ok('mini player shows the screen', (await B.p.locator('.callmini.wide').count()) === 1)

  // Chat while away from the room
  await C.p.getByLabel('Message', { exact: true }).fill('Looks good, see https://example.com/plan.')
  await C.p.waitForTimeout(400)
  ok('typing shows', await until(() => A.p.evaluate(() => document.querySelector('.typing')?.textContent.includes('Priya is typing')), 2500))
  await C.p.keyboard.press('Enter')
  ok('unread badge on the bar', await until(() => B.p.locator('.cb-who .cb-badge').count(), 4000))
  await B.p.waitForTimeout(500); await B.p.screenshot({ path: `.shots/b4-desk.png` })
  ok('links are links', (await A.p.locator('.msg a').getAttribute('href')) === 'https://example.com/plan')
  await A.p.locator('.msg').last().hover(); await A.p.locator('.msg-add').last().getByRole('button').first().click()
  ok('message reaction syncs', await until(() => C.p.locator('.msg-rs button').count(), 3000))

  // Carets
  await C.p.getByLabel('Shared notes').click(); await C.p.keyboard.type('Agenda\n- Pilot\n- Hiring')
  await A.p.getByLabel('Shared notes').click(); await A.p.waitForTimeout(500)
  const caret = await A.p.evaluate(() => { const s = document.querySelector('.carets span'); return s && [s.textContent, s.style.transform, s.style.display] })
  ok('teammate’s caret shows in the notes', caret && caret[0] === 'Priya' && caret[2] !== 'none', JSON.stringify(caret))
  await A.p.locator('.notes-wrap').scrollIntoViewIfNeeded(); await A.p.screenshot({ path: `.shots/a5-notes.png` })

  // Hands, popovers
  await C.p.locator('.callbar').getByRole('button', { name: /React or raise/ }).click(); await C.p.screenshot({ path: `.shots/c6-react.png` })
  await C.p.getByRole('button', { name: /Raise hand/ }).click()
  ok('raised hand shows', await until(() => A.p.locator('.cb-up').count(), 3000))
  await A.p.locator('.cb-who').click(); await A.p.waitForTimeout(300); await A.p.screenshot({ path: `.shots/a6-people.png` })
  await A.p.keyboard.press('Escape'); await A.p.locator('.callbar').getByRole('button', { name: /Microphone, camera/ }).click(); await A.p.waitForTimeout(300); await A.p.screenshot({ path: `.shots/a7-devices.png` }); await A.p.keyboard.press('Escape')

  // Two screens at once; a whole-screen share asks before previewing itself
  await btn(C.p, 'Share your screen').click(); await C.p.locator('.sb-card', { hasText: 'Whole screen' }).click()
  ok('whole-screen share hides its own preview', await until(() => C.p.locator('.st-strip .st-hidden, .st-big .st-hidden').count(), 5000))
  ok('two people can share at once', await until(async () => (await A.p.locator('.st-big video').count()) + (await A.p.locator('.st-strip .st-tile').count()) >= 4, 5000))
  await C.p.locator('.st-tile', { hasText: 'You' }).filter({ has: C.p.locator('.st-hidden') }).click(); await C.p.getByRole('button', { name: 'Show preview' }).click()
  ok('preview can be shown', await until(() => C.p.locator('.st-big video').count(), 3000)); await C.p.screenshot({ path: `.shots/c8-two.png` })
  await btn(C.p, 'Stop sharing').click()

  // Network blip for B: the socket drops, the call must not
  await B.p.evaluate(() => { const n = window.__pcs.length; window.__n = n })
  await B.ctx.setOffline(true); await B.p.waitForTimeout(2500); await B.ctx.setOffline(false); await B.p.waitForTimeout(9000)
  ok('a connection blip doesn’t drop the call', await B.p.evaluate(() => window.__pcs.filter(x => x.connectionState === 'connected').length === 2), await B.p.evaluate(() => `${window.__n} → ${window.__pcs.length} connections`))

  // Stop, leave, close
  await btn(A.p, 'Stop sharing').first().click()
  ok('stopping clears it for everyone', await until(async () => (await C.p.locator('.st-big').count()) === 0, 4000))
  await C.b.close(); ok('closing the browser removes them', await until(() => A.p.evaluate(() => document.querySelectorAll('.cb-faces .av-wrap').length === 2), 9000))
  await btn(B.p, 'Leave the call').click()
  ok('leaving stops camera and mic', await B.p.evaluate(() => window.__pcs.every(x => x.connectionState === 'closed')))
  ok('the other sees them go', await until(() => A.p.evaluate(() => document.querySelector('.cb-label')?.textContent === 'Just you'), 5000))
  // Rejoin
  await B.p.goto(room); await B.p.getByRole('button', { name: 'Join call' }).click()
  ok('rejoining works', await until(() => B.p.evaluate(() => window.__pcs.some(x => x.connectionState === 'connected'))))
} catch (e) { bad++; console.log('CRASH', e.message.slice(0, 600)); await A.p.screenshot({ path: `.shots/crash-a.png` }).catch(() => {}); await B.p.screenshot({ path: `.shots/crash-b.png` }).catch(() => {}) }
for (const x of [A, B, C]) { const e = x.p.errs.filter(m => !/ERR_INTERNET_DISCONNECTED|WebSocket connection/.test(m)); if (e.length) console.log('console', x.name, e.slice(0, 6)) }
await Promise.all([A, B, C].map(x => x.b.close().catch(() => {})))
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
