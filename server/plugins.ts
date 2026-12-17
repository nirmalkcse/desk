/*
 * Plugins: small pages that add something to a space. Each runs in a sealed frame: no network, no
 * cookies, no reach into the app or anyone's account. It's handed the cards it was allowed to see, and
 * all it can do back is draw on tracing paper. The code is served from here with rules the browser
 * enforces, whatever the code tries.
 */
import { app, no, open } from './api'
import { safety } from './http'
export const RULES = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'self'; webrtc 'block'"
/** Runs first inside every plugin. Takes away the last ways out, and gives it a small, plain `desk`. */
const FIRST = `<script>(()=>{for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','WebTransport'])try{Object.defineProperty(window,k,{value:undefined})}catch{}
const ears=[];let last=null;addEventListener('message',e=>{if(e.source!==parent||e.data?.desk!=='board')return;last=e.data.board;document.documentElement.dataset.theme=last.theme;for(const f of ears)f(last)});const say=m=>parent.postMessage({desk:'plugin',...m},'*')
window.desk=Object.freeze({board:f=>{ears.push(f);if(last)f(last)},sketch:p=>say({do:'sketch',plan:p}),open:id=>say({do:'open',card:id}),keep:v=>say({do:'keep',value:v})})
const size=()=>say({do:'size',height:document.documentElement.scrollHeight});addEventListener('load',()=>{size();new ResizeObserver(size).observe(document.body);say({do:'ready'})})})()</script>
<style>:root{color-scheme:light dark;--ink:#1c1a17;--muted:#5f5d57;--line:#e2dfda;--lake:#2f4f86;font:15px/1.5 system-ui,sans-serif;color:var(--ink);background:transparent}:root[data-theme=dark]{--ink:#eae8e3;--muted:#aeaba5;--line:#302e2b;--lake:#9db3d6}body{margin:0;padding:2px}button{font:600 14px system-ui;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--ink);cursor:pointer}</style>`
open.get('plugin/:id', async a => {
  const r = await app.db.get<{ data: string }>("SELECT data FROM space_rows WHERE id = ? AND kind = 'things' AND gone = 0", a.params[0]), t = r && JSON.parse(r.data); if (t?.type !== 'plugin') return no(404, 'not-found')
  safety(a.req, a.res); a.res.setHeader('content-security-policy', RULES); a.res.setHeader('x-frame-options', 'SAMEORIGIN'); a.res.setHeader('cross-origin-resource-policy', 'same-origin'); a.res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); a.res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Plugin</title>${FIRST}<body>${String(t.data?.code ?? '')}</body></html>`); return undefined
})
