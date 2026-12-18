// Builds the desktop app's own files into desktop/out (the web app itself is `npm run build`, into dist/):
//  - server.mjs:  the whole Desk server in one file, run by Electron's Node when Desk lives on this computer
//  - main.cjs:    the app (main.cjs, with the updater bundled in, so the installed app carries no node_modules)
//  - preload.cjs: the page's bridge
//  - config.json: a default server (DESK_DEFAULT_SERVER) and the GitHub repository updates come from
import { build } from 'esbuild'
import fs from 'node:fs'
fs.mkdirSync('desktop/out', { recursive: true })
const common = { bundle: true, platform: 'node', target: 'node24', logLevel: 'warning', legalComments: 'none' }
await build({ ...common, entryPoints: ['server/index.ts'], outfile: 'desktop/out/server.mjs', format: 'esm',
  external: ['pg-native', 'cloudflare:sockets'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } })
await build({ ...common, entryPoints: ['desktop/main.cjs'], outfile: 'desktop/out/main.cjs', format: 'cjs', external: ['electron'], minify: true })
await build({ ...common, entryPoints: ['desktop/preload.cjs'], outfile: 'desktop/out/preload.cjs', format: 'cjs', external: ['electron'] })
// What the build tells the app: a default server to open (no setup page), and where its updates come from.
fs.writeFileSync('desktop/config.json', JSON.stringify({ server: process.env.DESK_DEFAULT_SERVER || '', repo: process.env.DESK_UPDATE_REPO || 'nirmalkcse/desk' }, null, 2) + '\n')
console.log('desktop built:', fs.readdirSync('desktop/out').map(f => `${f} ${(fs.statSync('desktop/out/' + f).size / 1024).toFixed(0)} kB`).join(', '))
