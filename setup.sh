#!/bin/sh
# Set Desk up on this machine: a few questions, then it's running. Run it again any time; it keeps your answers.
# ./setup.sh            asks, writes .env, and starts Desk
# ./setup.sh --dry-run  only writes .env
set -eu
cd "$(dirname "$0")"
say() { printf '%s\n' "$*"; }
secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
had() { [ -f .env ] && sed -n "s/^$1=//p" .env | head -n 1 || true; }
ask() { # question, earlier answer
  printf '%s%s: ' "$1" "${2:+ [$2]}" >&2; read -r a || a=''; printf '%s' "${a:-$2}"
}
[ "${1:-}" = "--dry-run" ] || command -v docker >/dev/null || { say "Desk runs in Docker. Install it first: https://docs.docker.com/engine/install/"; say "Without Docker: npm ci && npm run build && npm start"; exit 1; }
say "Setting up Desk. Press Enter to keep what's in brackets."
domain=$(ask "Its address, such as desk.example.com (leave empty to use it only on this computer)" "$(had DESK_DOMAIN)")
case "$domain" in *[!A-Za-z0-9.-]*) say "That isn't an address. Just the name, without https://"; exit 1 ;; esac
calls=n; pg=$(had POSTGRES_PASSWORD); profiles=''
if [ -n "$domain" ]; then
  profiles=https
  calls=$(ask "Video calls with more than a few people? Needs calls.$domain to point here too (y/n)" "$([ -n "$(had LIVEKIT_API_SECRET)" ] && echo y || echo n)")
fi
want=$(ask "Use Postgres? Only needed for several servers (y/n)" "$([ -n "$pg" ] && echo y || echo n)")
[ -f .env ] && cp .env ".env.before-$(date +%Y%m%d-%H%M%S)"
# Anything you added to .env yourself is kept.
keep=$([ -f .env ] && grep -vE '^(#.*setup|DESK_DOMAIN|DESK_URL|DESK_PROXIES|COMPOSE_PROFILES|CALLS_SITE|LIVEKIT_URL|LIVEKIT_API_KEY|LIVEKIT_API_SECRET|POSTGRES_PASSWORD|DATABASE_URL)' .env || true)
key=$(had LIVEKIT_API_KEY); sec=$(had LIVEKIT_API_SECRET)
umask 077
{
  say "# Written by setup.sh. Add your own settings below; they're kept."
  if [ -n "$domain" ]; then say "DESK_DOMAIN=$domain"; say "DESK_URL=https://$domain"; say "DESK_PROXIES=1"; fi
  case "$calls" in y*|Y*) profiles="$profiles,calls"; say "CALLS_SITE=calls.$domain"; say "LIVEKIT_URL=wss://calls.$domain"; say "LIVEKIT_API_KEY=${key:-desk}"; say "LIVEKIT_API_SECRET=${sec:-$(secret)}" ;; esac
  case "$want" in y*|Y*) profiles="${profiles:+$profiles,}postgres"; pg=${pg:-$(secret)}; say "POSTGRES_PASSWORD=$pg"; say "DATABASE_URL=postgres://desk:$pg@db:5432/desk" ;; esac
  say "COMPOSE_PROFILES=$profiles"
  [ -z "$keep" ] || say "$keep"
} > .env.new && mv .env.new .env
say "Saved your answers in .env. It holds secrets: keep it to yourself."
[ "${1:-}" = "--dry-run" ] && exit 0
docker compose up -d --build
say; if [ -n "$domain" ]; then say "Desk is starting at https://$domain. The certificate can take a minute the first time."; else say "Desk is starting at http://localhost:8787"; fi
