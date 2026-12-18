/*
 * Light and dark. The dark is a thin film over the page. Turn the lamp on and it's lifted by the
 * corner where the lamp sits and peeled away across the diagonal; turn it off and it's laid back
 * down. One sheet, one movement (film.ts has the sheet itself).
 *
 * It's a view transition: the browser holds a picture of the page as it was, on top of the page as it
 * will be, so nothing is recoloured while anything moves. The picture is cut along the fold (to what
 * the film still covers, or to what it doesn't cover yet) and the fold is painted over the cut.
 */
import { flushSync } from 'react-dom'
import { getState, setPref } from '../lib/store'
import type { Prefs } from '../lib/types'
import { feel } from '../lib/feel'
import { bare, foldAt, getFilm, lyingOn } from './film'

type Theme = Prefs['theme']
const osDark = () => matchMedia('(prefers-color-scheme: dark)').matches
export const isDark = (t: Theme = getState().prefs.theme) => t === 'dark' || (t === 'system' && osDark())

const MS = 1350, STEPS = 60
let now: ViewTransition | null = null

export function switchTheme(next: Theme) {
  if (isDark() === isDark(next)) { setPref('theme', next); return }
  const root = document.documentElement, change = () => {
    dispatchEvent(new Event('desk:recolour')) // notes in motion lie down: their paper is about to change
    flushSync(() => setPref('theme', next))
    if (next === 'system') delete root.dataset.theme; else root.dataset.theme = next
  }
  feel('lamp', { on: !isDark(next) })
  now?.skipTransition() // clicked again partway: finish that one, start this one
  if (!document.startViewTransition || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return }

  const lit = !isDark(next), film = getFilm(), w = innerWidth, h = innerHeight
  root.dataset.lamp = film ? (lit ? 'on' : 'off') : 'fade'
  film?.draw(foldAt(lit ? 0 : 1, w, h))
  let raf = 0
  const t = now = document.startViewTransition(() => { change(); if (film) document.body.append(film.canvas) })
  t.ready.then(() => {
    if (!film) return
    const cut = root.animate(
      Array.from({ length: STEPS + 1 }, (_, i) => ({ clipPath: (lit ? lyingOn : bare)(foldAt(i / STEPS, w, h), w, h) })),
      // Lifting starts gently and lets go smoothly; nothing about it is quick.
      { duration: MS, easing: 'cubic-bezier(.66,.02,.24,1)', fill: 'both', direction: lit ? 'normal' : 'reverse', pseudoElement: '::view-transition-old(root)' },
    )
    // The sheet follows the cut exactly, frame by frame.
    const follow = () => { const p = cut.effect?.getComputedTiming().progress; if (typeof p === 'number') film.draw(foldAt(p, w, h)); if (now === t && cut.playState !== 'finished') raf = requestAnimationFrame(follow) }
    follow()
  }, () => {}) // skipped: the change itself still happened
  void t.finished.finally(() => { cancelAnimationFrame(raf); if (now === t) { film?.canvas.remove(); now = null; delete root.dataset.lamp } })
}

/** The lamp's switch: whatever it is now, the other one. */
export const flipLamp = () => switchTheme(isDark() ? 'light' : 'dark')
