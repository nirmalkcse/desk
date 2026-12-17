import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type: 'json' }

export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __DESK_VERSION__: JSON.stringify(pkg.version) },
  // Plain CSS only: an inline config stops Vite picking up a postcss.config.* from a parent folder.
  css: { postcss: {} },
  build: { target: 'es2022', sourcemap: false },
  server: { proxy: { '/api': 'http://localhost:8787', '/yjs': { target: 'ws://localhost:8787', ws: true } } },
  test: { environment: 'node' },
})
