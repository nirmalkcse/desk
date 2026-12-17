/* Settings, all from the environment. Everything has a safe default, so `npm start` just works. */
import path from 'node:path'

const on = (v: string | undefined) => /^(1|on|true|yes)$/i.test(v ?? '')
/** Everything Desk keeps lives under here. Back this folder up and you've backed up Desk. */
const HOME = path.resolve(process.env.DESK_DATA ?? (process.env.DATA_DIR ? path.dirname(process.env.DATA_DIR) : 'data'))

export const config = {
  port: Number(process.env.PORT ?? 8787),
  home: HOME,
  rooms: path.resolve(process.env.DATA_DIR ?? path.join(HOME, 'rooms')),
  db: path.resolve(process.env.DB_PATH ?? path.join(HOME, 'desk.db')),
  backups: path.resolve(process.env.BACKUP_DIR ?? path.join(HOME, 'backups')),
  /** How many nightly backups to keep. 0 turns them off. */
  keepBackups: Number(process.env.DESK_BACKUPS ?? 14),
  dist: path.resolve('dist'),
  /** Behind how many proxies (nginx, Caddy, a load balancer)? Their X-Forwarded-* headers are only believed if you say so. */
  proxies: Number(process.env.DESK_PROXIES ?? 0),
  /** The address people use, e.g. https://desk.example.com. Used in links and to insist on HTTPS. */
  url: (process.env.DESK_URL ?? '').replace(/\/$/, ''),
  aiOpen: on(process.env.DESK_AI_OPEN),
  livekit: { url: process.env.LIVEKIT_URL ?? '', key: process.env.LIVEKIT_API_KEY ?? '', secret: process.env.LIVEKIT_API_SECRET ?? '' },
  origins: (process.env.DESK_ORIGINS ?? '').split(',').filter(Boolean),
}
