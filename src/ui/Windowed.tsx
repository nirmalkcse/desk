/*
 * Long lists, drawing only what you can see. Short lists (up to `from`) are drawn whole, exactly as if
 * this weren't here. Heights are measured as rows appear and guessed until then, so rows can be any
 * size; the space above and below is held open by two empty blocks.
 */
import { Fragment, useLayoutEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'

/** Pure: where each row starts, given known heights and a guess for the rest. One longer than the list. */
export function offsets(keys: string[], known: Map<string, number>, guess: number, gap: number) {
  const at = new Float64Array(keys.length + 1)
  for (let i = 0; i < keys.length; i++) at[i + 1] = at[i] + (known.get(keys[i]) ?? guess) + gap
  return at
}
/** Pure: the first row that ends after `y`. */
export function rowAt(at: Float64Array, y: number) { let a = 0, b = at.length - 1; while (a < b) { const m = (a + b) >> 1; if (at[m + 1] <= y) a = m + 1; else b = m } return Math.min(a, at.length - 2) }

interface Props { keys: string[]; row: (key: string, i: number) => ReactNode; guess: number; gap?: number; from?: number; /** Whose scrolling matters: this list's own parent, or the page. */ scroller?: 'parent' | 'page'; as?: 'div' | 'tr'; span?: number }
const OVER = 500

export function Windowed({ keys, row, guess, gap = 0, from = 80, scroller = 'parent', as = 'div', span }: Props) {
  const top = useRef<HTMLElement | null>(null), known = useRef(new Map<string, number>()), see = useRef<[number, number]>([0, Math.min(keys.length, 30)])
  const [tick, again] = useReducer((n: number) => n + 1, 0), big = keys.length > from
  const at = useMemo(() => (big ? offsets(keys, known.current, guess, gap) : null), [keys, big, guess, gap, tick])

  const look = () => {
    const el = top.current; if (!el || !at) return false
    const box = scroller === 'page' ? el.closest<HTMLElement>('.content') : as === 'tr' ? el.closest<HTMLElement>('.content') : el.parentElement
    if (!box) return false
    const view = box.getBoundingClientRect(), start = el.getBoundingClientRect().top, y = view.top - start
    const a = rowAt(at, Math.max(0, y - OVER)), b = Math.min(keys.length, rowAt(at, Math.max(0, y + Math.max(view.height, 200) + OVER)) + 1)
    if (a === see.current[0] && b === see.current[1]) return false
    see.current = [a, b]; return true
  }
  // Measure what's drawn; if a guess was wrong enough to matter, lay out again.
  useLayoutEffect(() => {
    if (!big) return
    const [a, b] = see.current; let off = false, el = top.current?.nextElementSibling as HTMLElement | null
    for (let i = a; i < b && el; i++, el = el.nextElementSibling as HTMLElement | null) { const h = el.offsetHeight; if (h && Math.abs((known.current.get(keys[i]) ?? guess) - h) > 0.5) { known.current.set(keys[i], h); off = true } }
    if (look() || off) again()
  })
  useLayoutEffect(() => {
    if (!big) return
    const el = top.current!, box = scroller === 'page' || as === 'tr' ? el.closest<HTMLElement>('.content') : el.parentElement
    let raf = 0; const on = () => { raf ||= requestAnimationFrame(() => { raf = 0; if (look()) again() }) }
    box?.addEventListener('scroll', on, { passive: true }); addEventListener('resize', on)
    return () => { box?.removeEventListener('scroll', on); removeEventListener('resize', on); cancelAnimationFrame(raf) }
  }, [big, at]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!big || !at) return <>{keys.map((k, i) => <Fragment key={k}>{row(k, i)}</Fragment>)}</>
  let [a, b] = see.current; a = Math.min(a, keys.length - 1); b = Math.min(Math.max(b, a + 1), keys.length)
  const block = (h: number, r?: (e: HTMLElement | null) => void) => as === 'tr' ? <tr ref={r} aria-hidden="true" className="win-gap"><td colSpan={span} style={{ height: h, padding: 0, border: 0 }} /></tr> : <div ref={r} aria-hidden="true" className="win-gap" style={{ height: h, flex: 'none', marginBottom: gap ? -gap : undefined }} />
  return <>{block(at[a], e => { top.current = e })}{keys.slice(a, b).map((k, i) => <Fragment key={k}>{row(k, a + i)}</Fragment>)}{block(Math.max(0, at[keys.length] - at[b]))}</>
}
