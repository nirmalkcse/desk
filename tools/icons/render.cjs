// Renders every icon with three.js in headless Chromium and writes sprite sheets to public/icons.
// Usage: node tools/icons/render.cjs [kind…]   (needs the playwright package and a Chromium, or CHROME=chrome to use yours)
const { chromium } = (() => { try { return require('playwright') } catch { return require('playwright-core') } })()
const { execSync } = require('child_process')
const fs = require('fs'), path = require('path')
const root = path.resolve(__dirname, '../..'), out = path.join(root, 'public/icons'), tmp = path.join(__dirname, '.build')
fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(tmp, { recursive: true })
execSync(`npx esbuild "${path.join(__dirname, 'scene.ts')}" --bundle --format=iife --outfile="${path.join(tmp, 'scene.js')}"`, { cwd: root, stdio: 'inherit' })
fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><body style="margin:0;background:transparent"><script src="scene.js"></script>')
// Palette in light mode (labels 0-7); page objects use one fixed colour each.
const PAL = ['#8a3b3b', '#a0603c', '#9c7f3a', '#6b7a4c', '#3f6b5a', '#3f5f80', '#4f5486', '#74506c']
const SPACE = ['general', 'course', 'project', 'career', 'research', 'team', 'personal', 'finance', 'event', 'ideas']
const PAGE = { desk: '#3f5f80', logbook: '#a0603c', inbox: '#8a3b3b', drawer: '#7d5c44', rooms: '#4f5486', lampoff: '#2f5d50', lampon: '#2f5d50' }
const only = process.argv.slice(2), wanted = k => !only.length || only.includes(k)
;(async () => {
  const b = await chromium.launch({ channel: process.env.CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const p = await b.newPage({ viewport: { width: 400, height: 400 } })
  p.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
  await p.goto('file://' + path.join(tmp, 'index.html'))
  await p.waitForFunction(() => typeof window.render === 'function')
  const sheet = async (kind, colors) => {
    // one row: colour 0 rest, colour 0 hover, colour 1 rest, ...
    const frames = []
    for (const c of colors) for (const h of [false, true]) frames.push(await p.evaluate(([k, c, h]) => window.render(k, c, h), [kind, c, h]))
    const webp = await p.evaluate(async frames => {
      const S = 176, cv = document.createElement('canvas'); cv.width = S * frames.length; cv.height = S
      const ctx = cv.getContext('2d')
      for (let i = 0; i < frames.length; i++) { const im = new Image(); im.src = frames[i]; await im.decode(); ctx.drawImage(im, i * S, 0) }
      return cv.toDataURL('image/webp', 0.9)
    }, frames)
    fs.writeFileSync(path.join(out, `${kind}.webp`), Buffer.from(webp.split(',')[1], 'base64'))
    console.log(kind, frames.length, 'frames')
  }
  for (const k of SPACE.filter(wanted)) await sheet(k, PAL)
  for (const [k, c] of Object.entries(PAGE).filter(([k]) => wanted(k))) await sheet(k, [c])
  await b.close()
})().catch(e => { console.error(e); process.exit(1) })
