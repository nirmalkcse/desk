/*
 * Your hand, and the notes. While a note lies still it's an ordinary element. Touch it and it
 * becomes a simulated sheet of paper (paper/sheet.ts) drawn in exactly the same place:
 *  - Hover: the loose part near the pointer lifts. The glued strip stays put.
 *  - Sweep past quickly and the breeze ruffles the notes nearby.
 *  - Drag (or press and hold on a phone): the glue resists, peels, and the note is in your hand.
 *  - Hold it over a page in the rail and that page opens, the note still in your hand.
 *  - Tidy up, and unseen hands carry every note home the same way.
 *  - Let go and it sticks right there, or on a calendar page or a board's column if you're over one.
 *    Escape puts it back where it came from.
 * Without WebGL, or with reduced motion, notes lie flat and are carried flat; everything still works.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { feel } from '../lib/feel'
import { margins } from './paper/ink'
import { takesNotes } from './paper/places'
import { CURLS } from './paper/shape'
import { Stage, type Live } from './paper/stage'

export interface Swing { a: number; v: number }
/** One step of a note hanging from your fingers: pushed by how your hand speeds up, pulled back by its own weight. Degrees. */
export function swing(s: Swing, accel: number, dt: number): Swing {
  const t = Math.min(dt, 1 / 30)
  const v = (s.v + (-accel * 0.075 - s.a * 42) * t) * Math.exp(-8.5 * t)
  return { a: Math.max(-16, Math.min(16, s.a + v * t)), v }
}

export interface Spot { page: string; x: number; y: number; r: number; w: number }
export interface DropOn { onPick: (id: string) => void; onEnd: (id: string) => void; onDrop: (id: string, target: string) => void; onStick: (id: string, at: Spot) => void }
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const HOLD = 260, SLOP = 6
const tiltOf = (el: HTMLElement) => parseFloat(el.style.getPropertyValue('--r')) || 0
const middleOf = (el: HTMLElement) => { const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] as const }

// ---------- the stage, shared by every note ----------

let stage: Stage | null | undefined
const getStage = () => {
  if (stage === undefined) {
    const at = (n: string) => `${import.meta.env.BASE_URL}notes/${n}.webp`
    try { stage = new Stage(CURLS, n => [at(`note${n}`), at(`shadow${n}`)]) } catch (e) { console.info('Notes lie flat here:', (e as Error).message); stage = null }
  }
  return stage
}
/**
 * What's leading each note right now: your hand, a journey home, or the last of a landing. Only ever
 * one at a time, and a note with nobody leading it always comes to rest.
 */
const leads = new Map<Live, (dt: number) => void>()
const lead = (l: Live, f: ((dt: number) => void) | null) => { if (f) leads.set(l, f); else leads.delete(l); run() }
/** Back to an ordinary note, whatever it was doing. */
const quit = (l: Live) => { leads.delete(l); if (stage?.lives.get(l.id) === l) stage.rest(l.id) }
let raf = 0, last = 0, idle = 0, glance: ReturnType<typeof setTimeout> | undefined
function run() {
  idle = 0; clearTimeout(glance)
  if (raf || !stage || (!stage.lives.size && !leads.size)) return
  if (!stage.canvas.isConnected) document.body.append(stage.canvas)
  last = performance.now(); raf = requestAnimationFrame(frame)
}
function frame(t: number) {
  raf = 0
  const st = stage!, dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000)); last = t
  for (const f of [...leads.values()]) f(dt)
  let moving = leads.size > 0
  for (const l of [...st.lives.values()]) {
    if (l.sheet.phase !== 'held' && !l.free && !follow(l)) { quit(l); continue }
    l.sheet.advance(dt)
    if (l.sheet.still() && l.wake < 0.02 && !leads.has(l)) { st.rest(l.id); continue }
    if (l.sheet.phase !== 'stuck' || !l.sheet.touch || l.sheet.speed() > 0.04) moving = true // let go of, it's drawn until it lies still
  }
  st.canvas.style.zIndex = leads.size ? '80' : ''
  st.draw()
  if (!st.lives.size && !leads.size) { st.canvas.remove(); return }
  // Held up by a pointer that isn't moving, nothing changes: just glance now and then, in case the page moved.
  if (moving) idle = 0; else idle++
  if (idle < 30) raf = requestAnimationFrame(frame); else glance = setTimeout(() => { run(); idle = 28 }, 180)
}
/** The paper stays with its note: if the page moves under it, it moves too. False if the note is gone. */
function follow(l: Live) {
  if (!l.el.isConnected) { const now = noteOf(l.id); if (!now) return false; own(l, now) }
  const [x, y] = middleOf(l.el), dx = x / l.size - l.sheet.cx, dy = -y / l.size - l.sheet.cy
  if (Math.abs(dx) + Math.abs(dy) > 0.2 / l.size) l.sheet.shift(dx, dy)
  return true
}
/** This element is the note now. */
function own(l: Live, el: HTMLElement) { if (l.el !== el) { delete l.el.dataset.live; l.el = el } el.dataset.live = ''; el.style.animation = 'none' }
function wake(el: HTMLElement): Live | null {
  const st = getStage(), id = el.dataset.cardId
  if (!st?.ready || !id || calm()) return null
  const was = st.lives.get(id)
  if (was && was.el === el) { run(); return was }
  if (was) { if (leads.has(was)) return null; quit(was) } // on its way somewhere: leave it be
  const [x, y] = middleOf(el), l = st.add(id, el, Number(/sheet(\d)/.exec(el.className)?.[1] ?? 0), x, y, tiltOf(el))
  run(); return l
}
/** Everything not in your hand goes back to being an ordinary note, at once. `idle`: only the ones lying there. */
function settle(id?: string, lying = false) {
  if (!stage) return
  for (const l of [...stage.lives.values()]) if ((!id || l.id === id) && (lying ? l.sheet.phase === 'stuck' && !leads.has(l) : l.free || l.sheet.phase !== 'held')) quit(l)
  if (stage.lives.size || leads.size) run(); else { cancelAnimationFrame(raf); raf = 0; clearTimeout(glance); if (stage.canvas.isConnected) { stage.draw(); stage.canvas.remove() } }
}
/** The page has changed: make sure anything live is where its note is. */
export const nudge = () => { if (stage?.lives.size) run() }

// ---------- carrying ----------

interface Hand {
  /** Follow the pointer; `near` means over a calendar page. */
  move(x: number, y: number, near: boolean): void
  /** Its middle and tilt right now. */
  at(): [number, number, number]
  /** Onto something small (a calendar page, a title), and gone. */
  into(r: DOMRect, done: () => void, secs?: number): void
  /** Become this note: stick where it is, going there first if it isn't close. */
  land(el: HTMLElement | null): void
}
/** Pure: how long a note takes to get somewhere, in seconds. Never a dash, never a wait. */
export const tripTime = (px: number) => Math.min(1.15, 0.5 + px * 0.0007)
const glideTo = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

function paperHand(l: Live, sx: number, sy: number, quiet = false): Hand {
  const { sheet, size } = l
  l.free = false
  sheet.grab(sx / size, -sy / size)
  let mx = sx, my = sy, x = sx, y = sy, vx = 0, vy = 0, s: Swing = { a: 0, v: 0 }, close = 0, near = false, heard = quiet, fit = l.zoom, wide = fit
  const start = (-tiltOf(l.el) * Math.PI) / 180
  let age = 0
  const tip = [0, 0]
  const beat = (dt: number) => {
    age += dt
    const k = 1 - Math.exp(-19 * dt), nx = x + (mx - x) * k, ny = y + (my - y) * k, ux = (nx - x) / dt, uy = (ny - y) / dt
    s = swing(s, (ux - vx) / dt, dt); vx = ux; vy = uy; x = nx; y = ny
    close += ((near ? 1 : 0) - close) * (1 - Math.exp(-11 * dt)); fit += (wide - fit) * (1 - Math.exp(-6 * dt))
    const c = (v: number, m: number) => Math.max(-m, Math.min(m, v)), u = Math.min(1, age / 0.45), loose = u * u * (3 - 2 * u)
    // Moving, it tips back into the air; hanging, its foot swings a little towards you.
    const lean = 1 - Math.exp(-7 * dt); tip[0] += (c(-vx / size * 0.02, 0.18) - tip[0]) * lean; tip[1] += (c(vy / size * 0.02, 0.15) - tip[1]) * lean
    sheet.carry(x / size, -y / size, 0.12 + 0.3 * loose, start * (1 - loose) - (s.a * Math.PI) / 180, tip[0] * loose, (tip[1] - 0.07) * loose)
    if (!heard && sheet.peeled) { heard = true; feel('peel') }
    const [cx, cy] = sheet.middle()
    l.zoom = fit * (1 - close * 0.58)
    l.dx = close * (x - cx * size); l.dy = close * (y - 78 - size * 0.21 + cy * size)
  }
  lead(l, beat)
  const at = (): [number, number, number] => { const [cx, cy] = sheet.middle(); return [cx * size, -cy * size, s.a] }
  const gone = () => stage?.lives.get(l.id) !== l
  const stick = () => {
    const [cx, cy] = middleOf(l.el)
    l.free = false; sheet.drop(cx / size, -cy / size, (-tiltOf(l.el) * Math.PI) / 180)
    lead(l, dt => {
      if (gone()) return lead(l, null)
      const k = Math.exp(-16 * dt); l.zoom = wide - (wide - l.zoom) * k; l.dx *= k; l.dy *= k
      if (sheet.phase === 'stuck') { l.zoom = wide; l.dx = l.dy = 0; if (!quiet) feel('stick'); lead(l, null) }
    })
  }
  return {
    move(a, b, n) { mx = a; my = b; near = n }, at,
    into(r, end, secs = 0.22) {
      const [cx, cy] = sheet.middle(), z = l.zoom, dx = l.dx, dy = l.dy, tx = r.left + r.width / 2 - cx * size, ty = r.top + r.height / 2 + cy * size
      let t = 0
      lead(l, dt => { t = Math.min(1, t + dt / secs); const e = t * t * (3 - 2 * t); l.zoom = z + (0.2 - z) * e; l.dx = dx + (tx - dx) * e; l.dy = dy + (ty - dy) * e; l.fade = secs > 0.3 ? 1 - e * e * e : 1 - e * 0.6; if (t === 1 || gone()) { quit(l); if (!quiet) feel('stick'); end() } })
    },
    land(el) {
      if (!el || gone()) { quit(l); run(); return }
      own(l, el); l.free = true; near = false; wide = el.offsetWidth / size
      const [fx, fy] = at(), [gx, gy] = middleOf(el), far = Math.hypot(gx - fx, gy - fy)
      if (far < 24) return stick()
      // Where it's going is asked again every frame, so it can't miss, whatever the page does meanwhile.
      const ox = x - fx, oy = y - fy, secs = tripTime(far), rise = Math.min(46, far * 0.1); let t = 0
      lead(l, dt => {
        if (gone()) return lead(l, null)
        if (!l.el.isConnected) { const now = noteOf(l.id); if (!now) return quit(l); own(l, now) }
        const [hx, hy] = middleOf(l.el); t = Math.min(1, t + dt / secs); const e = glideTo(t)
        mx = fx + (hx - fx) * e + ox; my = fy + (hy - fy) * e + oy - rise * Math.sin(Math.PI * t); beat(dt)
        if (t === 1 && Math.hypot(mx - x, my - y) < 2) stick()
      })
    },
  }
}

/** No physics: a flat copy that follows your pointer. */
function flatHand(el: HTMLElement, sx: number, sy: number): Hand {
  const size = el.offsetWidth, [cx, cy] = middleOf(el), gx = sx - cx, gy = sy - cy, deg = tiltOf(el), n = el.cloneNode(true) as HTMLElement
  n.removeAttribute('data-card-id'); n.setAttribute('aria-hidden', 'true'); n.classList.add('carried'); n.classList.remove('placed')
  Object.assign(n.style, { left: '0', top: '0', width: `${size}px`, height: `${size}px`, padding: margins(size), zIndex: '' })
  document.body.append(n); el.style.visibility = 'hidden'
  let x = cx, y = cy
  const put = (a: number, b: number, s = 1) => { n.style.transform = `translate(${a - size / 2}px,${b - size / 2}px) rotate(${deg}deg) scale(${s})` }
  const end = () => { n.remove(); el.style.visibility = ''; feel('stick') }
  put(cx, cy)
  return {
    move(a, b, near) { x = a - gx; y = b - gy; if (near) put(a, b - 78 - size * 0.21, 0.42); else put(x, y) },
    at: () => [x, y, deg], into: (_r, f) => { end(); f() },
    land(now) { end(); if (now) { now.style.animation = 'none'; const [a, b] = middleOf(now); slide(now, x - a, y - b) } },
  }
}
/** Without physics, a note simply slides over from where it was. */
function slide(el: HTMLElement, dx: number, dy: number, delay = 0) {
  if (!calm() && Math.hypot(dx, dy) > 1) el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: tripTime(Math.hypot(dx, dy)) * 1000, delay, easing: 'cubic-bezier(.45,0,.15,1)', fill: 'backwards' })
}

// ---------- sending notes somewhere ----------

/** More than this many at once and the rest slide flat, so it stays smooth. */
const CREW = 6
let sending = new Set<string>()
/**
 * Notes change places by themselves (tidying up, or undoing it): `change` says where they live now, and
 * unseen hands carry them there one after another. A note that isn't on this page any more goes into
 * whatever shows it now, or into its page in the rail.
 */
export function send(ids: string[], change: () => void, pageOf: (id: string) => string) {
  settle()
  const seen = (r: DOMRect) => r.width > 0 && r.bottom > -40 && r.top < innerHeight + 40
  const from = ids.map(id => noteOf(id)).filter(el => !!el && seen(el.getBoundingClientRect())).map(el => el!)
    .map(el => ({ id: el.dataset.cardId!, at: middleOf(el) })).sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0])
  const crew = new Map<string, Live>()
  for (const { id } of from.slice(0, CREW)) { const l = wake(noteOf(id)!); if (l) { l.free = true; crew.set(id, l) } }
  sending = new Set(from.map(f => f.id))
  try { flushSync(change) } finally { sending = new Set() }
  from.forEach(({ id, at }, i) => {
    const now = noteOf(id), l = crew.get(id), wait = i * 0.07
    if (!l) { if (now) { const [x, y] = middleOf(now); now.style.animation = 'none'; slide(now, at[0] - x, at[1] - y, wait * 1000) } return }
    if (now) own(l, now)
    let t = 0
    lead(l, dt => {
      if (stage?.lives.get(id) !== l) return lead(l, null)
      if ((t += dt) < wait) return
      const hand = paperHand(l, at[0], at[1] - l.size * 0.3, i > 0), to = noteOf(id)
      if (to) return hand.land(to)
      const other = [...document.querySelectorAll<HTMLElement>(`.content [data-card-id="${CSS.escape(id)}"]`)].find(e => seen(e.getBoundingClientRect())) ?? document.querySelector<HTMLElement>(`.rail a[href="#${CSS.escape(pageOf(id))}"]`)
      l.free = true; hand.into((other ?? l.el).getBoundingClientRect(), () => { /* it's there already */ }, 0.6)
    })
  })
}

// ---------- the row on your desk ----------

/** When notes come and go, the rest slide over. A new one is put down by an unseen hand. */
export function useRow(wall: RefObject<HTMLElement | null>, order: string) {
  const was = useRef<Map<string, [number, number]> | null>(null)
  useLayoutEffect(() => {
    const now = new Map<string, [number, number]>(), still = calm(), old = was.current
    wall.current?.querySelectorAll<HTMLElement>('.note').forEach(el => {
      const id = el.dataset.cardId!, at: [number, number] = [el.offsetLeft, el.offsetTop], from = old?.get(id)
      now.set(id, at)
      if (still || sending.has(id)) return
      if (from) {
        // From where it is this moment, even if it was still sliding from last time.
        const [sx, sy] = getComputedStyle(el).translate.split(' ').map(v => parseFloat(v) || 0), dx = from[0] - at[0] + sx, dy = from[1] - at[1] + (sy ?? 0)
        if (from[0] === at[0] && from[1] === at[1]) return
        el.getAnimations().forEach(a => { if (a.id === 'row') a.cancel() })
        el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { id: 'row', duration: 720, easing: 'cubic-bezier(.45,0,.15,1)' })
      } else if (old && !stage?.lives.has(id) && el.getBoundingClientRect().top < innerHeight) { const l = wake(el); if (l) { own(l, el); l.sheet.toss(); run() } }
    })
    was.current = now
  }, [order, wall])
}

// ---------- your hand ----------

const noteOf = (id: string) => document.querySelector<HTMLElement>(`.note[data-card-id="${CSS.escape(id)}"]:not(.carried)`)
/** Is another note stuck over this one? Then it stays put: paper underneath can't lift. */
function covered(el: HTMLElement) {
  const r = el.getBoundingClientRect(), z = (e: HTMLElement) => (e.classList.contains('placed') ? 1 + Number(e.style.zIndex || 0) : 0), mine = z(el)
  return [...document.querySelectorAll<HTMLElement>('.note.placed')].some(e => { if (e === el || z(e) <= mine) return false; const q = e.getBoundingClientRect(); return q.left < r.right - 6 && q.right > r.left + 6 && q.top < r.bottom - 6 && q.bottom > r.top + 6 })
}
/** How long you hover a page in the rail before it opens. */
const DWELL = 420

/** One for the whole app. It works by delegation, so notes can come, go and change page freely. */
export function useStickies(route: string, on: DropOn) {
  const cb = useRef(on), where = useRef(route)
  cb.current = on; where.current = route
  // A new page: anything still settling on the old one is done.
  useLayoutEffect(() => { settle() }, [route])

  useEffect(() => {
    getStage()
    let over: Live | null = null, stop: (() => void) | null = null
    const leave = () => { if (over) { over.sheet.touch = null; over.sheet.hush = false; over = null; run() } }
    const hover = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons || stop) return
      const at = e.target instanceof Element ? e.target : null, el = at?.closest<HTMLElement>('.note')
      if (!el || covered(el)) return leave()
      const l = wake(el)
      if (l !== over) leave()
      over = l
      if (!l || l.sheet.phase !== 'stuck') return
      // Reaching for the circle, you'd hold the note flat.
      const write = !!at!.closest('.check')
      l.sheet.hush = write
      l.sheet.touch = write ? null : { x: e.clientX / l.size, y: -e.clientY / l.size, lift: 1 }
      run()
    }
    let px = 0, py = 0, pt = 0, blew = 0
    const breeze = (e: PointerEvent) => {
      const dt = e.timeStamp - pt, dx = e.clientX - px, dy = e.clientY - py
      px = e.clientX; py = e.clientY; pt = e.timeStamp
      const v = Math.hypot(dx, dy) / Math.max(8, dt)
      if (e.pointerType !== 'mouse' || stop || dt > 90 || v < 3 || e.timeStamp - blew < 260 || calm()) return
      blew = e.timeStamp
      const s = Math.min(1, (v - 2) / 5), n = Math.hypot(dx, dy) || 1
      for (const el of document.querySelectorAll<HTMLElement>('.note:not(.carried)')) {
        const [x, y] = middleOf(el), d = Math.hypot(x - px, y - py)
        if (d > 260 || covered(el) || (stage && stage.lives.size > 5 && !stage.lives.has(el.dataset.cardId!))) continue
        const k = s * (1 - d / 260); wake(el)?.sheet.blow((dx / n) * k * 0.5, (-dy / n) * k * 0.5, k * 1.1)
      }
    }

    const down = (e: PointerEvent) => {
      const hit = e.target instanceof Element ? e.target : null, el = hit?.closest<HTMLElement>('.note')
      if (!el || !hit || e.button || stop) return
      if (hit.closest('.check')) { settle(el.dataset.cardId); return }
      const touch = e.pointerType !== 'mouse', sx = e.clientX, sy = e.clientY, pid = e.pointerId, id = el.dataset.cardId!
      let mx = sx, my = sy, hand: Hand | null = null, timer: ReturnType<typeof setTimeout> | undefined, target: HTMLElement | null = null, door: ReturnType<typeof setTimeout> | undefined
      const off: (() => void)[] = []
      const listen = <K extends keyof WindowEventMap>(k: K, f: (e: WindowEventMap[K]) => void, o: AddEventListenerOptions = {}) => { addEventListener(k, f as EventListener, o); off.push(() => removeEventListener(k, f as EventListener, o)) }
      const busy = stage?.lives.get(id); if (busy?.free) quit(busy) // on its way here: it's here
      const from = where.current, scroller = () => document.querySelector<HTMLElement>('.content')
      const home = [...middleOf(el), tiltOf(el)] as const, top = scroller()?.scrollTop ?? 0, w = el.offsetWidth
      const done = () => { clearTimeout(timer); clearTimeout(door); off.forEach(f => f()); stop = null }
      // Your finger presses the paper flat before it lifts it.
      const l = touch ? null : wake(el); over = null // a finger might only be scrolling: wait and see
      if (l) { l.sheet.hush = false; l.sheet.touch = { x: sx / l.size, y: -sy / l.size, lift: -1 }; run() }

      const pick = () => {
        if (!el.isConnected) { done(); return }
        const live = wake(el)
        hand = live ? paperHand(live, sx, sy) : flatHand(el, sx, sy)
        if (!live) feel('peel')
        document.documentElement.classList.add('sticking'); cb.current.onPick(id); aim()
      }
      const aim = () => {
        const under = document.elementsFromPoint(mx, my)
        // Over a page in the rail: wait a moment and it opens, with the note still in your hand.
        const link = under.map(q => q.closest<HTMLAnchorElement>('.rail a[href]')).find(Boolean) ?? null, to = link?.getAttribute('href')?.slice(1) ?? ''
        const at = link ? (takesNotes(to) ? link : null) : under.map(q => q.closest<HTMLElement>('[data-drop]')).find(Boolean) ?? null
        if (at !== target) {
          clearTimeout(door); target?.classList.remove('taking'); at?.classList.add('taking'); target = at
          if (at) feel('tap')
          if (link && at && to !== where.current) door = setTimeout(() => { location.hash = to; feel('tap') }, DWELL)
        }
        hand!.move(mx, my, !!at)
      }
      const letGo = (back: boolean) => {
        const h = hand!, link = target?.matches('a') ? target as HTMLAnchorElement : null
        done()
        // The click that follows a drag isn't a click on the note.
        const mute = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault() }
        addEventListener('click', mute, { capture: true, once: true }); setTimeout(() => removeEventListener('click', mute, true), 60)
        const to = back || link ? null : target
        target?.classList.remove('taking')
        document.documentElement.classList.remove('sticking')
        if (to) {
          h.into(to.getBoundingClientRect(), () => { to.classList.add('took'); setTimeout(() => { to.classList.remove('took'); cb.current.onEnd(id) }, 240); cb.current.onDrop(id, to.dataset.drop!) })
          return
        }
        // Back where it came from. If that's another page, go there first, and wait for it to be there.
        const goHome = () => {
          let tries = 0
          const look = () => { const now = where.current === from ? noteOf(id) : null; if (!now && tries++ < 60) { requestAnimationFrame(look); return } flushSync(() => cb.current.onEnd(id)); h.land(noteOf(id)) }
          if (where.current !== from) { location.hash = from; requestAnimationFrame(look) } else look()
        }
        const page = where.current, drift = (scroller()?.scrollTop ?? 0) - top
        let [x, y, r] = h.at()
        if (back || !takesNotes(page) || (link && page === from) || (page === from && Math.hypot(x - home[0], y - (home[1] - drift)) < 22)) { goHome(); return }
        // Nobody sticks a note perfectly straight, or very crooked.
        r = Math.max(-6, Math.min(6, r * 0.5 + (Math.random() - 0.5) * 3))
        const g = document.querySelector('.stuck')?.getBoundingClientRect(), box = scroller()?.getBoundingClientRect(), half = w / 2
        if (!g || !box) { goHome(); return }
        x = Math.min(g.right - half - 14, Math.max(box.left + half + 8, x)); y = Math.max(g.top + half + 4, y)
        cb.current.onStick(id, { page, x: Math.round(x - half - (g.left + g.width / 2)), y: Math.round(y - half - g.top), r: Number(r.toFixed(2)), w })
        h.land(noteOf(id))
      }
      stop = () => { if (hand) letGo(true); else done() }
      listen('pointermove', ev => { if (ev.pointerId !== pid) return; if (!touch && !ev.buttons) { if (hand) letGo(false); else { done(); settle(id) } return } /* let go where we couldn't see it */ mx = ev.clientX; my = ev.clientY; if (hand) aim(); else if (Math.hypot(mx - sx, my - sy) > SLOP) { if (touch) { done(); settle(id) } else pick() } }) // a finger that moves first is scrolling
      listen('pointerup', ev => { if (ev.pointerId === pid) { if (hand) letGo(false); else { done(); settle(id) } } })
      listen('pointercancel', ev => { if (ev.pointerId === pid) { if (hand) letGo(true); else { done(); settle(id) } } })
      listen('keydown', ev => { if (ev.key === 'Escape' && hand) { ev.stopPropagation(); letGo(true) } }, { capture: true })
      listen('blur', () => stop?.())
      listen('touchmove', ev => { if (hand) ev.preventDefault() }, { passive: false })
      if (touch) { timer = setTimeout(pick, HOLD); listen('contextmenu', ev => ev.preventDefault()) }
    }
    const noDrag = (e: Event) => { if (e.target instanceof Element && e.target.closest('.note')) e.preventDefault() }, still = () => { over = null; settle() }, scrolled = () => { over = null; settle(undefined, true) }
    const all: [string, (e: never) => void, AddEventListenerOptions?][] = [['pointermove', hover, { passive: true }], ['pointermove', breeze, { passive: true }], ['pointerdown', down], ['dragstart', noDrag], ['scroll', scrolled, { capture: true }], ['resize', still], ['desk:recolour', still]]
    all.forEach(([k, f, o]) => addEventListener(k, f as unknown as EventListener, o))
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      stop?.(); leads.clear(); for (const l of [...(stage?.lives.values() ?? [])]) quit(l)
      settle(); document.documentElement.classList.remove('sticking')
      all.forEach(([k, f, o]) => removeEventListener(k, f as unknown as EventListener, o)); document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [])
}
