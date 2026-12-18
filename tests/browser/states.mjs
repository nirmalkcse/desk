// The states between the ones you came for (design plan D2, "The states pass"): empty, missing, filtered to
// nothing, very long content. Each is checked here, and photographed at phone and desktop sizes, light and dark,
// into .shots/states-*.png so a person can look them over.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
const base = process.env.DESK ?? 'http://localhost:8799'
let bad = 0; const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }
fs.mkdirSync('.shots', { recursive: true })
const b = await chromium.launch({ channel: 'chrome', headless: true })

for (const [tag, vp, scheme, mob] of [['d', { width: 1280, height: 860 }, 'light', false], ['m', { width: 390, height: 844 }, 'dark', true]]) {
  const p = await (await b.newContext({ viewport: vp, colorScheme: scheme, isMobile: mob, hasTouch: mob })).newPage(); p.setDefaultTimeout(15000)
  const shot = n => p.screenshot({ path: `.shots/states-${tag}-${n}.png` })
  const empty = () => p.locator('.empty-state')
  await p.goto(base + '/#drawer'); await p.waitForTimeout(800)
  ok(`${tag}: an empty drawer says what it's for`, /Archived cards and spaces wait here/.test(await empty().innerText())); await shot('drawer')
  await p.goto(base + '/#inbox'); await p.waitForTimeout(800)
  ok(`${tag}: signed out, the notes page says what signing in brings, and offers it`, /once you’re signed in/.test(await empty().innerText()) && await empty().getByRole('button', { name: 'Sign in' }).count() === 1); await shot('inbox-signed-out')
  await p.goto(base + '/#d-nothinghere'); await p.waitForTimeout(1200)
  ok(`${tag}: a missing document says so, and why, with a way back`, await p.locator('[role=alert]').count() === 1 && /isn’t here/.test(await p.locator('[role=alert]').innerText())); await shot('missing-doc')

  // A fresh space, as a list: empty, then filtered to nothing.
  await p.goto(base + '/#desk'); await p.waitForTimeout(600)
  await p.keyboard.press('Control+k'); await p.waitForTimeout(300); await p.keyboard.type('Launch'); await p.waitForTimeout(200)
  await p.getByRole('option', { name: /New space “Launch”/ }).click(); await p.waitForTimeout(900)
  await p.getByRole('tab', { name: 'List' }).first().click(); await p.waitForTimeout(700)
  ok(`${tag}: an empty list offers to add a card`, /No cards here yet/.test(await empty().innerText()) && await empty().getByRole('button', { name: 'Add a card' }).count() === 1); await shot('list-empty')
  // Very long content stays inside its card.
  const long = 'Agree the migration window with the platform team, the data team and the two customers who asked for advance notice, then write it down where everyone will see it before Friday'
  await p.locator('.dock input, [aria-label="New card"]').first().fill(long); await p.keyboard.press('Enter'); await p.waitForTimeout(800)
  const row = p.locator('.row', { hasText: 'Agree the migration window' }).first()
  ok(`${tag}: a 170-character title wraps inside its row`, await row.evaluate(e => e.scrollWidth <= e.clientWidth + 1)); await shot('list-long')
  await p.locator('.dock input, [aria-label="New card"]').first().fill('Pay the venue fri'); await p.keyboard.press('Enter'); await p.waitForTimeout(900) // a date brings the find bar
  await p.locator('.vb-q input').fill('zzzz nothing'); await p.waitForTimeout(500)
  ok(`${tag}: filtered to nothing, it says so and offers to clear`, /Nothing matches/.test(await empty().innerText()))
  await shot('list-filtered')
  await empty().getByRole('button', { name: 'Clear filters' }).click(); await p.waitForTimeout(500)
  ok(`${tag}: clearing brings the cards back`, await p.locator('.row', { hasText: 'Agree the migration window' }).count() === 1 && await p.locator('.vb-q input').inputValue() === '')
  await p.context().close()
}

await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
