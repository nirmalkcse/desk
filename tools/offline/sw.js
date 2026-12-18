/*
 * Lets Desk open with no internet. The build fills in the two names below (vite.config.ts).
 * Pages come fresh from the server when it answers quickly, and from this device when it doesn't.
 * Built files never change once made, so they're always served from here. Live data is never touched.
 */
const CACHE = 'desk-__VERSION__', FILES = __FILES__
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil((async () => {
  // Keep the one before this too: a tab still open on it may need its files.
  const old = (await caches.keys()).filter(k => k.startsWith('desk-') && k !== CACHE)
  await Promise.all(old.slice(0, -1).map(k => caches.delete(k))); await self.clients.claim()
})()))
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url)
  if (r.method !== 'GET' || u.origin !== location.origin || /\/(api|yjs|live|files|healthz)(\/|$)/.test(u.pathname)) return
  if (r.mode === 'navigate') {
    e.respondWith((async () => {
      const here = () => caches.match('./')
      try { return await Promise.race([fetch(r), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 3000))]) } catch { return (await here()) ?? fetch(r) }
    })())
    return
  }
  e.respondWith((async () => { const hit = await caches.match(r); if (hit) return hit; const got = await fetch(r); if (got.ok && /\/(assets|icons|notes|sound)\//.test(u.pathname)) { const c = await caches.open(CACHE); void c.put(r, got.clone()) } return got })())
})

/*
 * Knocks (docs/design-plan.md). A push arrives when Desk is closed, or from a page that's open but hidden.
 * If a Desk window is already on screen, that window shows its own knock slip and plays Desk's sound, so the
 * system notification is skipped. Otherwise the computer's own notification centre shows it, with Join and
 * Not now where the browser supports actions. Browsers don't let a site choose that notification's sound.
 */
const show = (m) => self.registration.showNotification(m.title, {
  body: m.body, tag: m.tag, renotify: !!m.ring, requireInteraction: !!m.ring, silent: !!m.silent,
  icon: './icon-192.png', data: { url: m.url || '#inbox', id: m.id || null, ring: !!m.ring },
  actions: m.ring ? [{ action: 'join', title: 'Join' }, { action: 'later', title: 'Not now' }] : [],
})
self.addEventListener('push', e => e.waitUntil((async () => {
  let m = {}; try { m = e.data ? e.data.json() : {} } catch { m = { title: 'Desk', body: e.data ? e.data.text() : '' } }
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (wins.some(w => w.visibilityState === 'visible')) return // the open window rings for itself
  await show(m)
})()))
/** An open but hidden page asks for a notification, so it can carry actions; it plays Desk's own sound itself. */
self.addEventListener('message', e => { if (e.data && e.data.t === 'notify') e.waitUntil(show({ ...e.data.m, silent: true })) })
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const d = e.notification.data || {}
  if (e.action === 'later') return
  e.waitUntil((async () => {
    const url = new URL(d.url || '#inbox', self.registration.scope).href
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of wins) if (w.url.startsWith(self.registration.scope)) { await w.focus(); w.postMessage({ t: 'go', url }); return }
    await self.clients.openWindow(url)
  })())
})
