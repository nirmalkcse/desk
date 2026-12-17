import { describe, expect, it } from 'vitest'
import { planFromCSV, planFromTrello } from './io'
import { fromJira, planFromTable, priorityOf } from './importers'
import { cardsOf, getState, importSpace, thingsOf } from './store'

const JIRA = `Summary,Issue key,Issue id,Issue Type,Status,Project key,Project name,Priority,Assignee,Reporter,Created,Resolved,Due Date,Description,Labels,Labels,Sprint,Sprint,Custom field (Story Points),Inward issue link (Blocks),Comment,Comment,Parent,Status Category
Payments,SHOP-1,10001,Epic,In Progress,SHOP,Shop,High,,Ada,01/Mar/26 9:00 AM,,30/Jun/26 12:00 AM,"h2. Why
*Money* should arrive",,,,,,,,,,In Progress
Apple Pay,SHOP-2,10002,Story,In Review,SHOP,Shop,Highest,Ben Ruiz,Ada,02/Mar/26 9:00 AM,,12/May/26 12:00 AM,"See [the docs|https://example.com] and {code}x=1{code}",ios,web,Sprint 4,Sprint 5,5,SHOP-4,"03/Mar/26 10:00 AM;ada;Can we, please?","04/Mar/26 10:00 AM;ben;Yes",10001,In Progress
Check the certificate,SHOP-3,10003,Sub-task,Done,SHOP,Shop,Medium,,Ada,02/Mar/26 9:00 AM,05/Mar/26 9:00 AM,,,,,,,,,,,10002,Done
Bank contract,SHOP-4,10004,Task,Done,SHOP,Shop,Low,Cleo,Ada,02/Mar/26 9:00 AM,06/Mar/26 9:00 AM,,Signed,,,,,,,,,,Done
Old idea,SHOP-5,10005,Task,Backlog,SHOP,Shop,Medium,,Ada,02/Mar/26 9:00 AM,,,,,,,,,,,,,To Do
`
const ASANA = `Task ID,Created At,Completed At,Last Modified,Name,Section/Column,Assignee,Assignee Email,Start Date,Due Date,Tags,Notes,Projects,Parent task,Blocked By (Dependencies),Blocking (Dependencies),Budget
1,2026-03-01,,2026-03-02,Write the brief,Doing,Ada,ada@x.co,2026-03-05,2026-03-09,client,"Line one
line two",Launch,,,,400
2,2026-03-01,2026-03-08,2026-03-08,Pick a venue,Doing,,,,,,,Launch,,,Write the brief,
3,2026-03-01,,2026-03-01,Ask Sam,,,,,,,,Launch,Write the brief,,,
`
const LINEAR = `"ID","Team","Title","Description","Status","Estimate","Priority","Project ID","Project","Creator","Assignee","Labels","Cycle Number","Cycle Name","Cycle Start","Cycle End","Created","Updated","Started","Triaged","Completed","Canceled","Archived","Due Date","Parent issue"
"ENG-1","Eng","Faster search","It's slow","In Progress","3","Urgent","p1","Speed","a@x.co","b@x.co","Perf","4","Cycle 4","","","2026-03-01T10:00:00Z","","","","","","","2026-04-01",""
"ENG-2","Eng","Drop the old index","","Canceled","","No priority","p1","Speed","a@x.co","","","","","","","2026-03-01T10:00:00Z","","","","","2026-03-03T10:00:00Z","","",""
`
const read = (t: string) => planFromTable(t, 'Test', planFromCSV), by = (p: ReturnType<typeof read>, t: string) => p.cards.find(c => c.title === t)!
describe('moving in', () => {
  it('from Jira, with nothing missing', () => {
    const p = read(JIRA); expect(p.from).toBe('Jira'); expect(p.columns).toEqual(['Backlog', 'In Review', 'Done']); expect(p.goals).toEqual([{ name: 'Payments', why: '## Why\n**Money** should arrive', due: '2026-06-30' }])
    const a = by(p, 'Apple Pay'); expect(a).toMatchObject({ priority: 4, points: 5, due: '2026-05-12', goal: 0, waits: ['SHOP-4'], checklist: [{ text: 'Check the certificate', done: true }] }); expect(a.notes).toContain('[the docs](https://example.com)'); expect(a.notes).toContain('**ada**, 03/Mar/26 10:00 AM\nCan we, please?'); expect(a.fields).toMatchObject({ Assignee: 'Ben Ruiz', Reporter: 'Ada', Labels: 'ios, web', Sprint: 'Sprint 4, Sprint 5', 'Jira key': 'SHOP-2', Type: 'Story' })
    expect(p.cards).toHaveLength(3); expect(by(p, 'Bank contract')).toMatchObject({ column: 2 }); expect(new Date(by(p, 'Bank contract').doneAt!).getDate()).toBe(6)
    const id = importSpace(p.name, p.columns, p.doneIndex, p.cards, p), cards = cardsOf(getState(), id), apple = cards.find(c => c.title === 'Apple Pay')!; expect(apple.blockedBy).toEqual([cards.find(c => c.title === 'Bank contract')!.id]); expect(apple.goalId).toBe(thingsOf(getState(), id, 'goal')[0].id); const f = getState().spaces.find(x => x.id === id)!.fields!.find(x => x.name === 'Assignee')!; expect(apple[`f:${f.id}`]).toBe('Ben Ruiz')
  })
  it('from Asana, sections and own fields and who’s waiting', () => {
    const p = read(ASANA), a = by(p, 'Write the brief'); expect(p.from).toBe('Asana'); expect(a).toMatchObject({ start: '2026-03-05', due: '2026-03-09', waits: ['2'], checklist: [{ text: 'Ask Sam', done: false }] }); expect(a.fields).toMatchObject({ Budget: '400', Assignee: 'Ada', Labels: 'client' }); expect(p.columns[by(p, 'Pick a venue').column]).toBe('Done'); expect(a.fields).not.toHaveProperty('Last Modified')
  })
  it('from Linear, projects as goals', () => { const p = read(LINEAR); expect(p.from).toBe('Linear'); expect(p.goals![0].name).toBe('Speed'); expect(by(p, 'Faster search')).toMatchObject({ points: 3, priority: 4, goal: 0, due: '2026-04-01' }); expect(by(p, 'Faster search').fields).toMatchObject({ 'Cycle Name': 'Cycle 4', 'Linear key': 'ENG-1' }); expect(p.columns[p.doneIndex]).toBe('Done'); expect(by(p, 'Drop the old index')).toMatchObject({ column: p.doneIndex, fields: { 'Closed as': 'Canceled' } }) })
  it('from Trello, with people, comments, links and fields', () => {
    const p = planFromTrello({ name: 'B', lists: [{ id: 'l', name: 'Doing', pos: 1 }], members: [{ id: 'm', fullName: 'Ada' }], customFields: [{ id: 'f', name: 'Size', options: [{ id: 'o', value: { text: 'Big' } }] }], labels: [], checklists: [], actions: [{ type: 'commentCard', date: '2026-03-01T1', memberCreator: { fullName: 'Ben' }, data: { card: { id: '65f000000000000000000001' }, text: 'Nice' } }], cards: [{ id: '65f000000000000000000001', name: 'X', desc: 'D', idList: 'l', pos: 1, idMembers: ['m'], labels: [{ name: 'Web' }], customFieldItems: [{ idCustomField: 'f', idValue: 'o' }], attachments: [{ url: 'https://a.b/c', name: 'c' }, { url: 'javascript:alert(1)' }] }] })
    expect(p.cards[0].fields).toEqual({ Assignee: 'Ada', Size: 'Big', Labels: 'Web' }); expect(p.cards[0].notes).toBe('D\n\n[c](https://a.b/c)\n\n## Comments\n\n**Ben**, 2026-03-01\nNice')
  })
  it('a plain spreadsheet still works', () => { expect(read('Task,Status\nBuy milk,Done\n').cards[0]).toMatchObject({ title: 'Buy milk' }) })
  it('reads priorities and Jira’s marks', () => { expect(['Highest', 'P1', 'Medium', 'trivial', 'No priority', ''].map(priorityOf)).toEqual([4, 3, 2, 1, 0, 0]); expect(fromJira('* one\n** two\n[~ben] 2*3*4')).toBe('- one\n  - two\n@ben 2*3*4') })
})
