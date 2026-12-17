import { useMemo, useRef } from 'react'
import type { Card, ID } from '../lib/types'
import { cardsIn, colsOf, deleteCardForever, deleteSpaceForever, restoreCard, restoreSpace, useAppState } from '../lib/store'
import { Glyph, PAGE_COLOR } from './Glyph'
import { CardRow } from './cards'
import { HoldButton, Icon, lab, ago } from './bits'
import { toast } from './ui'
import { useGlide } from './glide'

export function Section({ title, cards, spaces }: { title: string; cards: Card[]; spaces?: boolean }) {
  const s = useAppState()
  if (!cards.length) return null
  return (
    <section className="sec">
      <h2 data-glide={title}>{title}<span className="c num">{cards.length}</span></h2>
      {cards.map(c => <CardRow key={c.id} c={c} space={spaces && c.spaceId ? s.spaces.find(x => x.id === c.spaceId) : undefined} />)}
    </section>
  )
}

export { Desk } from './desk'

export function ListView({ spaceId }: { spaceId: ID }) {
  const s = useAppState()
  const cols = colsOf(s, spaceId), box = useRef<HTMLDivElement>(null)
  useGlide(box, useMemo(() => new Set(s.cards.filter(c => c.doneAt).map(c => c.id)), [s.cards]))
  return (
    <div className="page glides" ref={box}>
      {cols.map(col => <Section key={col.id} title={col.name} cards={cardsIn(s, col.id)} />)}
      {cols.every(c => !cardsIn(s, c.id).length) && <div className="calm"><p>No cards</p></div>}
    </div>
  )
}

export { Logbook } from './logbook'

export function Drawer() {
  const s = useAppState()
  const cards = s.cards.filter(c => c.archivedAt).sort((a, b) => b.archivedAt! - a.archivedAt!)
  const spaces = s.spaces.filter(x => x.archivedAt)
  const row = (key: string, title: string, sub: string, restore: () => void, del: () => void, color?: number) => (
    <div className="row" key={key} style={{ alignItems: 'center', cursor: 'default' }}>
      {color != null ? <i className="dot" style={{ background: lab(color) }} /> : <Icon n="archive" s={17} />}
      <div className="body"><div className="t">{title}</div><div className="meta">{sub}</div></div>
      <button className="btn" onClick={restore}>Restore</button>
      <HoldButton onDone={del}>Hold to delete</HoldButton>
    </div>
  )
  return (
    <div className="page">
      <h1 className="hello title-ic"><Glyph kind="drawer" color={PAGE_COLOR.drawer} size={40} className="arrive live" />Drawer</h1>
      {spaces.length > 0 && <section className="sec"><h2>Spaces</h2>
        {spaces.map(x => row(x.id, x.name, `Archived ${ago(x.archivedAt!)}`, () => { restoreSpace(x.id); toast(`${x.name} restored`) }, () => { deleteSpaceForever(x.id); toast(`${x.name} deleted`) }, x.color))}
      </section>}
      {cards.length > 0 && <section className="sec"><h2>Cards</h2>
        {cards.map(c => row(c.id, c.title || 'Untitled', `Archived ${ago(c.archivedAt!)}`, () => { restoreCard(c.id); toast('Card restored') }, () => { deleteCardForever(c.id); toast('Card deleted') }))}
      </section>}
      {!cards.length && !spaces.length && <div className="calm"><Icon n="drawer" s={34} /><p>The drawer is empty.</p></div>}
    </div>
  )
}
