/* Attachments on a card: drop them anywhere on it, paste a picture, or choose. Pictures show; the rest are named. */
import { useEffect, useRef, useState } from 'react'
import { addFile, dropFile, fileUrl, saveFile, sizeOf } from '../lib/files'
import { cardById, getState, undo, updateCard } from '../lib/store'
import type { Card, FileRef } from '../lib/types'
import { feel } from '../lib/feel'
import { Icon } from './bits'
import { why } from './signin'
import { toast } from './ui'

const isPic = (f: FileRef) => /^image\/(png|jpe?g|gif|webp|avif|svg)/.test(f.type) && !/svg/.test(f.type)
export function Picture({ f, onClick }: { f: Pick<FileRef, 'id' | 'name' | 'type'>; onClick?: () => void }) {
  const [u, setU] = useState<string | null>(null), [lost, setLost] = useState(false)
  useEffect(() => { let on = true; fileUrl(f.id, f.type).then(x => { if (on) setU(x) }, () => { if (on) setLost(true) }); return () => { on = false } }, [f.id, f.type])
  return lost ? <span className="pic lost">{f.name} isn’t here while you’re offline</span> : <button type="button" className="pic" aria-label={`Open ${f.name}`} onClick={onClick}>{u && <img src={u} alt={f.name} />}</button>
}
export async function attach(card: string, list: File[]) {
  const c = cardById(getState(), card); if (!c?.spaceId || !list.length) return
  for (const f of list.slice(0, 20)) try { const ref = await addFile(c.spaceId, f), now = cardById(getState(), card); if (now) updateCard(card, { files: [...(now.files ?? []), ref] }); feel('drop') } catch (e) { toast(`${f.name}: ${why(e)}`) }
}
export function CardFiles({ c }: { c: Card }) {
  const [big, setBig] = useState<FileRef | null>(null), files = c.files ?? [], pics = files.filter(isPic), rest = files.filter(f => !isPic(f))
  useEffect(() => { if (!big) return; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setBig(null) } }; addEventListener('keydown', esc, true); return () => removeEventListener('keydown', esc, true) }, [big])
  const remove = (f: FileRef) => { updateCard(c.id, { files: files.filter(x => x.id !== f.id) }); toast(`${f.name} removed`, undo); setTimeout(() => { if (!cardById(getState(), c.id)?.files?.some(x => x.id === f.id)) dropFile(f.id) }, 15_000) }
  const X = (f: FileRef) => <button className="icon" aria-label={`Remove ${f.name}`} onClick={() => remove(f)}><Icon n="x" s={13} /></button>
  if (!files.length) return null
  return (
    <div className="files">
      {pics.length > 0 && <div className="pics">{pics.map(f => <span key={f.id} className="picw"><Picture f={f} onClick={() => setBig(f)} />{X(f)}</span>)}</div>}
      {rest.map(f => <div key={f.id} className="file"><Icon n="clip" s={15} /><button onClick={() => void saveFile(f).catch(e => toast(why(e)))}>{f.name}</button><small>{sizeOf(f.size)}</small>{X(f)}</div>)}
      {big && <div className="bigpic" role="dialog" aria-label={big.name} onClick={() => setBig(null)}><Picture f={big} /><button className="btn" onClick={e => { e.stopPropagation(); void saveFile(big) }}>Save</button></div>}
    </div>
  )
}
/** Drop or paste onto the open card. */
export function useDrop(card: string | null) {
  const [over, setOver] = useState(false), n = useRef(0)
  useEffect(() => {
    if (!card) return
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const on: [string, (e: never) => void][] = [['dragenter', (e: DragEvent) => { if (has(e)) { n.current++; setOver(true) } }], ['dragleave', (e: DragEvent) => { if (has(e) && --n.current <= 0) { n.current = 0; setOver(false) } }], ['dragover', (e: DragEvent) => { if (has(e)) e.preventDefault() }],
      ['drop', (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); n.current = 0; setOver(false); void attach(card, [...e.dataTransfer!.files]) }], ['paste', (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.length) { e.preventDefault(); void attach(card, f) } }]]
    on.forEach(([k, f]) => addEventListener(k, f as never)); return () => on.forEach(([k, f]) => removeEventListener(k, f as never))
  }, [card])
  return over
}
