/*
 * Makes the PNG icons from brand/app-icon*.svg: the web ones in public/, and src-tauri/app-icon.png.
 * The desktop set then comes from that: npx tauri icon src-tauri/app-icon.png
 * Needs the playwright package; CHROME=chrome uses the installed browser.
 */
const fs = require('fs'), path = require('path')
let chromium; try { ({ chromium } = require('playwright')) } catch { ({ chromium } = require('playwright-core')) }
const root = path.join(__dirname, '../..'), art = n => fs.readFileSync(path.join(root, 'brand', n), 'utf8')
const out = [['app-icon.svg', 192, 'public/icon-192.png'], ['app-icon.svg', 512, 'public/icon-512.png'], ['app-icon-full.svg', 512, 'public/icon-full-512.png'], ['app-icon-full.svg', 180, 'public/apple-touch-icon.png'], ['app-icon.svg', 1024, 'src-tauri/app-icon.png']]
;(async () => {
  const b = await chromium.launch(process.env.CHROME ? { channel: process.env.CHROME } : {})
  for (const [src, n, to] of out) {
    const p = await b.newPage({ viewport: { width: n, height: n } })
    await p.setContent(`<style>body{margin:0}svg{display:block;width:${n}px;height:${n}px}</style>${art(src)}`)
    await p.screenshot({ path: path.join(root, to), omitBackground: true }); await p.close(); console.log(to)
  }
  await b.close()
})()
