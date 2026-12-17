/*
 * The next line. Stop in the middle of something and you're offered one handwritten line: "Next,
 * I'll…". It's on top when you come back, so picking the thread up again takes seconds.
 * It never insists: ignore it and it leaves, and if you keep ignoring it, it stops asking.
 */
import { useEffect, useRef, useState } from 'react'
import { cardById, getState, toggleDone, undo, updateCard, useAppState } from '../lib/store'
import { feel } from '../lib/feel'
import { Icon } from './bits'
import { toast } from './ui'

const SKIPS = 'desk:next-skips', ENOUGH = 3, STAYS = 25_000
const skips = () => { try { return Number(localStorage.getItem(SKIPS) ?? 0) } catch { return 0 } }
const setSkips = (n: number) => { try { localStorage.setItem(SKIPS, String(n)) } catch { /* it'll just ask again */ } }
let show: ((id: string, over: boolean) => void) | null = null
/** You've stopped working on this card. `over`: the time ran out, rather than you pausing. False if there's nothing to ask. */
export function askNext(id: string | null | undefined, over = false): boolean {
  const c = id ? cardById(getState(), id) : undefined
  if (!c || c.doneAt || c.archivedAt || !show || (!over && skips() >= ENOUGH)) return false
  show(c.id, over); return true
}

export function NextLine() {
  useAppState()
  const [at, setAt] = useState<{ id: string; over: boolean } | null>(null), [v, setV] = useState(''), [bye, setBye] = useState(false)
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), c = cardById(getState(), at?.id)
  const leave = () => { clearTimeout(t.current); setBye(true); setTimeout(() => { setAt(null); setBye(false) }, 260) }
  const wait = () => { clearTimeout(t.current); t.current = setTimeout(() => { setSkips(skips() + 1); leave() }, STAYS) }
  useEffect(() => { show = (id, over) => { setAt({ id, over }); setV(cardById(getState(), id)?.next ?? ''); setBye(false); wait() }; return () => { show = null; clearTimeout(t.current) } }, [])
  if (!at || !c || c.doneAt) return null
  const keep = () => { const line = v.trim(); if (line) { updateCard(c.id, { next: line }); setSkips(0); feel('pen') } else setSkips(skips() + 1); leave() }
  return (
    <form className={'nextline' + (bye ? ' bye' : '')} role="dialog" aria-label={`Where you stopped on ${c.title}`} onSubmit={e => { e.preventDefault(); keep() }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setSkips(skips() + 1); leave() } }}>
      <span className="nl-t">{c.title || 'Untitled'}</span>
      <label><span>Next, I’ll</span><input value={v} maxLength={140} placeholder="…" aria-label="Next, I’ll" autoComplete="off" onFocus={() => clearTimeout(t.current)} onBlur={() => { if (!v.trim()) wait() }} onChange={e => { clearTimeout(t.current); setV(e.target.value) }} /></label>
      {at.over && !v.trim() && <button type="button" className="un-link" onClick={() => { toggleDone(c.id); feel('success'); toast('Done', undo); leave() }}><Icon n="checks" s={14} />It’s done</button>}
      {v.trim() && <button className="un-link"><Icon n="checks" s={14} />Keep</button>}
      <button type="button" className="icon" aria-label="Skip" onClick={() => { setSkips(skips() + 1); leave() }}><Icon n="x" s={14} /></button>
    </form>
  )
}
