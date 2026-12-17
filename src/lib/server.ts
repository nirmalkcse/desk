/** Where the Desk server lives. Same origin on the web; set VITE_SERVER_URL for the desktop app. */
const BASE = ((import.meta.env.VITE_SERVER_URL as string | undefined) ?? '').replace(/\/$/, '')
export const apiUrl = (p: string) => (BASE ? `${BASE}/${p}` : new URL(p, location.href.replace(/#.*$/, '')).href)
export const wsUrl = (p: string) => { const u = new URL(apiUrl(p)); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; return u.href }
