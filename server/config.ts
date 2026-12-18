/* Settings, all from the environment. Everything has a safe default, so `npm start` just works. */
import path from 'node:path'

// A local .env (written by setup.sh, or by hand) is read too; what's already in the environment wins.
// Tests skip it, so a developer's own settings never leak into them.
if (!process.env.VITEST && !process.env.DESK_NO_ENVFILE) { try { process.loadEnvFile(path.resolve('.env')) } catch { /* no .env: fine */ } }

const on = (v: string | undefined) => /^(1|on|true|yes)$/i.test(v ?? '')
export interface Oidc { id: string; name: string; issuer: string; client: string; secret: string }
/** Pure: Google and Microsoft need only an id and a secret; anyone else who speaks OpenID Connect needs an address too. */
export function oidcFromEnv(e: Record<string, string | undefined>): Oidc[] {
  const out: Oidc[] = []
  if (e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET) out.push({ id: 'google', name: 'Google', issuer: 'https://accounts.google.com', client: e.GOOGLE_CLIENT_ID, secret: e.GOOGLE_CLIENT_SECRET })
  if (e.MICROSOFT_CLIENT_ID && e.MICROSOFT_CLIENT_SECRET) out.push({ id: 'microsoft', name: 'Microsoft', issuer: `https://login.microsoftonline.com/${e.MICROSOFT_TENANT ?? 'common'}/v2.0`, client: e.MICROSOFT_CLIENT_ID, secret: e.MICROSOFT_CLIENT_SECRET })
  if (e.OIDC_ISSUER && e.OIDC_CLIENT_ID && e.OIDC_CLIENT_SECRET) out.push({ id: 'company', name: e.OIDC_NAME ?? 'your company', issuer: e.OIDC_ISSUER.replace(/\/$/, ''), client: e.OIDC_CLIENT_ID, secret: e.OIDC_CLIENT_SECRET })
  return out
}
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
  url: (process.env.DESK_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''), // Render says where it is
  /** Who may create an account: anyone ('open'), or only people with an invitation ('invite'). */
  signup: (process.env.DESK_SIGNUP === 'invite' ? 'invite' : 'open') as 'open' | 'invite',
  /** Other places people can sign in with. See sso.ts. */
  oidc: oidcFromEnv(process.env),
  aiOpen: on(process.env.DESK_AI_OPEN),
  /** Open on the front door (sign in or create an account) when you're signed out. DESK_DOOR=off opens straight on your desk. */
  door: process.env.DESK_DOOR !== 'off',
  /** Which address to listen on. The desktop app's built-in server uses 127.0.0.1, so only this computer can reach it. */
  host: process.env.DESK_HOST || undefined,
  /** A private server inside the desktop app: its first account looks after it, with no setup code to find. */
  local: on(process.env.DESK_LOCAL),
  livekit: { url: process.env.LIVEKIT_URL ?? '', key: process.env.LIVEKIT_API_KEY ?? '', secret: process.env.LIVEKIT_API_SECRET ?? '' },
  origins: (process.env.DESK_ORIGINS ?? '').split(',').filter(Boolean),
}
