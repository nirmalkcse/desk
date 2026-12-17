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
  e.respondWith((async () => { const hit = await caches.match(r); if (hit) return hit; const got = await fetch(r); if (got.ok && /\/(assets|icons|notes)\//.test(u.pathname)) { const c = await caches.open(CACHE); void c.put(r, got.clone()) } return got })())
})
