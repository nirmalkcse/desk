/* Joining a space to everything else: rules, code, chat, calendars. Plain sentences, and what to do next right where you need it. */
import { useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, getAuth } from '../lib/auth'
import { ready, recipeOf, RECIPES, type Recipe } from '../lib/recipes'
import { addThing, colsOf, deleteThing, patchSpace, thingsOf, undo, updateThing, useAppState } from '../lib/store'
import { canEdit, membersOf, roleOf, useSync } from '../lib/sync'
import type { ID, Thing } from '../lib/types'
import { feel, SWITCH } from '../lib/feel'
import { ago, Icon } from './bits'
import { go } from './route'
import { why } from './signin'
import { toast } from './ui'

export const copy = (t: string, what = 'Copied') => void navigator.clipboard.writeText(t).then(() => { feel('tap'); toast(what) }, () => toast('Couldn’t copy'))
const say: Record<string, string> = { 'bad-address': 'That doesn’t look like a web address.', 'nothing-to-tell': 'Choose at least one thing to tell them.', 'too-many': 'That’s as many as a space can have.' }
export const oops = (e: unknown) => toast((e instanceof ApiError && say[e.code]) || why(e))
export const CopyField = ({ label, value, secret }: { label: string; value: string; secret?: boolean }) => <label className="cfield"><span>{label}</span><div><input className="input" readOnly value={value} type={secret ? 'password' : 'text'} autoComplete="off" onFocus={e => e.target.select()} /><button type="button" className="btn" onClick={() => copy(value)}>Copy</button></div></label>

// ---------- when this, do that ----------

function Sentence({ r, t, spaceId, set }: { r: Recipe; t: Thing; spaceId: ID; set: (p: object) => void }) {
  const s = useAppState(), cols = colsOf(s, spaceId), people = membersOf(spaceId)
  return <span className="rule-s">{r.says.map((x, i) => typeof x === 'string' ? <span key={i}>{x} </span> : x.blank === 'days' ? <input key={i} type="number" min={0} max={365} aria-label="Days" value={t.data.days ?? ''} onChange={e => set({ days: e.target.value === '' ? null : Math.max(0, Math.min(365, Math.floor(Number(e.target.value)))) })} /> : <select key={i} aria-label={x.blank === 'person' ? 'Person' : 'Column'} className={t.data[x.blank] ? '' : 'empty'} value={t.data[x.blank] ?? ''} onChange={e => { set({ [x.blank]: e.target.value || null }); feel('tap') }}><option value="">{x.blank === 'person' ? 'someone' : 'a column'}</option>{x.blank === 'person' ? people.map(p => <option key={p.id} value={p.id}>{p.name}</option>) : cols.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>)}</span>
}
function Rules({ spaceId, can }: { spaceId: ID; can: boolean }) {
  const s = useAppState(), list = thingsOf(s, spaceId, 'rule'), [add, setAdd] = useState(false)
  return <section className="sec"><h2>When this, do that{list.length > 0 && <span className="c num">{list.length}</span>}{can && <button className="sec-act" aria-expanded={add} onClick={() => setAdd(!add)}>{add ? 'Done' : 'Add one'}</button>}</h2>
    {!list.length && !add && <p className="sub">Let Desk do the small things: give work to someone when it reaches them, ask for a yes, tidy what’s finished.</p>}
    <ul className="rules-l">{list.map(t => { const r = recipeOf(t); return r && <li key={t.id} className={ready(t) ? '' : 'rest'}><Sentence r={r} t={t} spaceId={spaceId} set={p => updateThing(t.id, { data: p })} />{can && <><label className="set fopen"><input type="checkbox" role="switch" {...SWITCH} aria-label="On" checked={!!t.data.on} onChange={e => { updateThing(t.id, { data: { on: e.target.checked } }); feel('tap') }} /></label><button className="icon" aria-label="Remove" onClick={() => { deleteThing(t.id); toast('Removed', undo) }}><Icon n="x" s={14} /></button></>}{t.data.on && !ready(t) && <small>Fill in the blanks and it starts.</small>}</li> })}</ul>
    {add && <div className="pick list rule-new">{RECIPES.map(r => <button key={r.id} onClick={() => { addThing('rule', spaceId, '', { recipe: r.id, on: true, ...(r.says.some(x => typeof x !== 'string' && x.blank === 'days') ? { days: r.id === 'done-drawer' ? 14 : 3 } : {}) }, getAuth()?.user.id); setAdd(false); feel('tap') }}>{r.says.map(x => (typeof x === 'string' ? x : { column: '…', to: '…', person: '…', days: 'n' }[x.blank])).join(' ')}</button>)}</div>}
  </section>
}

// ---------- code ----------

interface Git { id: string; kind: 'github' | 'gitlab'; opened: string | null; merged: string | null; heard: number | null; repo: string | null }
const NAME = { github: 'GitHub', gitlab: 'GitLab' }
function Code({ spaceId, owner, at }: { spaceId: ID; owner: boolean; at: string }) {
  const s = useAppState(), sp = s.spaces.find(x => x.id === spaceId)!, cols = colsOf(s, spaceId), [list, setList] = useState<Git[]>([]), [made, setMade] = useState<{ id: string; secret: string; kind: 'github' | 'gitlab' } | null>(null)
  const load = () => void api<Git[]>(`spaces/${spaceId}/code`).then(setList, () => {}); useEffect(load, [spaceId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!made) return; const t = setInterval(load, 4000); return () => clearInterval(t) }, [made]) // eslint-disable-line react-hooks/exhaustive-deps
  const begin = (kind: 'github' | 'gitlab') => void api<{ id: string; secret: string }>(`spaces/${spaceId}/code`, 'POST', { kind }).then(r => { setMade({ ...r, kind }); load(); feel('tap') }, oops), key = sp.key ?? 'DESK'
  const pick = (g: Git, f: 'opened' | 'merged') => <select aria-label={`Column when ${f}`} value={g[f] ?? ''} disabled={!owner} onChange={e => { const v = e.target.value || null; setList(list.map(x => (x === g ? { ...g, [f]: v } : x))); void api(`spaces/${spaceId}/code/${g.id}`, 'PATCH', { [f]: v }).catch(oops) }}><option value="">stays where it is</option>{cols.map(c => <option key={c.id} value={c.id}>moves to {c.name}</option>)}</select>
  return <section className="sec"><h2>Code</h2>
    <p className="sub">Mention a card’s key (<b className="num">{key}-12</b>) in a branch, commit or pull request, and it shows on the card.</p>
    {list.map(g => <article key={g.id} className="conn"><header><b>{NAME[g.kind]}</b><small>{g.heard ? `${g.repo ?? 'Connected'} · heard ${ago(g.heard)}` : 'Waiting for the first message'}</small>{owner && <button className="icon" aria-label={`Disconnect ${NAME[g.kind]}`} onClick={() => void api(`spaces/${spaceId}/code/${g.id}`, 'DELETE').then(() => { if (made?.id === g.id) setMade(null); load(); toast('Disconnected') }, oops)}><Icon n="x" s={14} /></button>}</header>
      {made?.id === g.id && !g.heard && <div className="how"><CopyField label={made.kind === 'github' ? 'Payload URL' : 'URL'} value={`${at}/api/in/${made.id}`} /><CopyField label={made.kind === 'github' ? 'Secret' : 'Secret token'} value={made.secret} secret /><p>{made.kind === 'github' ? <>On GitHub, open the repository’s <b>Settings › Webhooks › Add webhook</b>. Paste both, set the content type to <b>application/json</b>, and choose <b>Pull requests</b> and <b>Pushes</b>.</> : <>On GitLab, open the project’s <b>Settings › Webhooks</b>. Paste both, and tick <b>Push events</b> and <b>Merge request events</b>.</>} The secret is only shown now.</p></div>}
      <p className="conn-m">When a pull request opens, the card {pick(g, 'opened')}. When it’s merged, it {pick(g, 'merged')}.</p></article>)}
    {owner && <div className="row-c start"><button className="btn" onClick={() => begin('github')}>Connect GitHub</button><button className="btn" onClick={() => begin('gitlab')}>Connect GitLab</button><label className="keyed sub">Card keys start with <input className="input num" defaultValue={key} key={key} maxLength={8} aria-label="Card key" onBlur={e => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (/^[A-Z]/.test(v) && v !== key) { patchSpace(spaceId, { key: v }); toast('Key changed', undo) } else e.target.value = key }} /></label></div>}
  </section>
}

// ---------- chat and other tools ----------

interface Hook { id: string; kind: 'slack' | 'teams' | 'json'; url: string; events: string[]; off: boolean; recent: { at: number; event: string; status: number; why: string | null; done: number | null }[] }
const TELL: [string, string][] = [['card.finished', 'Finished'], ['card.created', 'Added'], ['card.moved', 'Moved'], ['card.assigned', 'Given to someone'], ['comment.created', 'Comments'], ['decision.made', 'Decisions']], TO = { slack: 'Slack', teams: 'Teams', json: 'Another tool' }
const HOW: Record<Hook['kind'], ReactNode> = { slack: <>In Slack, make an <b>Incoming Webhook</b> for the channel and paste its address.</>, teams: <>In Teams, open the channel’s <b>Workflows</b>, choose <b>Post to a channel when a webhook request is received</b>, and paste its address.</>, json: <>Desk sends each change as signed JSON, and tries again for a day if nobody answers. See <b>docs/api.md</b>.</> }
function Tell({ spaceId }: { spaceId: ID }) {
  const [list, setList] = useState<Hook[]>([]), [kind, setKind] = useState<Hook['kind'] | null>(null), [url, setUrl] = useState(''), [ev, setEv] = useState(['card.finished', 'decision.made']), [secret, setSecret] = useState('')
  const load = () => void api<Hook[]>(`spaces/${spaceId}/hooks`).then(setList, () => {}); useEffect(load, [spaceId]) // eslint-disable-line react-hooks/exhaustive-deps
  const test = (h: Hook) => void api<{ ok: boolean; status?: number; why?: string }>(`spaces/${spaceId}/hooks/${h.id}/test`, 'POST').then(r => { toast(r.ok ? 'It arrived' : `It didn’t arrive: ${r.why ?? `they answered ${r.status}`}`); load() }, oops)
  return <section className="sec"><h2>Tell people elsewhere</h2>
    {!list.length && !kind && <p className="sub">Post to a channel when work finishes or something’s decided.</p>}
    {list.map(h => { const last = h.recent.find(r => r.done || r.why); return <article key={h.id} className="conn"><header><b>{TO[h.kind]}</b><small>{h.off ? 'Stopped: nobody was answering. Send a test to start again' : last?.why ? `Last one didn’t arrive: ${last.why}` : h.events.map(e => TELL.find(t => t[0] === e)?.[1].toLowerCase()).filter(Boolean).join(', ')}</small><button className="btn ghost" onClick={() => test(h)}>Test</button><button className="icon" aria-label={`Remove ${TO[h.kind]}`} onClick={() => void api(`spaces/${spaceId}/hooks/${h.id}`, 'DELETE').then(load, oops)}><Icon n="x" s={14} /></button></header></article> })}
    {secret && <div className="how"><CopyField label="Signing secret" value={secret} secret /><p>Use it to check messages really come from here. It’s only shown now.</p></div>}
    {kind ? <form className="how" onSubmit={e => { e.preventDefault(); void api<{ secret: string }>(`spaces/${spaceId}/hooks`, 'POST', { kind, url: url.trim(), events: ev }).then(r => { setSecret(kind === 'json' ? r.secret : ''); setKind(null); setUrl(''); load(); feel('success') }, oops) }}><p>{HOW[kind]}</p><input className="input" autoFocus type="url" required placeholder="https://" aria-label="Address" value={url} onChange={e => setUrl(e.target.value)} /><div className="chips">{TELL.map(([k, l]) => <button type="button" key={k} aria-pressed={ev.includes(k)} className={ev.includes(k) ? 'on' : ''} onClick={() => { setEv(ev.includes(k) ? ev.filter(x => x !== k) : [...ev, k]); feel('tap') }}>{l}</button>)}</div><div className="row-c start"><button className="btn primary">Connect</button><button type="button" className="btn ghost" onClick={() => setKind(null)}>Cancel</button></div></form>
      : <div className="row-c start">{(['slack', 'teams', 'json'] as const).map(k => <button key={k} className="btn" onClick={() => { setKind(k); setSecret('') }}>{TO[k]}</button>)}</div>}
  </section>
}

/** A private address for calendars to follow: one space, or everything that's yours. */
export function Follow({ space, at }: { space?: ID; at: string }) {
  const [url, setUrl] = useState(''), [on, setOn] = useState(false); useEffect(() => { void api<{ space: string | null }[]>('me/feeds').then(l => setOn(l.some(f => f.space === (space ?? null))), () => {}) }, [space])
  const make = () => void api<{ path: string }>('me/feeds', 'POST', { space }).then(r => { setUrl(`${at}/api/${r.path}`); setOn(true); feel('success') }, oops)
  return url ? <div className="how"><CopyField label="Address" value={url} /><p>In Google Calendar choose <b>Other calendars › From URL</b>, in Outlook <b>Add calendar › Subscribe from web</b>, in Apple Calendar <b>File › New Calendar Subscription</b>. Anyone with this address can see these dates, so keep it to yourself. It’s only shown now.</p><a className="btn" href={url.replace(/^https?:/, 'webcal:')}>Open in my calendar</a></div>
    : <div className="row-c start"><button className="btn" onClick={make}>{on ? 'Make a new address' : 'Get an address'}</button>{on && <><span className="sub">A new one stops the old one working.</span><button className="un-link quiet" onClick={() => void api(`me/feeds${space ? `?space=${space}` : ''}`, 'DELETE').then(() => { setOn(false); toast('Stopped') }, oops)}>Stop sharing dates</button></>}</div>
}

export function ConnectPage({ id }: { id: ID }) {
  useSync(); const s = useAppState(), sp = s.spaces.find(x => x.id === id), role = roleOf(id), at = location.origin + location.pathname.replace(/\/$/, '')
  if (!sp) return null
  if (!sp.shared) return <div className="page"><h1>{sp.name}</h1><p className="sub">Share this space first. Connections run on the Desk server, so they work while your laptop’s shut.</p></div>
  return <div className="page connect"><header><button className="un-link quiet" onClick={() => go(`s-${id}`)}>‹ {sp.name}</button><h1>Connections</h1></header>
    <Rules spaceId={id} can={canEdit(id)} />{canEdit(id) && <Code spaceId={id} owner={role === 'owner'} at={at} />}{role === 'owner' && <Tell spaceId={id} />}
    <section className="sec"><h2>Calendar</h2><p className="sub">See this space’s dates and meetings in the calendar you already use.</p><Follow space={id} at={at} /></section></div>
}
