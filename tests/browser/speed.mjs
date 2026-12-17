// Desk with 50,000 cards. Fails if anything gets slower than people can feel.
import { chromium } from 'playwright-core'
const N = Number(process.env.CARDS ?? 50_000), SLACK = Number(process.env.SLACK ?? 1) // slower machines: SLACK=3
const b = await chromium.launch({ channel: 'chrome', headless: true }), c = await b.newContext({ viewport: { width: 1440, height: 900 } }), p = await c.newPage(); p.setDefaultTimeout(90000); let bad = 0
const base = process.env.DESK ?? 'http://localhost:8799'
await p.goto(base + '/'); await p.waitForTimeout(700)
await p.evaluate(async N => {
  const db = await new Promise(r => { const q = indexedDB.open('desk', 1); q.onsuccess = () => r(q.result) }), m = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('meta'); q.onsuccess = () => r(q.result) })
  const now = Date.now(), spaces = Array.from({ length: 5 }, (_, i) => ({ id: 'L' + i, name: 'Project ' + i, color: i, order: i, createdAt: now, archivedAt: null })), columns = spaces.flatMap(x => ['To do', 'Doing', 'Review', 'Done'].map((n, i) => ({ id: x.id + 'c' + i, spaceId: x.id, name: n, order: i, done: i === 3 })))
  const cards = Array.from({ length: N }, (_, i) => { const k = (i >> 3) % 4; return { id: 'k' + i, spaceId: 'L' + i % 5, columnId: `L${i % 5}c${k}`, title: `Task ${i}: agree the migration window with the platform team`, notes: 'Context and links for this piece of work. '.repeat(5), due: i % 3 ? null : `2026-12-${String(1 + i % 28).padStart(2, '0')}`, time: null, labels: [i % 8], checklist: [], order: i, createdAt: now, updatedAt: now, doneAt: k === 3 ? now - 864e5 * 3 : null, archivedAt: null } })
  await new Promise(r => { const t = db.transaction('kv', 'readwrite'), k = t.objectStore('kv'); k.clear(); k.put({ ...m, format: undefined, pages: undefined, spaces, columns, cards, events: cards.map((c, i) => ({ id: 'e' + i, at: now - i * 1000, kind: 'create', cardId: c.id, text: '' })) }, 'state'); t.oncomplete = r })
}, N)
await p.goto(base + '/#s-L0'); await p.reload(); await p.waitForSelector('.col .card'); await p.waitForTimeout(2500)
const check = (what, ms, most) => { const over = ms > most * SLACK; if (over) bad++; console.log(over ? 'FAIL' : 'PASS', what, `${Math.round(ms)} ms (at most ${most * SLACK})`) }
const mid = a => a.sort((x, y) => x - y)[a.length >> 1], opens = []
for (let i = 0; i < 3; i++) { const t = Date.now(); await p.reload(); await p.waitForSelector('.col .card'); opens.push(Date.now() - t); await p.waitForTimeout(1200) }
const act = async (f, n = 5) => { const a = []; for (let i = 0; i < n; i++) { a.push(await p.evaluate(async ([src, i]) => { const t = performance.now(); (0, eval)(src)(i); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))); return performance.now() - t }, [f.toString(), i])); await p.waitForTimeout(700) } return mid(a) }
console.log(`${N.toLocaleString()} cards`); check('open Desk on a board', mid(opens), 1000); check('tick a card', await act(() => document.querySelector('.col .check:not(.on)').click()), 50)
check('go to the desk and back', await act(i => { location.hash = i % 2 ? 's-L1' : 'desk' }), 120); await p.evaluate(() => { location.hash = 's-L1' }); await p.waitForTimeout(500)
for (const v of ['List', 'Table', 'Calendar']) { const t = await p.evaluate(async v => { const t = performance.now(); document.querySelector(`[role=tab][aria-label=${v}]`).click(); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))); return performance.now() - t }, v); check(`open ${v}`, t, 250); await p.waitForTimeout(500) }
await p.keyboard.press('Control+k'); await p.waitForTimeout(400); await p.keyboard.type('Task 4999'); const s = await p.evaluate(async () => { const i = document.activeElement, set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set, t = performance.now(); set.call(i, 'Task 49999'); i.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))); return performance.now() - t }); check('one more letter in search', s, 80)
const els = await p.evaluate(() => document.querySelectorAll('*').length); check('elements on the page (count)', els, 4000)
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
