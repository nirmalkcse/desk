import { expect, it } from 'vitest'
import { questions, standing, type MeetData } from './meet'
const d = (x: Partial<MeetData> = {}): MeetData => ({ at: 1, minutes: 30, qs: { a: { text: 'Ship Friday?', who: ['u1', 'u2'], order: 1 }, b: { text: 'Who tells the client?', who: ['u2'], order: 2 } }, said: {}, settled: {}, ...x })
it('knows who hasn’t answered, and when nobody needs to talk', () => {
  expect(questions(d())[0]).toMatchObject({ waiting: ['u1', 'u2'], agreed: false }); const x = d({ said: { 'a:u1': { text: 'Yes', at: 1 }, 'a:u2': { text: 'Yes', at: 2 }, 'b:u2': { text: 'Hm', at: 3, talk: true } } })
  expect(questions(x).map(q => q.agreed)).toEqual([true, false]); expect(standing(x)).toMatchObject({ left: 2, minutes: 30, ready: 1, done: false })
})
it('gets shorter as things are settled, and then isn’t needed', () => { expect(standing(d({ settled: { a: 'Yes' } }))).toMatchObject({ left: 1, minutes: 15 }); expect(standing(d({ settled: { a: 'Yes', b: 'Ann' } }))).toMatchObject({ done: true, minutes: 0 }); expect(standing(d({ qs: {} }))).toMatchObject({ done: false, minutes: 30 }) })
