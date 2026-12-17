import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  plugins: [react()],
  build: { target: 'es2022', sourcemap: false },
  server: { proxy: { '/api': 'http://localhost:8787', '/yjs': { target: 'ws://localhost:8787', ws: true } } },
  test: { environment: 'node' },
})
