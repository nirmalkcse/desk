/*
 * The only bridge between Desk's page and the app (sandboxed, context-isolated). The page gets a few calls:
 * quick add and timer events from the tray and shortcut, the tray's timer title, and native notifications.
 * The setup page (a local file) also gets the two calls that choose where Desk lives.
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('deskApp', {
  platform: process.platform,
  onQuickAdd: f => { ipcRenderer.on('quickadd', () => f()) },
  onTimerToggle: f => { ipcRenderer.on('timer-toggle', () => f()) },
  trayTitle: t => ipcRenderer.send('tray-title', String(t ?? '').slice(0, 40)),
  notify: (title, body) => ipcRenderer.send('notify', { title: String(title ?? ''), body: String(body ?? '') }),
})

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('deskSetup', {
    state: () => ipcRenderer.invoke('setup:state'),
    choose: (mode, url) => ipcRenderer.invoke('setup:choose', mode, url),
  })
}
