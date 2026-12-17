/* #status: is Desk working, and has it been? For anyone, without signing in. */
import { useEffect, useState } from 'react'
import { api } from '../lib/auth'
import { ago } from './bits'
import { Wordmark } from './Logo'
interface S { ok: boolean; parts: { name: string; ok: boolean; at?: number | null }[]; days: { day: string; up: number | null }[] }
export function StatusPage() {
  const [s, set] = useState<S | null>(null), [down, setDown] = useState(false)
  useEffect(() => { const go = () => void api<S>('status').then(x => { set(x); setDown(false) }, () => setDown(true)); go(); const t = setInterval(go, 30_000); return () => clearInterval(t) }, [])
  const known = s?.days.filter(d => d.up !== null) ?? [], up = known.length ? known.reduce((a, d) => a + d.up!, 0) / known.length : null, good = s?.ok && !down && s.parts.every(p => p.ok), say = (u: number) => `${(Math.floor(u * 10_000) / 100).toString()}%`
  return <div className="gate"><div className="dialog status"><Wordmark height={22} /><h2 role="status">{down ? 'Desk can’t be reached right now' : !s ? 'Looking…' : good ? 'Everything’s working' : 'Something needs a look'}</h2>
    {down && <p className="sub">What you’re working on is safe on your device, and will sync when it’s back.</p>}
    {s && <><ul>{s.parts.map(p => <li key={p.name} className={p.ok && !down ? '' : 'bad'}><span>{p.name}</span><small>{p.ok && !down ? (p.at ? ago(p.at) : 'Fine') : p.at === null ? 'Not yet' : 'Not working'}</small></li>)}</ul>
      <div className="sdays" role="img" aria-label={up === null ? 'No history yet' : `Up ${say(up)} of the last ${known.length} days`}>{s.days.map(d => <i key={d.day} title={d.up === null ? d.day : `${d.day}: ${say(d.up)}`} className={d.up === null ? 'none' : d.up > 0.995 ? '' : d.up > 0.95 ? 'some' : 'much'} />)}</div><p className="sub">{up === null ? 'History starts today.' : `${say(up)} over ${known.length === 1 ? 'today' : `the last ${known.length} days`}`}</p></>}</div></div>
}
