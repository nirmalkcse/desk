/*
 * How two browsers find each other for a direct call.
 * STUN is enough on most home and campus networks. Strict firewalls need a TURN relay:
 *   TURN_URL=turn:turn.example.com:3478  TURN_SECRET=<coturn static-auth-secret>
 * Passwords are made per call and expire, so the secret never leaves the server.
 */
import crypto from 'node:crypto'

export interface IceServer { urls: string[]; username?: string; credential?: string }
const list = (v?: string) => (v ?? '').split(',').map(x => x.trim()).filter(Boolean)

export function iceServers(env: Record<string, string | undefined> = process.env, now = Date.now()): IceServer[] {
  const stun = env.STUN_URL === 'off' ? [] : list(env.STUN_URL ?? 'stun:stun.cloudflare.com:3478')
  const turn = list(env.TURN_URL)
  const out: IceServer[] = stun.length ? [{ urls: stun }] : []
  if (turn.length && env.TURN_SECRET) {
    const username = `${Math.floor(now / 1000) + 6 * 3600}:desk`
    out.push({ urls: turn, username, credential: crypto.createHmac('sha1', env.TURN_SECRET).update(username).digest('base64') })
  }
  return out
}
