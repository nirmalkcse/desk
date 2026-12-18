import { useMemo, useRef } from 'react'
import { Windowed } from './Windowed'
import type { Card, ID } from '../lib/types'
import { cardById, cardsIn, colsOf, inDrawer, deleteCardForever, deleteSpaceForever, restoreCard, restoreSpace, thingById, useAppState } from '../lib/store'
import { Glyph, PAGE_COLOR } from './Glyph'
import { CardRow } from './cards'
import { HoldButton, Icon, lab, ago, Roll } from './bits'
import { toast } from './ui'
import { useGlide } from './glide'
import { setLook, useLook, useShown } from './look'
import { grouped, isEmpty, sorted } from '../lib/query'
import { membersOf, useSync } from '../lib/sync'
import { Menu } from './ViewBar'
import { Empty } from './States'

export function Section({ title, cards, spaces }: { title: string; cards: Card[]; spaces?: boolean }) {
  const s = useAppState()
  if (!cards.length) return null
  return (
    <section className="sec">
      <h2 data-glide={title}>{title}<span className="c num"><Roll v={cards.length} /></span></h2>
      <Windowed keys={cards.map(c => c.id)} guess={62} scroller="page" row={id => { const c = cardById(s, id) ?? cards.find(x => x.id === id)!; return <CardRow c={c} space={spaces && c.spaceId ? s.spaces.find(x => x.id === c.spaceId) : undefined} /> }} />
    </section>
  )
}

export { Desk } from './desk'

export function ListView({ spaceId }: { spaceId: ID }) {
  const s = useAppState()
  useSync(); const cols = colsOf(s, spaceId), box = useRef<HTMLDivElement>(null), shown = useShown(s, spaceId), look = useLook(spaceId), sp = s.spaces.find(x => x.id === spaceId)
  const parts = useMemo(() => look.group
    ? grouped(cols.flatMap(c => cardsIn(s, c.id)).filter(shown), look.group, { who: id => membersOf(spaceId).find(m => m.id === id)?.name, goal: id => thingById(s, id)?.name, fields: sp?.fields ?? [] }).map(g => ({ ...g, cards: sorted(g.cards, look.sort) }))
    : cols.map(c => ({ id: c.id, name: c.name, cards: sorted(cardsIn(s, c.id).filter(shown), look.sort) })), [s, shown, look.group, look.sort, spaceId]) // eslint-disable-line react-hooks/exhaustive-deps
  useGlide(box, id => !!cardById(s, id)?.doneAt)
  return (
    <div className="page glides" ref={box}>
      {parts.map(g => <Section key={g.id} title={g.name} cards={g.cards} />)}
      {parts.every(g => !g.cards.length) && (isEmpty(look.filter)
        ? <Empty draw={{ icon: 'list' }} says="No cards here yet." action={{ label: 'Add a card', run: () => dispatchEvent(new Event('desk:quickadd')) }} />
        : <Empty draw={{ icon: 'search' }} says="Nothing matches these filters." action={{ label: 'Clear filters', run: () => setLook(spaceId, { filter: {} }) }} />)}
    </div>
  )
}

export { Logbook } from './logbook'

export function Drawer() {
  const s = useAppState()
  const away = inDrawer(s), cards = useMemo(() => [...away].sort((a, b) => b.archivedAt! - a.archivedAt!), [away])
  const spaces = s.spaces.filter(x => x.archivedAt)
  const row = (key: string, title: string, sub: string, restore: () => void, del: () => void, color?: number) => (
    <div className="row drawer-row" key={key} style={{ alignItems: 'center', cursor: 'default' }}>
      {color != null ? <i className="dot" style={{ background: lab(color) }} /> : <Icon n="archive" s={17} />}
      <div className="body"><div className="t">{title}</div><div className="meta">{sub}</div></div>
      <button className="btn" onClick={restore}>Restore</button>
      <Menu name={`More for ${title}`} label={<Icon n="more" s={17} />}>{() => <div className="pick list"><HoldButton onDone={del}>Hold to delete forever</HoldButton></div>}</Menu>
    </div>
  )
  return (
    <div className="page drawer-page">
      <h1 className="hello title-ic"><Glyph kind="drawer" color={PAGE_COLOR.drawer} size={40} className="arrive live" />Drawer</h1>
      {spaces.length > 0 && <section className="sec"><h2>Spaces</h2>
        {spaces.map(x => row(x.id, x.name, `Archived ${ago(x.archivedAt!)}`, () => { restoreSpace(x.id); toast(`${x.name} restored`) }, () => { deleteSpaceForever(x.id); toast(`${x.name} deleted`) }, x.color))}
      </section>}
      {cards.length > 0 && <section className="sec"><h2>Cards</h2>
        <Windowed keys={cards.map(c => c.id)} guess={62} scroller="page" row={id => { const c = cardById(s, id)!; return row(c.id, c.title || 'Untitled', `Archived ${ago(c.archivedAt!)}`, () => { restoreCard(c.id); toast('Card restored') }, () => { deleteCardForever(c.id); toast('Card deleted') }) }} />
      </section>}
      {!cards.length && !spaces.length && <Empty draw={{ page: 'drawer' }} says="Nothing put away. Archived cards and spaces wait here until you bring them back." />}
    </div>
  )
}
