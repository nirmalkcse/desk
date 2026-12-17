// Renders the sticky-note paper with three.js in headless Chromium and writes it to public/notes.
// Usage: node tools/notes/render.cjs   (needs the playwright package and a Chromium, or CHROME=chrome to use yours)
const { chromium } = (() => { try { return require('playwright') } catch { return require('playwright-core') } })()
const { execSync } = require('child_process')
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url')
const root = path.resolve(__dirname, '../..'), out = path.join(root, 'public/notes'), tmp = path.join(__dirname, '.build')
fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(tmp, { recursive: true })
execSync(`npx esbuild "${path.join(__dirname, 'scene.ts')}" --bundle --format=iife --outfile="${path.join(tmp, 'scene.js')}"`, { cwd: root, stdio: 'inherit' })
fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><body><script src="scene.js"></script>')
;(async () => {
  const b = await chromium.launch({ channel: process.env.CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const p = await b.newPage()
  p.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
  await p.goto(pathToFileURL(path.join(tmp, 'index.html')).href)
  await p.waitForFunction(() => typeof window.renderNote === 'function')
  for (let i = 0; i < await p.evaluate(() => window.notes); i++) {
    const r = await p.evaluate(i => window.renderNote(i), i)
    for (const k of ['paper', 'shadow']) { const f = path.join(out, `${k === 'paper' ? 'note' : 'shadow'}${i}.webp`); fs.writeFileSync(f, Buffer.from(r[k].split(',')[1], 'base64')); console.log(path.basename(f), Math.round(fs.statSync(f).size / 1024) + ' KB') }
  }
  await b.close()
})().catch(e => { console.error(e); process.exit(1) })
