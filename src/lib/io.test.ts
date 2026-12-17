import { describe, it, expect, beforeEach } from 'vitest'
import * as S from './store'
import { parseCSV, planFromCSV, planFromTrello, toCSV, toICS, backupJSON, isBackup } from './io'

beforeEach(() => S._reset(S.emptyState()))

describe('import and export', () => {
  it('parses CSV with quotes, commas and newlines', () => {
    expect(parseCSV('a,b\n"x, y","he said ""hi""\nthere"\r\n')).toEqual([['a', 'b'], ['x, y', 'he said "hi"\nthere']])
  })
  it('turns a CSV into columns and cards', () => {
    const p = planFromCSV('Task,Status,Due date,Notes\nWrite memo,Doing,2026-12-20,draft\nRead case,To do,,\nOld thing,Done,,', 'Case')
    expect(p.columns).toEqual(['Doing', 'To do', 'Done'])
    expect(p.doneIndex).toBe(2)
    expect(p.cards[0]).toMatchObject({ title: 'Write memo', column: 0, due: '2026-12-20', notes: 'draft' })
    const id = S.importSpace(p.name, p.columns, p.doneIndex, p.cards)
    const st = S.getState()
    expect(st.cards.filter(c => c.spaceId === id)).toHaveLength(3)
    expect(st.cards.find(c => c.title === 'Old thing')!.doneAt).not.toBeNull()
    S.undo()
    expect(S.getState().spaces).toHaveLength(0)
  })
  it('maps a Trello export, skipping archived lists and cards', () => {
    const p = planFromTrello({
      name: 'Capstone', labels: [{ id: 'l1', color: 'green' }],
      lists: [{ id: 'a', name: 'Backlog', pos: 1 }, { id: 'b', name: 'Done', pos: 2 }, { id: 'z', name: 'Old', pos: 3, closed: true }],
      cards: [
        { id: 'c1', name: 'Interview users', idList: 'a', pos: 1, desc: 'five', idLabels: ['l1'], due: '2026-12-22T17:00:00.000Z' },
        { id: 'c2', name: 'Pick topic', idList: 'a', pos: 2, dueComplete: true },
        { id: 'c3', name: 'Gone', idList: 'z', pos: 1 },
      ],
      checklists: [{ idCard: 'c1', checkItems: [{ name: 'Script', state: 'complete' }] }],
    })
    expect(p.columns).toEqual(['Backlog', 'Done'])
    expect(p.cards).toHaveLength(2)
    expect(p.cards[0]).toMatchObject({ title: 'Interview users', labels: [3], checklist: [{ text: 'Script', done: true }] })
    expect(p.cards[1].column).toBe(1)
  })
  it('exports CSV, calendar and a restorable backup', () => {
    const sp = S.addSpace('Fin, Inc')
    S.addCard({ title: 'Model "v2"', spaceId: sp, due: '2026-12-24', time: '09:30' })
    S.addCard({ title: 'Exam', due: '2026-12-31' })
    const csv = toCSV(S.getState())
    expect(csv.split('\r\n')[1]).toBe('"Fin, Inc",To do,"Model ""v2""",2026-12-24,09:30,,,,,')
    const ics = toICS(S.getState())
    expect(ics).toContain('DTSTART:20261224T093000')
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231')
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(isBackup(JSON.parse(backupJSON(S.getState())))).toBe(true)
  })
})
