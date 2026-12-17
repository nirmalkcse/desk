import { useRef, useState } from 'react'
import { getState, importSpace, restoreBackup, undo } from '../lib/store'
import { backupJSON, isBackup, planFromCSV, planFromTrello, toCSV, toICS, toMarkdown, type Plan } from '../lib/io'
import { planFromTable } from '../lib/importers'
import { feel } from '../lib/feel'
import { todayKey } from '../lib/dates'
import { Icon } from './bits'
import { setUI, toast } from './ui'
import { go } from './route'

function download(name: string, type: string, text: string) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    toast(`Saved ${name}`)
  } catch { toast('Download blocked. Use Copy.') }
}
const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast('Copied') } catch { toast('Couldn’t copy') } }

export function ImportExport() {
  const file = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState(''), [plan, setPlan] = useState<(Plan & { from: string }) | null>(null)
  const bring = () => { if (!plan) return; const id = importSpace(plan.name, plan.columns, plan.doneIndex, plan.cards, plan); close(); go(`s-${id}`); feel('success'); toast(`${plan.cards.length} cards brought in`, undo) }
  const close = () => setUI({ io: false })
  const d = todayKey()
  const EXPORTS: [string, string, string, string, () => string][] = [
    ['Backup', 'Everything, to restore later or move to another device', `desk-backup-${d}.json`, 'application/json', () => backupJSON(getState())],
    ['Spreadsheet', 'Every card as CSV, for Excel or Google Sheets', `desk-cards-${d}.csv`, 'text/csv', () => toCSV(getState())],
    ['Markdown', 'Readable checklists, for notes apps and docs', `desk-${d}.md`, 'text/markdown', () => toMarkdown(getState())],
    ['Calendar', 'Due dates as an .ics file for Google, Apple or Outlook Calendar', `desk-due-${d}.ics`, 'text/calendar', () => toICS(getState())],
  ]
  const onFile = async (f: File) => {
    setMsg('')
    try {
      const text = await f.text()
      const base = f.name.replace(/\.[^.]+$/, '')
      if (/\.json$/i.test(f.name) || /^\s*\{/.test(text)) {
        const j = JSON.parse(text)
        if (isBackup(j)) { restoreBackup(j); close(); toast('Backup restored', undo); return }
        const p = planFromTrello(j)
        setPlan({ ...p, from: 'Trello' }); return
      }
      const p = planFromTable(text, base, planFromCSV)
      if (!p.cards.length) throw new Error('No rows with a title were found.')
      setPlan(p)
    } catch (e) { setMsg(e instanceof Error ? e.message : 'That file couldn’t be read.') }
  }
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="dialog io" role="dialog" aria-label="Import and export">
        <h2>Import and export</h2>
        <h4>Bring work in</h4>
        {plan && <div className="how plan"><p><b>{plan.cards.length} {plan.cards.length === 1 ? 'card' : 'cards'}</b> from {plan.from}{plan.goals?.length ? `, ${plan.goals.length} ${plan.goals.length === 1 ? 'goal' : 'goals'}` : ''}{(() => { const n = plan.cards.reduce((a, c) => a + (c.checklist?.length ?? 0), 0); return n ? `, ${n} ${n === 1 ? 'step' : 'steps'}` : '' })()}. {plan.cards.filter(c => c.column === plan.doneIndex).length} already done.</p>
          <input className="input" value={plan.name} aria-label="Name of the new space" maxLength={60} onChange={e => setPlan({ ...plan, name: e.target.value })} />
          <p className="plan-c">{plan.columns.map(c => <span key={c}>{c}</span>)}</p>{!!plan.fields?.length && <p className="sub">Kept as fields: {plan.fields.join(', ')}.</p>}
          <div className="row-c start"><button className="btn primary" onClick={bring}>Bring it in</button><button className="btn ghost" onClick={() => setPlan(null)}>Not this one</button></div></div>}
        <div className="drop-zone" role="button" tabIndex={0} onClick={() => file.current?.click()} onKeyDown={e => { if (e.key === 'Enter') file.current?.click() }}
          onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add('over') }} onDragLeave={e => e.currentTarget.classList.remove('over')}
          onDrop={e => { e.preventDefault(); e.currentTarget.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) onFile(f) }}>
          <Icon n="inbox" s={22} />
          <span><b>Drop a file or choose one</b><br />From Jira, Asana, Linear, Trello, a spreadsheet, or a Desk backup</span>
        </div>
        <input ref={file} type="file" accept=".json,.csv,text/csv,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }} />
        {msg && <p className="ai-err">{msg}</p>}
        <h4>Take work out</h4>
        {EXPORTS.map(([t, sub, name, type, make]) => (
          <div key={t} className="io-row">
            <span><b>{t}</b><small>{sub}</small></span>
            <button className="btn" onClick={() => download(name, type, make())}>Save</button>
            <button className="btn ghost" onClick={() => copy(make())}>Copy</button>
          </div>
        ))}
        <p className="ai-note">Each import becomes a space</p>
        <div style={{ textAlign: 'right' }}><button className="btn ghost" onClick={close}>Close</button></div>
      </div>
    </div>
  )
}
