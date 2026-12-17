// A real Postgres for tests: downloaded by npm, run in a temporary folder, gone afterwards.
import EmbeddedPostgres from 'embedded-postgres'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
export async function realPostgres(port = 54329, flags: string[] = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-pg-')), pg = new EmbeddedPostgres({ databaseDir: path.join(dir, 'db'), user: 'desk', password: 'desk', port, persistent: false, postgresFlags: flags, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} })
  await pg.initialise(); await pg.start(); await pg.createDatabase('desk')
  return { url: `postgres://desk:desk@localhost:${port}/desk`, stop: async () => { await pg.stop().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } }
}
