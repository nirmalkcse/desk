import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import pkg from './package.json' with { type: 'json' }

/** Writes sw.js, with the list of files this build needs to open offline. The big call library is left to load when it's used. */
const offline = (): Plugin => ({
  name: 'desk-offline', apply: 'build',
  generateBundle(_o, bundle) {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? walk(path.join(d, f.name)) : [path.relative('public', path.join(d, f.name)).replace(/\\/g, '/')]))
    const files = ['./', ...Object.keys(bundle).filter(f => !/livekit|\.woff$|cyrillic|vietnamese/.test(f) && f !== 'index.html'), ...walk('public').filter(f => !/^icon-.*png$|^sound\//.test(f))] // sounds are cached when first played, not on install
    const version = crypto.createHash('sha256').update(files.join() + fs.readFileSync('index.html', 'utf8')).digest('hex').slice(0, 10)
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: fs.readFileSync('tools/offline/sw.js', 'utf8').replace('__FILES__', JSON.stringify(files)).replaceAll('__VERSION__', version) })
  },
})

export default defineConfig({
  base: './',
  plugins: [react(), offline()],
  define: { __DESK_VERSION__: JSON.stringify(pkg.version) },
  // Plain CSS only: an inline config stops Vite picking up a postcss.config.* from a parent folder.
  css: { postcss: {} },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700 },
  server: { proxy: { '/api': 'http://localhost:8787', '/yjs': { target: 'ws://localhost:8787', ws: true }, '/live': { target: 'ws://localhost:8787', ws: true } } },
  // Tests keep their things in a temporary folder, never in data/.
  test: { environment: 'node', env: { DESK_DATA: path.join(os.tmpdir(), 'desk-unit-tests') }, include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
})
