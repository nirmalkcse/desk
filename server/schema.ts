/*
 * How the database has grown, one step at a time. Steps run once, in order, and are never edited
 * afterwards: a change is always a new step. Both SQLite and Postgres run the same text.
 */
import type { Db } from './db'

const STEPS: string[] = [
  // 1. Accounts and shared spaces, as they were before there were steps.
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 5, pass TEXT NOT NULL, created BIGINT NOT NULL);
   CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created BIGINT NOT NULL, seen BIGINT NOT NULL);
   CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
   CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, created BIGINT NOT NULL);
   CREATE TABLE IF NOT EXISTS members (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')), joined BIGINT NOT NULL, PRIMARY KEY (space_id, user_id));
   CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
   CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('editor','viewer')), created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created BIGINT NOT NULL, expires BIGINT NOT NULL)`,
  // 2. Organisations, teams, who may do what, and a record of it.
  `CREATE TABLE orgs (id TEXT PRIMARY KEY, name TEXT NOT NULL, created BIGINT NOT NULL, settings TEXT NOT NULL DEFAULT '{}');
   CREATE TABLE org_members (org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('owner','admin','member','guest')), joined BIGINT NOT NULL, PRIMARY KEY (org_id, user_id));
   CREATE INDEX org_members_user ON org_members(user_id);
   CREATE TABLE org_invites (hash TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('admin','member','guest')), email TEXT, created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created BIGINT NOT NULL, expires BIGINT NOT NULL);
   CREATE TABLE teams (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 5, created BIGINT NOT NULL);
   CREATE INDEX teams_org ON teams(org_id);
   CREATE TABLE team_members (team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (team_id, user_id));
   CREATE INDEX team_members_user ON team_members(user_id);
   ALTER TABLE spaces ADD COLUMN org_id TEXT REFERENCES orgs(id) ON DELETE SET NULL;
   ALTER TABLE spaces ADD COLUMN org_role TEXT;
   CREATE INDEX spaces_org ON spaces(org_id);
   CREATE TABLE space_teams (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')), PRIMARY KEY (space_id, team_id));
   CREATE INDEX space_teams_team ON space_teams(team_id);
   CREATE TABLE audit (id TEXT PRIMARY KEY, org_id TEXT, at BIGINT NOT NULL, actor TEXT, actor_name TEXT, action TEXT NOT NULL, target TEXT, detail TEXT NOT NULL DEFAULT '{}', ip TEXT);
   CREATE INDEX audit_org ON audit(org_id, at)`,
  // 3. What's in a shared space, row by row, numbered in the order the server accepted it.
  `ALTER TABLE spaces ADD COLUMN seq BIGINT NOT NULL DEFAULT 0;
   CREATE TABLE space_rows (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, kind TEXT NOT NULL, id TEXT NOT NULL, seq BIGINT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, PRIMARY KEY (space_id, kind, id));
   CREATE INDEX space_rows_seq ON space_rows(space_id, seq);
   CREATE TABLE space_events (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, id TEXT NOT NULL, seq BIGINT NOT NULL, at BIGINT NOT NULL, kind TEXT NOT NULL, card_id TEXT, text TEXT NOT NULL, by_id TEXT, PRIMARY KEY (space_id, id));
   CREATE INDEX space_events_seq ON space_events(space_id, seq);
   CREATE INDEX space_events_card ON space_events(space_id, card_id);
   CREATE TABLE space_ops (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, id TEXT NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (space_id, id))`,
  // 4. Safer ways in: two-step codes, passkeys, other companies' sign-in, links by email.
  `ALTER TABLE users ADD COLUMN verified BIGINT;
   ALTER TABLE users ADD COLUMN totp TEXT;
   ALTER TABLE users ADD COLUMN codes TEXT;
   ALTER TABLE users ADD COLUMN off_at BIGINT;
   ALTER TABLE sessions ADD COLUMN device TEXT;
   ALTER TABLE sessions ADD COLUMN ip TEXT;
   ALTER TABLE sessions ADD COLUMN via TEXT;
   CREATE TABLE passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, counter BIGINT NOT NULL, transports TEXT, name TEXT NOT NULL, created BIGINT NOT NULL, used BIGINT);
   CREATE INDEX passkeys_user ON passkeys(user_id);
   CREATE TABLE identities (provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created BIGINT NOT NULL, PRIMARY KEY (provider, subject));
   CREATE INDEX identities_user ON identities(user_id);
   CREATE TABLE one_time (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT, data TEXT NOT NULL DEFAULT '{}', expires BIGINT NOT NULL)`,
  // 5. The calm inbox, focus, and how much someone's desk holds.
  `CREATE TABLE notices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at BIGINT NOT NULL, show_at BIGINT NOT NULL, seen BIGINT, mailed BIGINT, kind TEXT NOT NULL, by_id TEXT, by_name TEXT, by_color INTEGER, space_id TEXT, card_id TEXT, text TEXT NOT NULL, ref TEXT);
   CREATE INDEX notices_user ON notices(user_id, show_at);
   CREATE TABLE focusing (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, ends BIGINT NOT NULL);
   ALTER TABLE users ADD COLUMN room INTEGER`,
  // 6. Attachments.
  `CREATE TABLE files (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, name TEXT NOT NULL, size BIGINT NOT NULL, type TEXT NOT NULL, hash TEXT NOT NULL, by_id TEXT, at BIGINT NOT NULL);
   CREATE INDEX files_space ON files(space_id)`,
  // 7. Requests from outside.
  `CREATE TABLE asks (hash TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, card_id TEXT NOT NULL, at BIGINT NOT NULL)`,
  // 8. Connected: card numbers, tokens for other tools, messages out, code and calendars in.
  `ALTER TABLE spaces ADD COLUMN next_n INTEGER NOT NULL DEFAULT 0;
   CREATE INDEX space_rows_id ON space_rows(id);
   CREATE TABLE api_keys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, scope TEXT NOT NULL, spaces TEXT, created BIGINT NOT NULL, used BIGINT, expires BIGINT);
   CREATE INDEX api_keys_user ON api_keys(user_id);
   CREATE TABLE hooks (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, kind TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL, events TEXT NOT NULL, by_id TEXT, created BIGINT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, off_at BIGINT);
   CREATE INDEX hooks_space ON hooks(space_id);
   CREATE TABLE deliveries (id TEXT PRIMARY KEY, hook_id TEXT NOT NULL REFERENCES hooks(id) ON DELETE CASCADE, at BIGINT NOT NULL, next_at BIGINT NOT NULL, event TEXT NOT NULL, body TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, done BIGINT, status INTEGER, why TEXT);
   CREATE INDEX deliveries_due ON deliveries(done, next_at);
   CREATE INDEX deliveries_hook ON deliveries(hook_id, at);
   CREATE TABLE gits (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, kind TEXT NOT NULL, secret TEXT NOT NULL, opened TEXT, merged TEXT, by_id TEXT, created BIGINT NOT NULL, heard BIGINT, repo TEXT);
   CREATE INDEX gits_space ON gits(space_id);
   CREATE TABLE feeds (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, space_id TEXT REFERENCES spaces(id) ON DELETE CASCADE, created BIGINT NOT NULL);
   CREATE INDEX feeds_user ON feeds(user_id);
   CREATE TABLE cals (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, url TEXT NOT NULL, at BIGINT, why TEXT, body TEXT);
   CREATE INDEX cals_user ON cals(user_id)`,
  // 9. For companies: their own sign-in and directory, people who comment but don't change, and what's kept on hold.
  `CREATE TABLE members_9 (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL, joined BIGINT NOT NULL, PRIMARY KEY (space_id, user_id));
   INSERT INTO members_9 (space_id, user_id, role, joined) SELECT space_id, user_id, role, joined FROM members;
   DROP TABLE members;
   ALTER TABLE members_9 RENAME TO members;
   CREATE INDEX members_by_user ON members(user_id);
   CREATE TABLE invites_9 (hash TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, role TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created BIGINT NOT NULL, expires BIGINT NOT NULL);
   INSERT INTO invites_9 (hash, space_id, role, created_by, created, expires) SELECT hash, space_id, role, created_by, created, expires FROM invites;
   DROP TABLE invites;
   ALTER TABLE invites_9 RENAME TO invites;
   CREATE TABLE space_teams_9 (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, role TEXT NOT NULL, PRIMARY KEY (space_id, team_id));
   INSERT INTO space_teams_9 (space_id, team_id, role) SELECT space_id, team_id, role FROM space_teams;
   DROP TABLE space_teams;
   ALTER TABLE space_teams_9 RENAME TO space_teams;
   CREATE INDEX space_teams_by_team ON space_teams(team_id);
   CREATE TABLE org_domains (domain TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, token TEXT NOT NULL, verified BIGINT);
   CREATE INDEX org_domains_org ON org_domains(org_id);
   CREATE TABLE org_sso (org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, kind TEXT NOT NULL, issuer TEXT NOT NULL, client TEXT NOT NULL, secret TEXT NOT NULL, entry TEXT NOT NULL, cert TEXT NOT NULL, created BIGINT NOT NULL);
   CREATE TABLE scim_tokens (org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, hash TEXT NOT NULL UNIQUE, created BIGINT NOT NULL, used BIGINT);
   CREATE TABLE scim_ids (org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, external TEXT NOT NULL, PRIMARY KEY (org_id, user_id));
   CREATE TABLE held (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, kind TEXT NOT NULL, id TEXT NOT NULL, at BIGINT NOT NULL, data TEXT NOT NULL);
   CREATE INDEX held_space ON held(space_id)`,
  // 10. How Desk has been doing.
  `CREATE TABLE pulse (day TEXT PRIMARY KEY, first BIGINT NOT NULL, minute BIGINT NOT NULL, up INTEGER NOT NULL, slow INTEGER NOT NULL)`,
  // 11. Private rooms: boxes this server can't open.
  `CREATE TABLE blind_rooms (id TEXT PRIMARY KEY, proof TEXT NOT NULL, at BIGINT NOT NULL, last BIGINT NOT NULL DEFAULT 0);
   CREATE TABLE blind_log (room TEXT NOT NULL REFERENCES blind_rooms(id) ON DELETE CASCADE, seq BIGINT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (room, seq))`,
  // 12. A face for each person, who runs this server, and how it's set up.
  `ALTER TABLE users ADD COLUMN photo TEXT;
   CREATE TABLE server_admins (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, by_id TEXT, at BIGINT NOT NULL);
   CREATE TABLE server_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // 13. Knocks: where to reach people when Desk is closed, and when not to.
  `CREATE TABLE push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, at BIGINT NOT NULL);
   CREATE INDEX push_subs_user ON push_subs(user_id);
   ALTER TABLE users ADD COLUMN knocks TEXT`,
  // 14. Photos and attachments, in the database when Desk runs on Postgres (blobs.ts).
  `CREATE TABLE IF NOT EXISTS blobs (key TEXT PRIMARY KEY, data TEXT NOT NULL)`,
]

/** Bring the database up to date. Safe to run every time, and by several servers at once. */
export async function migrate(db: Db, steps = STEPS) {
  await db.script('CREATE TABLE IF NOT EXISTS desk_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  await db.run("INSERT INTO desk_meta (key, value) VALUES ('step', '0') ON CONFLICT (key) DO NOTHING")
  for (let n = 1; n <= steps.length; n++) await db.tx(async q => {
    const at = await q.get<{ value: string }>(`SELECT value FROM desk_meta WHERE key = 'step'${db.kind === 'postgres' ? ' FOR UPDATE' : ''}`)
    if (Number(at!.value) >= n) return
    for (const s of steps[n - 1].split(/;\s*(?:\n|$)/)) if (s.trim()) await q.run(s)
    await q.run("UPDATE desk_meta SET value = ? WHERE key = 'step'", String(n))
  })
}
