/*
 * Desk for Windows and macOS: Electron's main process.
 *
 * On first run a small setup page asks where Desk should live: "on this computer" (a private Desk server runs
 * inside the app, on 127.0.0.1 only, data in the app's own folder) or "my team's server" (an address). Either
 * way the window then simply opens that server, so the desktop app is always the same version as its server.
 *
 * Also here: one running copy, the window remembered where you left it, the tray (open, quick add, timer, quit),
 * a global shortcut for quick add, native notifications, a menu with the usual shortcuts, links opening in your
 * browser, camera/microphone/screen only for Desk itself, logs, and (Windows) updates from GitHub releases.
 */
const { app, BrowserWindow, Menu, Tray, nativeImage, shell, ipcMain, Notification, globalShortcut, utilityProcess, dialog, session, desktopCapturer, screen } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const net = require('node:net')

const NAME = 'Desk'
app.setName(NAME)
if (process.platform === 'win32') app.setAppUserModelId('app.desk.desktop')
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0) }

const HERE = __dirname // desktop/out when bundled
const RES = app.isPackaged ? path.join(process.resourcesPath, 'desk') : path.resolve(HERE, '..', '..')
const SERVER = app.isPackaged ? path.join(RES, 'server.mjs') : path.join(HERE, 'server.mjs')
const ASSETS = path.join(HERE, '..', 'assets')
const SETUP = path.join(HERE, '..', 'setup.html')
const USER = app.getPath('userData')
const LOGS = path.join(USER, 'logs')
fs.mkdirSync(LOGS, { recursive: true })
const log = (...a) => { try { fs.appendFileSync(path.join(LOGS, 'main.log'), `${new Date().toISOString()} ${a.join(' ')}\n`) } catch { /* fine */ } }

// ---- settings ----
const SETTINGS = path.join(USER, 'settings.json')
let settings = {}
try { settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) } catch { /* first run */ }
const save = () => { try { fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2)) } catch (e) { log('settings', e) } }

// ---- the built-in server ----
let child = null, quitting = false
const portFree = port => new Promise(ok => { const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(port, '127.0.0.1') })
/** A steady port, so the address (and with it your sign-in) is the same every time Desk opens. */
async function pickPort() {
  const want = settings.port ?? 41870
  for (let p = want; p < want + 40; p++) if (await portFree(p)) return p
  throw new Error('No free port for the Desk server')
}
async function startLocal() {
  const port = await pickPort(); settings.port = port; save()
  const out = fs.createWriteStream(path.join(LOGS, 'server.log'), { flags: 'a' })
  child = utilityProcess.fork(SERVER, [], {
    cwd: RES, serviceName: 'Desk server', stdio: 'pipe',
    env: { ...process.env, PORT: String(port), DESK_HOST: '127.0.0.1', DESK_LOCAL: '1', DESK_DATA: path.join(USER, 'data'), NODE_ENV: 'production', DESK_NO_ENVFILE: '1' },
  })
  child.stdout?.pipe(out); child.stderr?.pipe(out)
  child.on('exit', code => { log('server exited', code); child = null; if (!quitting) onServerLost(code) })
  const url = `http://127.0.0.1:${port}/`
  for (let i = 0; i < 150; i++) { // up to 15 s
    try { const r = await fetch(url + 'healthz'); if (r.ok) return url } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error('The Desk server did not start. See the logs (Help > Open logs).')
}
let lostOnce = false
async function onServerLost(code) {
  if (!lostOnce) { lostOnce = true; try { const url = await startLocal(); win?.loadURL(url); return } catch (e) { log(e) } }
  dialog.showErrorBox(NAME, `Desk's server stopped (code ${code}). Your work is safe on this computer. Restart Desk, and if it happens again, send the logs from Help > Open logs.`)
}
function stopLocal() { try { child?.kill() } catch { /* gone */ } child = null }

// ---- where Desk lives ----
const origin = () => { try { return new URL(current).origin } catch { return '' } }
let current = ''
async function check(url) {
  let u
  try { u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`) } catch { return { error: 'That isn’t a web address.' } }
  if (!/^https?:$/.test(u.protocol)) return { error: 'Use an https:// address.' }
  try {
    const r = await fetch(new URL('healthz', u.origin + u.pathname.replace(/\/?$/, '/')), { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return { error: `${u.host} answered, but it isn’t a Desk server.` }
  } catch { return { error: `Can’t reach ${u.host}. Check the address and your connection.` } }
  return { url: u.origin + u.pathname.replace(/\/?$/, '/') }
}
async function open() {
  try {
    if (settings.mode === 'local') current = await startLocal()
    else if (settings.mode === 'remote' && settings.url) current = settings.url
    else return win.loadFile(SETUP)
    await win.loadURL(current)
  } catch (e) { log('open', e); win.loadFile(SETUP, { query: { error: String(e.message ?? e) } }) }
}
ipcMain.handle('setup:state', () => ({ mode: settings.mode ?? null, url: settings.url ?? '', version: app.getVersion() }))
ipcMain.handle('setup:choose', async (e, mode, url) => {
  if (!isSetupSender(e)) return { error: 'Not allowed' }
  if (mode === 'remote') { const c = await check(String(url ?? '')); if (c.error) return c; settings = { ...settings, mode, url: c.url } }
  else if (mode === 'local') settings = { ...settings, mode }
  else return { error: 'Choose one' }
  save(); stopLocal(); await open(); return { ok: true }
})
const isSetupSender = e => { try { return new URL(e.senderFrame.url).protocol === 'file:' } catch { return false } }

// ---- the window ----
let win = null
function bounds() {
  const b = settings.bounds, d = { width: 1280, height: 820 }
  if (!b) return d
  const on = screen.getAllDisplays().some(s => { const a = s.workArea; return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80 })
  return on ? b : d
}
function createWindow() {
  win = new BrowserWindow({
    ...bounds(), minWidth: 900, minHeight: 600, show: false, title: NAME, backgroundColor: '#131211', autoHideMenuBar: process.platform !== 'darwin',
    icon: process.platform === 'linux' ? path.join(ASSETS, 'icon.png') : undefined,
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  })
  if (settings.maximized) win.maximize()
  win.once('ready-to-show', () => win.show())
  const remember = () => { if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) settings.bounds = win.getBounds(); settings.maximized = win.isMaximized(); save() }
  win.on('resize', remember); win.on('move', remember)
  // Closing keeps Desk in the tray (and in the Dock on a Mac), so the timer and notifications carry on.
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide() } })
  // Only Desk itself opens in the window; every other link opens in your browser.
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:') && new URL(url).origin !== origin()) { e.preventDefault(); external(url) } })
  win.webContents.setWindowOpenHandler(({ url }) => { if (origin() && url.startsWith(origin())) return { action: 'allow' }; external(url); return { action: 'deny' } })
  win.webContents.on('did-fail-load', (_e, code, desc, url, main) => { if (main && !url.startsWith('file:') && code !== -3) win.loadFile(SETUP, { query: { error: `Can’t reach ${safeHost(url)} (${desc}).`, retry: '1' } }) })
  win.webContents.on('render-process-gone', (_e, d) => { log('renderer gone', d.reason); if (!quitting) open() })
  open()
}
const safeHost = u => { try { return new URL(u).host } catch { return 'the server' } }
const external = url => { if (/^https?:\/\//i.test(url) || url.startsWith('mailto:')) shell.openExternal(url) }
const show = () => { if (!win) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus() }

// ---- permissions: camera, microphone, notifications, screen, only for Desk's own pages ----
function permissions() {
  const ok = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen', 'display-capture', 'speaker-selection'])
  const mine = u => { try { return !!origin() && new URL(u).origin === origin() } catch { return false } }
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, d) => cb(ok.has(perm) && mine(d.requestingUrl ?? wc.getURL())))
  session.defaultSession.setPermissionCheckHandler((_wc, perm, o) => ok.has(perm) && mine(o))
  // Sharing your screen: the system's own picker where there is one, otherwise the main screen.
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then(s => cb(s[0] ? { video: s[0] } : {})).catch(() => cb({}))
  }, { useSystemPicker: true })
}

// ---- tray, shortcut, menu ----
let tray = null, trayLabel = ''
function makeTray() {
  const img = process.platform === 'darwin' ? nativeImage.createFromPath(path.join(ASSETS, 'trayTemplate.png')) : nativeImage.createFromPath(path.join(ASSETS, process.platform === 'win32' ? 'tray.ico' : 'tray.png'))
  if (process.platform === 'darwin') img.setTemplateImage(true)
  tray = new Tray(img); tray.setToolTip(NAME)
  tray.on('click', show)
  trayMenu()
}
function trayMenu() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Desk', click: show },
    { label: 'Quick add…', accelerator: SHORTCUT, click: () => { show(); win.webContents.send('quickadd') } },
    { label: trayLabel ? `Focus: ${trayLabel}` : 'Start or pause the timer', click: () => win?.webContents.send('timer-toggle') },
    { type: 'separator' },
    { label: 'Change where Desk lives…', click: () => { show(); win.loadFile(SETUP, { query: { change: '1' } }) } },
    { type: 'separator' },
    { label: 'Quit Desk', role: 'quit' },
  ]))
}
const SHORTCUT = process.platform === 'darwin' ? 'Alt+Space' : 'Alt+Shift+Space'
function menu() {
  const mac = process.platform === 'darwin'
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: NAME, submenu: [{ role: 'about' }, { type: 'separator' }, { label: 'Settings…', accelerator: 'Cmd+,', click: () => go('me') }, { label: 'Change where Desk lives…', click: () => win.loadFile(SETUP, { query: { change: '1' } }) }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: 'File', submenu: [{ label: 'Quick add…', accelerator: 'CmdOrCtrl+N', click: () => win.webContents.send('quickadd') }, ...(mac ? [] : [{ label: 'Settings', accelerator: 'Ctrl+,', click: () => go('me') }, { label: 'Change where Desk lives…', click: () => win.loadFile(SETUP, { query: { change: '1' } }) }, { type: 'separator' }]), mac ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Open logs', click: () => shell.openPath(LOGS) }, { label: `Desk ${app.getVersion()}`, enabled: false }] },
  ]))
}
const go = route => { show(); if (origin()) win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(route)}`).catch(() => {}) }

// ---- the page's bridge (preload.cjs) ----
ipcMain.on('tray-title', (e, t) => {
  if (e.senderFrame?.url && !e.senderFrame.url.startsWith(origin())) return
  trayLabel = String(t ?? '').slice(0, 40)
  if (process.platform === 'darwin') tray?.setTitle(trayLabel ? ` ${trayLabel}` : '')
  tray?.setToolTip(trayLabel ? `${NAME} · ${trayLabel}` : NAME); trayMenu()
})
ipcMain.on('notify', (e, n) => {
  if (e.senderFrame?.url && !e.senderFrame.url.startsWith(origin())) return
  if (!Notification.isSupported()) return
  const note = new Notification({ title: String(n?.title ?? NAME).slice(0, 120), body: String(n?.body ?? '').slice(0, 400), silent: true })
  note.on('click', show); note.show()
})

// ---- updates (Windows; a Mac build must be signed for this, so it's off there for now) ----
function updates() {
  if (!app.isPackaged || process.platform !== 'win32') return
  try {
    const { autoUpdater } = require('electron-updater')
    autoUpdater.logger = { info: m => log('update', m), warn: m => log('update', m), error: m => log('update', m), debug: () => {} }
    autoUpdater.on('update-downloaded', i => {
      dialog.showMessageBox({ type: 'info', title: NAME, message: `Desk ${i.version} is ready`, detail: 'It will be used the next time Desk starts, or now if you restart.', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1 })
        .then(r => { if (r.response === 0) { quitting = true; autoUpdater.quitAndInstall() } })
    })
    const look = () => autoUpdater.checkForUpdates().catch(e => log('update check', e.message))
    setTimeout(look, 15000); setInterval(look, 6 * 3600 * 1000)
  } catch (e) { log('updater', e) }
}

// ---- life ----
app.on('second-instance', show)
app.on('activate', show)
app.on('before-quit', () => { quitting = true })
app.on('will-quit', () => { globalShortcut.unregisterAll(); stopLocal() })
app.whenReady().then(() => {
  permissions(); menu(); createWindow(); makeTray(); updates()
  if (!globalShortcut.register(SHORTCUT, () => { show(); win.webContents.send('quickadd') })) log('shortcut taken', SHORTCUT)
})
process.on('uncaughtException', e => log('uncaught', e.stack ?? e))
