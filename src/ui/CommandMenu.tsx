import { Glyph } from './Glyph'
import { kindOf, type SpaceKind } from '../lib/kinds'
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, getAuth } from '../lib/auth'
import type { State } from '../lib/types'
import { addSpace, cardById, getState, hasSample, liveSpaces, loadSample, removeSample, setPref, undo, redo, useAppState } from '../lib/store'
import { Icon, lab } from './bits'
import { setUI, toast } from './ui'
import { go } from './route'
import { switchTheme } from './daylight'
import { stuckIds, tidyUp } from './notes'
import { getPlaces } from './paper/places'
import { callNow, canShareScreen, loadCall } from '../rooms/callstate'
import { forgiving, recent } from '../lib/recent'

export interface Item { group: string; label: string; icon?: string; color?: number; kind?: SpaceKind; keys?: string[]; sub?: ReactNode; run: () => void }

const match = (label: string, q: string) => {
  const l = label.toLowerCase()
  return q.split(/\s+/).every(w => l.includes(w))
}

/** Every card's title and notes in lower case, worked out once per change to the cards, not once per keystroke. */
const lows = new WeakMap<object, { title: string[]; notes: string[] }>()
function lowered(cards: readonly { title: string; notes: string }[]) {
  let l = lows.get(cards); if (!l) { l = { title: cards.map(c => c.title.toLowerCase()), notes: cards.map(c => (c.notes ?? '').toLowerCase()) }; lows.set(cards, l) }
  return l
}

interface Hit { space: string; kind: string; id: string; card: string | null; title: string; snip: string }
/** What the server finds: comments, documents, and cards in spaces this device hasn't opened. */
function useFar(q: string, close: () => void): Item[] {
  const [hits, setHits] = useState<Hit[]>([])
  useEffect(() => { if (q.trim().length < 2 || !getAuth()) { setHits([]); return } let on = true; const t = setTimeout(() => { api<Hit[]>(`search?q=${encodeURIComponent(q)}`).then(h => { if (on) setHits(h) }, () => {}) }, 160); return () => { on = false; clearTimeout(t) } }, [q])
  const mark = (t: string) => t.split(/[⟦⟧]/).map((x, i) => (i % 2 ? <mark key={i}>{x}</mark> : x)), name = (id: string) => getState().spaces.find(x => x.id === id)?.name ?? ''
  return hits.map(h => ({ group: 'Found inside', label: h.title || (h.kind === 'comment' ? cardById(getState(), h.card)?.title ?? 'A comment' : 'Untitled'), icon: h.kind === 'comment' ? 'chat' : h.kind === 'doc' ? 'note' : h.kind === 'decision' ? 'checks' : 'board', sub: <>{mark(h.snip)} <i>{name(h.space)}</i></>, run: () => { close(); const c = h.kind === 'card' ? h.id : h.card; if (h.kind === 'doc') go(`d-${h.id}`); else if (c && cardById(getState(), c)) setUI({ cmd: false, card: c }); else { setPref('views', { ...getState().prefs.views, ...(h.kind === 'decision' || h.kind === 'goal' ? { [h.space]: 'overview' } : {}) }); go(`s-${h.space}`) } } }))
}

export function CommandMenu() {
  const s = useAppState()
  const [q, setQ] = useState(''), dq = useDeferredValue(q) // typing never waits for the results
  const [sel, setSel] = useState(0)
  const close = () => setUI({ cmd: false })
  const far = useFar(dq, close), items = useMemo(() => { const here = buildItems(s, dq, close), had = new Set(here.map(i => i.label)); const more = far.filter(f => !had.has(f.label)), at = here.findIndex(i => i.group === 'AI assist' || i.label.startsWith('New space')); return at < 0 ? [...here, ...more] : [...here.slice(0, at), ...more, ...here.slice(at)] }, [dq, s, far]) // eslint-disable-line
  const cur = Math.min(sel, items.length - 1)
  let last = ''
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="cmd" role="dialog" aria-label="Command menu">
        <input autoFocus value={q} placeholder="Search" aria-label="Search"
          role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-activedescendant={`cmd-${cur}`}
          onChange={e => { setQ(e.target.value); setSel(0) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((cur + 1) % items.length) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((cur - 1 + items.length) % items.length) }
            // Enter acts on what's typed, even if the list is still catching up with the last key.
            else if (e.key === 'Enter') { e.preventDefault(); (dq === q ? items : buildItems(s, q, close))[dq === q ? cur : 0]?.run() }
            else if (e.key === 'Escape') { e.preventDefault(); close() }
          }} />
        <ul id="cmd-list" role="listbox">
          {items.map((it, i) => {
            const head = it.group !== last ? (last = it.group) : null
            return [
              head && <li key={`g${i}`} className="grp" role="presentation">{head}</li>,
              <li key={i} id={`cmd-${i}`} role="option" aria-selected={i === cur} className={i === cur ? 'on' : ''}
                onMouseMove={() => i !== cur && setSel(i)} onClick={it.run}>
                {it.kind ? <Glyph kind={it.kind} color={lab(it.color ?? 0)} size={22} /> : it.color != null ? <i className="dot" style={{ background: lab(it.color) }} /> : <Icon n={it.icon ?? 'note'} s={17} />}
                <span>{it.label}{it.sub && <small className="cmd-sub">{it.sub}</small>}</span>
                {it.keys && <span className="k">{it.keys.map(k => <kbd key={k}>{k}</kbd>)}</span>}
              </li>,
            ]
          })}
          {!items.length && <li className="none">Nothing found</li>}
        </ul>
      </div>
    </div>
  )
}

/** Everything ⌘K and the dock can find or do for a query, in ranked order. */
export function buildItems(s: State, q: string, close: () => void): Item[] {
    const t = q.trim().toLowerCase()
  const theme = s.prefs.theme, here = liveSpaces(s).find(x => x.id === location.hash.slice(3) && x.shared)
  // The call itself loads only when one of these is used.
  const inCall: Item[] = callNow.state !== 'on' ? [] : [
    { group: 'Call', label: callNow.mic ? 'Mute' : 'Unmute', icon: callNow.mic ? 'micoff' : 'mic', keys: ['M'], run: () => { void loadCall().then(({ call }) => call.setMic(!call.mic)); close() } },
    ...(canShareScreen() ? [{ group: 'Call', label: callNow.sharing ? 'Stop sharing your screen' : 'Share your screen', icon: 'screen', run: () => { close(); if (callNow.sharing) void loadCall().then(({ call }) => call.unshare()); else void import('../rooms/Stage').then(m => m.askShare()) } }] : []),
    { group: 'Call', label: 'Leave the call', icon: 'hang', run: () => { void loadCall().then(({ call }) => call.leave()); close() } },
  ]
  const actions: Item[] = [
    { group: 'Actions', label: 'New card', icon: 'plus', keys: ['N'], run: () => { close(); setTimeout(() => dispatchEvent(new Event('desk:quickadd')), 30) } },
    { group: 'Actions', label: t && !liveSpaces(s).some(x => x.name.toLowerCase() === t) ? `New space “${q.trim()}”` : 'New space', icon: 'space', run: () => {
      const name = q.trim() && t !== 'new space' ? q.trim().replace(/^new space\s*/i, '') : 'New space'
      const id = addSpace(name || 'New space'); go(`s-${id}`); close(); toast(`Space “${name || 'New space'}” created`, undo)
    } },
    ...(stuckIds(s, getPlaces()).length ? [{ group: 'Actions', label: 'Tidy up sticky notes', icon: 'undo', run: () => { close(); setTimeout(tidyUp, 220) } }] : []),
    { group: 'Go to', label: 'My desk', icon: 'desk', keys: ['G', 'D'], run: () => { go('desk'); close() } },
    { group: 'Go to', label: 'Logbook', icon: 'book', keys: ['G', 'L'], run: () => { go('logbook'); close() } },
    { group: 'Go to', label: 'Drawer (archive)', icon: 'drawer', run: () => { go('drawer'); close() } },
    { group: 'Settings', label: theme === 'dark' ? 'Use light theme' : theme === 'light' ? 'Match system theme' : 'Use dark theme', icon: theme === 'dark' ? 'sun' : 'moon', run: () => { close(); switchTheme(theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system') } },
    { group: 'Settings', label: s.prefs.sound ? 'Turn sounds off' : 'Turn sounds on', icon: 'sound', run: () => { setPref('sound', !s.prefs.sound); close(); toast(s.prefs.sound ? 'Sounds off' : 'Sounds on. Gentle ones, promise.') } },
    { group: 'AI assist', label: 'Draft my standup', icon: 'checks', run: () => setUI({ cmd: false, ai: 'standup' }) },
    { group: 'AI assist', label: 'Draft my weekly review', icon: 'book', run: () => setUI({ cmd: false, ai: 'weekly' }) },
    { group: 'AI assist', label: q.trim() ? `Ask Claude: “${q.trim()}”` : 'Ask about my work…', icon: 'search', run: () => setUI({ cmd: false, ai: 'ask', askQ: q.trim() }) },
    hasSample(s)
      ? { group: 'Settings', label: 'Remove sample data', icon: 'trash', run: () => { removeSample(); go('desk'); close(); toast('Sample removed', undo) } }
      : { group: 'Settings', label: 'Load sample workspace', icon: 'board', run: () => { const sp = loadSample(); go(`s-${sp}`); close(); toast('Sample added', undo) } },
    ...(here ? [{ group: 'Settings', label: `Connect ${here.name} to other tools…`, icon: 'space', run: () => { close(); go(`connect-${here.id}`) } }] : []),
    { group: 'Settings', label: 'Import and export…', icon: 'archive', run: () => setUI({ cmd: false, io: true }) },
    { group: 'Settings', label: 'Keyboard shortcuts', icon: 'keys', keys: ['?'], run: () => setUI({ cmd: false, keys: true }) },
    { group: 'Actions', label: 'Undo', icon: 'undo', run: () => { close(); if (!undo()) toast('Nothing to undo') } },
    { group: 'Actions', label: 'Redo', icon: 'undo', run: () => { close(); if (!redo()) toast('Nothing to redo') } },
  ]
  const spaces: Item[] = liveSpaces(s).map(x => ({ group: 'Spaces', label: x.name, color: x.color, kind: kindOf(x), run: () => { go(`s-${x.id}`); close() } }))
  if (!t) {
    // Open on what you touched last.
    const st = getState(), recents: Item[] = recent().flatMap((r): Item[] => {
      if (r.k === 'card') { const c = cardById(st, r.id); return c && !c.archivedAt ? [{ group: 'Recent', label: c.title || 'Untitled', icon: c.doneAt ? 'checks' : 'note', run: () => setUI({ cmd: false, card: c.id }) }] : [] }
      if (r.k === 'space') { const x = liveSpaces(st).find(y => y.id === r.id); return x ? [{ group: 'Recent', label: x.name, color: x.color, kind: kindOf(x), run: () => { go(`s-${x.id}`); close() } }] : [] }
      if (r.k === 'room') { const x = st.rooms.find(y => y.id === r.id); return x ? [{ group: 'Recent', label: x.name, icon: 'sound', run: () => { go(`room-${x.id}`); close() } }] : [] }
      const d = st.things.find(y => y.id === r.id); return d ? [{ group: 'Recent', label: d.name || 'Untitled document', icon: 'note', run: () => { go(`d-${d.id}`); close() } }] : []
    }).slice(0, 5)
    return [...inCall, ...recents, ...actions.slice(0, 5), ...spaces, ...actions.slice(5)]
  }
  // APO-12 finds that very card.
  const k = /^([a-z][a-z0-9]{0,7})-(\d+)$/.exec(t), keyed = k ? new Set(s.spaces.filter(x => x.key?.toLowerCase() === k[1]).map(x => x.id)) : null, isKey = (c: { spaceId: string | null; n?: number }) => !!keyed && c.n === Number(k![2]) && keyed.has(c.spaceId ?? '')
  const all = getState().cards, low = lowered(all), words = t.split(/\s+/).filter(Boolean)
  const hit = (i: number) => words.every(w => low.title[i].includes(w)) || words.every(w => low.notes[i].includes(w))
  const cards: Item[] = all
    .filter((c, i) => !c.archivedAt && (isKey(c) || hit(i)))
    .sort((a, b) => Number(isKey(b)) - Number(isKey(a)) || Number(!!a.doneAt) - Number(!!b.doneAt) || b.updatedAt - a.updatedAt)
    .slice(0, 8)
    .map(c => ({ group: 'Cards', label: c.title || 'Untitled', icon: c.doneAt ? 'checks' : 'note', run: () => { setUI({ cmd: false, card: c.id }) } }))
  const create = actions[1]
  const ask = actions.find(i => i.label.startsWith('Ask Claude'))!
  const rest = [...inCall, ...actions].filter(i => i !== create && i !== ask && match(i.label, t))
  let found = [...spaces.filter(i => match(i.label, t)), ...rest, ...cards]
  // Nothing exact? Forgive one typo per word (only then, so the usual search stays as fast as it was).
  if (!found.length && t.length >= 4) found = [
    ...spaces.filter(i => forgiving(i.label, t)), ...[...inCall, ...actions].filter(i => i !== create && i !== ask && forgiving(i.label, t)),
    ...getState().cards.filter(c => !c.archivedAt && forgiving(c.title, t)).slice(0, 8).map(c => ({ group: 'Cards', label: c.title || 'Untitled', icon: c.doneAt ? 'checks' : 'note', run: () => { setUI({ cmd: false, card: c.id }) } })),
  ]
  // Asking Claude and creating something new are always offered, but never ahead of what already exists.
  return [...found, ask, create]
}
