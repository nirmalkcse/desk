import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Card } from '../lib/types'
import { AI_MESSAGE, AiFail, ai, aiName, aiWho, askInput, standupInput, weeklyInput, ASK_LIMIT } from '../lib/ai'
import { addCard, cardById, getState, undo, updateCard, uid, useAppState } from '../lib/store'
import { Icon } from './bits'
import { setUI, toast, useUI } from './ui'

export const Sparkle = () => null
if (typeof window !== 'undefined') setTimeout(() => void aiWho(), 3000)

function useAi<T>() {
  const [st, setSt] = useState<{ busy: boolean; data: T | null; err: string | null }>({ busy: false, data: null, err: null })
  const run = async (p: Promise<T>) => {
    setSt({ busy: true, data: null, err: null })
    try { setSt({ busy: false, data: await p, err: null }) }
    catch (e) { setSt({ busy: false, data: null, err: e instanceof AiFail ? AI_MESSAGE[e.code] : AI_MESSAGE.failed }) }
  }
  return { ...st, run, reset: () => setSt({ busy: false, data: null, err: null }) }
}

const Thinking = () => <div className="ai-load" aria-live="polite"><i /><i /><i /><span>Drafting…</span></div>
const copyText = async (t: string) => { try { await navigator.clipboard.writeText(t); toast('Copied') } catch { toast('Couldn’t copy') } }
const List = ({ title, items }: { title: string; items: string[] }) => items.length ? <><h4>{title}</h4><ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul></> : null

/** In the card panel: split a card into first steps. */
export function Breakdown({ c, auto = false, onDone }: { c: Card; auto?: boolean; onDone?: () => void }) {
  const a = useAi<{ steps: string[] }>()
  const [pick, setPick] = useState<Set<number>>(new Set())
  const go = () => a.run(ai<{ steps: string[] }>('breakdown', `Task: ${c.title}\n${c.notes ? `Notes: ${c.notes.slice(0, 2000)}` : ''}`).then(r => { setPick(new Set(r.steps.map((_, i) => i))); return r }))
  const chosen = () => (a.data?.steps ?? []).filter((_, i) => pick.has(i))
  const startedAuto = useRef(false)
  useEffect(() => { if (auto && !startedAuto.current) { startedAuto.current = true; go() } }, [auto]) // eslint-disable-line
  const reset = () => { a.reset(); onDone?.() }
  if (!a.busy && !a.data && !a.err) return <button className="btn ghost ai-btn" onClick={go} title="Sends this card's title and notes to AI"><Sparkle />Break into steps</button>
  return (
    <div className="ai-card">
      {a.busy && <Thinking />}
      {a.err && <p className="ai-err">{a.err}</p>}
      {a.data && (
        <>
          {a.data.steps.map((s, i) => (
            <label key={i} className="ai-step"><input type="checkbox" checked={pick.has(i)} onChange={() => { const n = new Set(pick); n.has(i) ? n.delete(i) : n.add(i); setPick(n) }} />{s}</label>
          ))}
          <div className="row-c" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
            <button className="btn primary" disabled={!pick.size} onClick={() => { updateCard(c.id, { checklist: [...c.checklist, ...chosen().map(text => ({ id: uid(), text, done: false }))] }); reset(); toast('Added', undo) }}>Add to checklist</button>
            <button className="btn" disabled={!pick.size} onClick={() => { chosen().reverse().forEach(t => addCard({ title: t, spaceId: c.spaceId, columnId: c.columnId })); reset(); toast(`${pick.size} cards added`, undo) }}>Add as cards</button>
            <button className="btn ghost" onClick={reset}>Dismiss</button>
          </div>
        </>
      )}
      {a.err && <button className="btn ghost" onClick={go}>Try again</button>}
      <p className="ai-note">Shares title and notes with {aiName()}</p>
    </div>
  )
}

/** Standup, weekly review and “Ask Desk”, from the command menu. */
export function AiDialog() {
  const ui = useUI()
  const s = useAppState()
  const kind = ui.ai!
  const [q, setQ] = useState(ui.askQ)
  const [meta, setMeta] = useState<{ sent: number; total: number } | null>(null)
  const a = useAi<any>()
  const close = () => setUI({ ai: null, askQ: '' })
  const run = () => {
    if (kind === 'standup') a.run(ai('standup', standupInput(getState())))
    else if (kind === 'weekly') a.run(ai('weekly', weeklyInput(getState())))
    else if (q.trim()) { const x = askInput(getState(), q.trim()); setMeta(x); a.run(ai('ask', x.input)) }
  }
  const title = kind === 'standup' ? 'Standup draft' : kind === 'weekly' ? 'Weekly review' : 'Ask about your work'
  const sent = kind === 'standup' ? 'your activity from the last 36 hours and cards due soon' : kind === 'weekly' ? 'this week’s finished cards, focus time and open cards' : `your question and up to ${ASK_LIMIT} most recently updated cards`
  let body: ReactNode = null, text = ''
  if (a.data && kind === 'standup') {
    const d = a.data as { yesterday: string[]; today: string[]; blockers: string[] }
    body = <><List title="Yesterday" items={d.yesterday} /><List title="Today" items={d.today} /><List title="Blockers" items={d.blockers} /></>
    text = `Yesterday:\n${d.yesterday.map(x => `• ${x}`).join('\n')}\n\nToday:\n${d.today.map(x => `• ${x}`).join('\n')}${d.blockers.length ? `\n\nBlockers:\n${d.blockers.map(x => `• ${x}`).join('\n')}` : ''}`
  } else if (a.data && kind === 'weekly') {
    const d = a.data as { note: string; wins: string[]; slipped: string[]; next: string[] }
    body = <><p>{d.note}</p><List title="Wins" items={d.wins} /><List title="Slipped" items={d.slipped} /><List title="Next week" items={d.next} /></>
    text = `${d.note}\n\nWins:\n${d.wins.map(x => `• ${x}`).join('\n')}\n\nSlipped:\n${d.slipped.map(x => `• ${x}`).join('\n')}\n\nNext week:\n${d.next.map(x => `• ${x}`).join('\n')}`
  } else if (a.data && kind === 'ask') {
    const d = a.data as { answer: string; cardIds: string[] }
    const cards = d.cardIds.map(id => cardById(s, id)).filter(Boolean) as Card[]
    body = <><p>{d.answer}</p>{cards.length > 0 && <><h4>From these cards</h4>{cards.map(c => <button key={c.id} className="ai-ref" onClick={() => setUI({ ai: null, card: c.id })}><Icon n="note" s={14} />{c.title}</button>)}</>}
      {meta && meta.total > meta.sent && <p className="ai-note">Looked at your {meta.sent} most recently updated cards of {meta.total}.</p>}</>
    text = d.answer
  }
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="dialog ai-dialog" role="dialog" aria-label={title}>
        <h2><Sparkle />{title}</h2>
        {kind === 'ask' && (
          <form onSubmit={e => { e.preventDefault(); run() }} className="row-c" style={{ justifyContent: 'stretch', flexWrap: 'nowrap' }}>
            <input className="input" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Ask" aria-label="Your question" />
            <button className="btn primary" disabled={!q.trim() || a.busy}>Ask</button>
          </form>
        )}
        {kind !== 'ask' && !a.data && !a.busy && !a.err && <button className="btn primary" onClick={run}><Sparkle />Draft it</button>}
        {a.busy && <Thinking />}
        {a.err && <><p className="ai-err">{a.err}</p><button className="btn" onClick={run}>Try again</button></>}
        {body && <div className="ai-out">{body}</div>}
        <div className="row-c" style={{ justifyContent: 'space-between', marginTop: 14 }}>
          <p className="ai-note" style={{ margin: 0 }}>Sent to Claude only when you click: {sent}.</p>
          <span style={{ display: 'flex', gap: 6 }}>
            {text && <button className="btn" onClick={() => copyText(text)}>Copy</button>}
            {a.data && kind !== 'ask' && <button className="btn ghost" onClick={run}>Redraft</button>}
            <button className="btn ghost" onClick={close}>Close</button>
          </span>
        </div>
      </div>
    </div>
  )
}

/** In a room: summarize notes and chat into decisions and action items. */
export function Recap({ notes, chat, spaceId, onAppend, onClose }: { notes: string; chat: { name: string; text: string }[]; spaceId: string | null; onAppend: (t: string) => void; onClose: () => void }) {
  const a = useAi<{ summary: string; decisions: string[]; actions: { title: string; owner: string }[] }>()
  const started = useRef(false)
  const go = () => { started.current = true; a.run(ai('recap', `Shared notes:\n${notes || '(empty)'}\n\nChat:\n${chat.map(m => `${m.name}: ${m.text}`).join('\n') || '(empty)'}`)) }
  useEffect(() => { if (!started.current) go() }, []) // eslint-disable-line
  const d = a.data
  const asText = d ? `\n\n— Recap —\n${d.summary}${d.decisions.length ? `\nDecisions:\n${d.decisions.map(x => `• ${x}`).join('\n')}` : ''}${d.actions.length ? `\nActions:\n${d.actions.map(x => `• ${x.title}${x.owner ? ` (${x.owner})` : ''}`).join('\n')}` : ''}` : ''
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="dialog ai-dialog" role="dialog" aria-label="Room recap">
        <h2><Sparkle />Room recap</h2>
        {a.busy && <Thinking />}
        {a.err && <><p className="ai-err">{a.err}</p><button className="btn" onClick={go}>Try again</button></>}
        {d && (
          <div className="ai-out">
            <p>{d.summary}</p>
            <List title="Decisions" items={d.decisions} />
            {d.actions.length > 0 && <><h4>Action items</h4><ul>{d.actions.map((x, i) => <li key={i}>{x.title}{x.owner && <span className="ai-owner"> · {x.owner}</span>}</li>)}</ul></>}
          </div>
        )}
        <div className="row-c" style={{ justifyContent: 'space-between', marginTop: 14 }}>
          <p className="ai-note" style={{ margin: 0 }}>Shares notes and recent chat with Claude</p>
          <span style={{ display: 'flex', gap: 6 }}>
            {d && d.actions.length > 0 && <button className="btn" onClick={() => { d.actions.slice().reverse().forEach(x => addCard({ title: x.owner ? `${x.title} (${x.owner})` : x.title, spaceId })); toast(`${d.actions.length} action ${d.actions.length === 1 ? 'card' : 'cards'} added`, undo) }}>Add actions as cards</button>}
            {d && <button className="btn primary" onClick={() => { onAppend(asText); onClose(); toast('Recap added') }}>Add to notes</button>}
            <button className="btn ghost" onClick={onClose}>Close</button>
          </span>
        </div>
      </div>
    </div>
  )
}
