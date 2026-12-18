/*
 * Desk for Windows and macOS: Electron's main process.
 *
 * On first run a small setup page asks where Desk should live: "on this computer" (a private Desk server runs
 * inside the app, on 127.0.0.1 only, data in the app's own folder) or "my team's server" (an address). Either
 * way the window then simply opens that server, so the desktop app is always the same version as its server.
 *
 * Also here: one running copy, the window remembered where you left it, the tray (open, quick add, timer, quit),
 * a global shortcut for quick add, native notifications, a menu with the usual shortcuts, links opening in your
 * browser, camera/microphone/screen only for Desk itself, logs, and updates like a game launcher's (see below).
 */
const { app, BrowserWindow, Menu, Tray, nativeImage, shell, ipcMain, Notification, globalShortcut, utilityProcess, dialog, session, desktopCapturer, screen } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const net = require('node:net')

const NAME = 'Desk'
app.setName(NAME)
// The same identity as the installer's shortcuts, so Windows shows Desk's own name and icon on its notifications.
if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.squirrel.Desk.Desk' : 'app.desk.dev')

/* The Windows installer (Squirrel) runs Desk with one of these when it installs, updates or removes it: make or
   remove the shortcuts, then leave. */
const squirrel = (() => {
  if (process.platform !== 'win32') return false
  const cmd = process.argv[1] ?? ''
  if (!cmd.startsWith('--squirrel-') || cmd === '--squirrel-firstrun') return false
  const update = path.resolve(path.dirname(process.execPath), '..', 'Update.exe'), exe = path.basename(process.execPath)
  const run = args => { try { require('node:child_process').spawn(update, args, { detached: true, stdio: 'ignore' }).unref() } catch { /* fine */ } }
  if (cmd === '--squirrel-install' || cmd === '--squirrel-updated') run(['--createShortcut', exe, '--shortcut-locations', 'Desktop,StartMenu'])
  if (cmd === '--squirrel-uninstall') run(['--removeShortcut', exe, '--shortcut-locations', 'Desktop,StartMenu'])
  setTimeout(() => app.quit(), 1200)
  return true
})()
if (!squirrel && !app.requestSingleInstanceLock()) { app.quit(); process.exit(0) }

const HERE = __dirname // desktop/out when bundled
const RES = app.isPackaged ? path.join(process.resourcesPath, 'desk') : path.resolve(HERE, '..', '..')
const SERVER = app.isPackaged ? path.join(RES, 'server.mjs') : path.join(HERE, 'server.mjs')
const ASSETS = path.join(HERE, '..', 'assets')
const NOTIFY = app.isPackaged ? path.join(RES, 'notify') : path.join(HERE, '..', 'notify') // outside the archive, so Windows can read them
const SETUP = path.join(HERE, '..', 'setup.html')
const USER = app.getPath('userData')
const LOGS = path.join(USER, 'logs')
fs.mkdirSync(LOGS, { recursive: true })
const log = (...a) => { try { fs.appendFileSync(path.join(LOGS, 'main.log'), `${new Date().toISOString()} ${a.join(' ')}\n`) } catch { /* fine */ } }

// ---- what the build says: a default server, and where updates come from (desktop/build.mjs writes it) ----
let CONFIG = {}
try { CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'config.json'), 'utf8')) } catch { /* none */ }
const REPO = process.env.DESK_UPDATE_REPO || CONFIG.repo || 'nirmalkcse/desk'

// ---- settings ----
const SETTINGS = path.join(USER, 'settings.json')
let settings = {}
try { settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) } catch { /* first run */ }
const save = () => { try { fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2)) } catch (e) { log('settings', e) } }
// A build with a default server opens it straight away; "Change where Desk lives" still offers the other choices.
if (!settings.mode && CONFIG.server) { settings.mode = 'remote'; settings.url = CONFIG.server.replace(/\/?$/, '/'); save() }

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
// The build's shared server comes pre-filled under "My team's server", so switching to it is one click.
ipcMain.handle('setup:state', () => ({ mode: settings.mode ?? null, url: settings.url || CONFIG.server || '', team: CONFIG.server ? safeHost(CONFIG.server) : '', version: app.getVersion() }))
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

// ---- the tray: Desk's own panel instead of a plain menu (desktop/tray.html). The focus timer, quick add, what's
// up next, and the few things you'd want from the tray; it opens over the icon and hides when you click away. ----
let tray = null, trayLabel = '', trayNext = { next: [], left: 0 }, panel = null
function makeTray() {
  const img = process.platform === 'darwin' ? nativeImage.createFromPath(path.join(ASSETS, 'trayTemplate.png')) : nativeImage.createFromPath(path.join(ASSETS, process.platform === 'win32' ? 'tray.ico' : 'tray.png'))
  if (process.platform === 'darwin') img.setTemplateImage(true)
  tray = new Tray(img); tray.setToolTip(NAME)
  tray.on('click', togglePanel); tray.on('right-click', togglePanel); tray.on('double-click', () => { panel?.hide(); show() })
}
const trayHost = () => settings.mode === 'local' ? 'On this computer' : settings.url ? safeHost(settings.url) : 'Not set up yet'
const panelState = () => ({ timer: trayLabel, ...trayNext, where: trayHost(), ready: !!origin(), update: updateReady, version: app.getVersion(), mac: process.platform === 'darwin' })
const pushPanel = () => { if (panel && !panel.isDestroyed()) panel.webContents.send('tray:state', panelState()) }
let panelH = 420, hiddenAt = 0
function placePanel() {
  const W = 340, t = tray.getBounds(), area = screen.getDisplayNearestPoint({ x: t.x, y: t.y }).workArea
  const x = Math.round(Math.min(Math.max(t.x + t.width / 2 - W / 2, area.x + 8), area.x + area.width - W - 8))
  const below = t.y < area.y + area.height / 2 // menu bar at the top (a Mac), taskbar at the bottom (usually Windows)
  const y = Math.round(below ? Math.max(t.y + t.height + 6, area.y + 6) : area.y + area.height - panelH - 10)
  panel.setBounds({ x, y, width: W, height: panelH })
}
function togglePanel() {
  if (panel && !panel.isDestroyed() && panel.isVisible()) { panel.hide(); return }
  if (Date.now() - hiddenAt < 250) return // the click that closed it by blurring shouldn't reopen it
  if (!panel || panel.isDestroyed()) {
    panel = new BrowserWindow({ width: 340, height: panelH, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, show: false, hasShadow: false, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true } })
    panel.loadFile(path.join(HERE, '..', 'tray.html'))
    panel.on('blur', () => { panel.hide(); hiddenAt = Date.now() })
    panel.webContents.once('did-finish-load', () => { pushPanel(); placePanel(); panel.show(); panel.focus() })
    return
  }
  pushPanel(); placePanel(); panel.show(); panel.focus()
}
ipcMain.on('tray:act', (e, act, payload) => {
  if (!panel || e.sender !== panel.webContents) return
  const page = () => win?.webContents
  if (act === 'size') { const h = Math.min(Math.max(Number(payload) || 0, 240), 640); if (h !== panelH) { panelH = h; placePanel() } return }
  if (act === 'quickadd') { const t = String(payload ?? '').trim(); if (t && origin()) page()?.send('quickadd-text', t); return }
  if (act === 'timer') { page()?.send('timer-toggle'); return }
  panel.hide()
  if (act === 'open') show()
  else if (act === 'card') { show(); page()?.send('open-card', String(payload)) }
  else if (act === 'settings') go('me')
  else if (act === 'updates') checkNow()
  else if (act === 'where') { show(); win.loadFile(SETUP, { query: { change: '1' } }) }
  else if (act === 'quit') { quitting = true; app.quit() }
})
const SHORTCUT = process.platform === 'darwin' ? 'Alt+Space' : 'Alt+Shift+Space'
function menu() {
  const mac = process.platform === 'darwin'
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: NAME, submenu: [{ role: 'about' }, { type: 'separator' }, { label: 'Settings…', accelerator: 'Cmd+,', click: () => go('me') }, { label: 'Change where Desk lives…', click: () => win.loadFile(SETUP, { query: { change: '1' } }) }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: 'File', submenu: [{ label: 'Quick add…', accelerator: 'CmdOrCtrl+N', click: () => win.webContents.send('quickadd') }, ...(mac ? [] : [{ label: 'Settings', accelerator: 'Ctrl+,', click: () => go('me') }, { label: 'Change where Desk lives…', click: () => win.loadFile(SETUP, { query: { change: '1' } }) }, { type: 'separator' }]), mac ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Check for updates…', click: checkNow }, { label: 'Open logs', click: () => shell.openPath(LOGS) }, { type: 'separator' }, { label: `Desk ${app.getVersion()}`, enabled: false }] },
  ]))
}
const go = route => { show(); if (origin()) win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(route)}`).catch(() => {}) }

// ---- the page's bridge (preload.cjs) ----
ipcMain.on('tray-title', (e, t) => {
  if (e.senderFrame?.url && !e.senderFrame.url.startsWith(origin())) return
  trayLabel = String(t ?? '').slice(0, 40)
  if (process.platform === 'darwin') tray?.setTitle(trayLabel ? ` ${trayLabel}` : '')
  tray?.setToolTip(trayLabel ? `${NAME} · ${trayLabel}` : NAME); pushPanel()
})
ipcMain.on('tray-state', (e, st) => {
  if (e.senderFrame?.url && !e.senderFrame.url.startsWith(origin())) return
  const next = Array.isArray(st?.next) ? st.next.slice(0, 4).map(t => ({ id: String(t.id), title: String(t.title ?? '').slice(0, 120), time: t.time ? String(t.time).slice(0, 5) : null, late: !!t.late })) : []
  trayNext = { next, left: Number(st?.left) || 0 }; pushPanel()
})
ipcMain.on('notify', (e, n) => {
  if (e.senderFrame?.url && !e.senderFrame.url.startsWith(origin())) return
  if (!Notification.isSupported()) return
  const title = String(n?.title ?? NAME).slice(0, 120), body = String(n?.body ?? '').slice(0, 400)
  // Windows: a silk banner, Desk's mark as the tile, a quiet credit line; silent, since Desk plays its own chime.
  // macOS draws every app's notifications the same way: there it's Desk's icon, the words, and Desk's chime.
  let note
  if (process.platform === 'win32') {
    const esc = t => t.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]), img = f => require('node:url').pathToFileURL(path.join(NOTIFY, f)).href
    note = new Notification({ toastXml: `<toast launch="open" activationType="foreground"><visual><binding template="ToastGeneric"><image placement="hero" src="${img('hero.png')}"/><image placement="appLogoOverride" src="${img('logo.png')}"/><text>${esc(title)}</text><text>${esc(body)}</text><text placement="attribution">Desk</text></binding></visual><audio silent="true"/></toast>` })
  } else note = new Notification({ title, body, silent: true })
  note.on('click', show); note.show()
})

// ---- updates: like a game launcher. Desk checks for a new version, fetches it in the background, then shows a
// small card: what's new, and "Restart to update". On Windows the new version is staged by Squirrel and opens next
// time even if you choose Later. A Mac can only update itself once Desk is signed, so there the card offers a
// download instead. The first time a new version opens, the card shows its notes once. ----
let card = null, cardState = null, updateReady = false
const semver = v => String(v ?? '').replace(/^v/, '').split(/[.-]/).map(n => parseInt(n, 10) || 0)
const newer = (a, b) => { const x = semver(a), y = semver(b); for (let k = 0; k < 3; k++) if ((x[k] ?? 0) !== (y[k] ?? 0)) return (x[k] ?? 0) > (y[k] ?? 0); return false }
async function release(tag) { // the release's title, notes and Mac download, from GitHub
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/${tag ? `tags/${tag}` : 'latest'}`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) })
    if (r.status === 404) return { none: true } // nothing published yet (or the repository is private)
    if (!r.ok) return null
    const j = await r.json(), dmg = (j.assets ?? []).find(a => /\.dmg$/i.test(a.name))
    const notes = String(j.body ?? '').split(/\r?\n/).map(l => l.replace(/^[-*•]\s*/, '').trim()).filter(l => l && !/^#/.test(l)).slice(0, 5)
    return { version: String(j.tag_name ?? '').replace(/^v/, ''), notes, page: j.html_url, dmg: dmg?.browser_download_url }
  } catch { return null }
}
function showCard(state) {
  cardState = { version: app.getVersion(), ...state }
  // Tall when there's news to read, compact otherwise; always centred on Desk's window.
  const W = 400, H = ['ready', 'download', 'whatsnew'].includes(cardState.state) && (cardState.notes ?? []).length ? 500 : 350, b = win && win.isVisible() ? win.getBounds() : screen.getPrimaryDisplay().workArea
  if (card && !card.isDestroyed()) { card.setBounds({ width: W, height: H, x: Math.round(b.x + (b.width - W) / 2), y: Math.round(b.y + (b.height - H) / 2) }); card.webContents.send('update:state', cardState); card.show(); return }
  card = new BrowserWindow({ width: W, height: H, x: Math.round(b.x + (b.width - W) / 2), y: Math.round(b.y + (b.height - H) / 2), parent: win?.isVisible() ? win : undefined,
    frame: false, transparent: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false, hasShadow: false,
    backgroundColor: '#00000000', webPreferences: { preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true } })
  card.loadFile(path.join(HERE, '..', 'update.html'))
  card.webContents.once('did-finish-load', () => { card.webContents.send('update:state', cardState); card.show() })
  card.on('closed', () => { card = null })
}
ipcMain.on('update:act', (e, act) => {
  if (!card || e.sender !== card.webContents) return
  if (act === 'restart' && updateReady) { quitting = true; stopLocal(); require('electron').autoUpdater.quitAndInstall() }
  else if (act === 'download' && cardState?.link) external(cardState.link)
  if (act !== 'restart') card?.close()
})
let manual = false
function updates() {
  if (!app.isPackaged && !process.env.DESK_UPDATE_FEED) return
  // After an update: what's new, once.
  if (settings.lastVersion && settings.lastVersion !== app.getVersion()) release(`v${app.getVersion()}`).then(r => showCard({ state: 'whatsnew', notes: r?.notes ?? [] }))
  settings.lastVersion = app.getVersion(); save()
  const squirrelled = process.platform === 'win32' && fs.existsSync(path.resolve(path.dirname(process.execPath), '..', 'Update.exe'))
  if (squirrelled) {
    const { autoUpdater } = require('electron')
    autoUpdater.setFeedURL({ url: process.env.DESK_UPDATE_FEED || `https://github.com/${REPO}/releases/latest/download` })
    autoUpdater.on('update-available', () => { if (manual) showCard({ state: 'downloading', next: latest?.version }) })
    autoUpdater.on('update-not-available', () => { if (manual) showCard({ state: 'latest' }); manual = false })
    autoUpdater.on('update-downloaded', (_e, notes, name) => { updateReady = true; pushPanel(); manual = false; showCard({ state: 'ready', next: latest?.version || String(name ?? '').replace(/^Desk\s*/i, ''), notes: latest?.notes ?? [] }) })
    autoUpdater.on('error', e => { log('update', e?.message ?? e); if (manual) showCard({ state: 'error' }); manual = false })
    // Ask GitHub first: nothing published, or nothing newer, is simply "up to date"; only a newer release goes to Squirrel.
    lookForUpdate = async () => {
      if (updateReady) { if (manual) showCard({ state: 'ready', next: latest?.version, notes: latest?.notes ?? [] }); manual = false; return }
      if (manual) showCard({ state: 'checking' })
      const r = await release()
      if (!r) { if (manual) showCard({ state: 'error' }); manual = false; return }
      if (r.none || !newer(r.version, app.getVersion())) { if (manual) showCard({ state: 'latest' }); manual = false; return }
      latest = r; autoUpdater.checkForUpdates()
    }
  } else if (process.platform === 'darwin' || process.platform === 'linux') {
    lookForUpdate = async () => { if (manual) showCard({ state: 'checking' }); const r = await release(); if (!r) { if (manual) showCard({ state: 'error' }); manual = false; return } if (!r.none && newer(r.version, app.getVersion())) showCard({ state: 'download', next: r.version, notes: r.notes, link: r.dmg || r.page }); else if (manual) showCard({ state: 'latest' }); manual = false }
  }
  setTimeout(() => lookForUpdate(), 12000); setInterval(() => lookForUpdate(), 4 * 3600 * 1000)
}
let latest = null, lookForUpdate = () => { if (manual) showCard({ state: 'latest' }); manual = false }
const checkNow = () => { manual = true; lookForUpdate() }

// ---- life ----
app.on('second-instance', show)
app.on('activate', show)
app.on('before-quit', () => { quitting = true })
app.on('will-quit', () => { globalShortcut.unregisterAll(); stopLocal() })
app.whenReady().then(() => {
  if (squirrel) return
  permissions(); menu(); createWindow(); makeTray(); updates()
  // Development only: DESK_CARD_DEMO='{"state":"ready",...}' shows the update card in any state.
  if (!app.isPackaged && process.env.DESK_CARD_DEMO) setTimeout(() => showCard(JSON.parse(process.env.DESK_CARD_DEMO)), 1500)
  if (!app.isPackaged && process.env.DESK_TRAY_DEMO) ipcMain.on('tray-demo', () => togglePanel())
  if (!globalShortcut.register(SHORTCUT, () => { show(); win.webContents.send('quickadd') })) log('shortcut taken', SHORTCUT)
})
process.on('uncaughtException', e => log('uncaught', e.stack ?? e))
