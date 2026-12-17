# Desk for other tools

Everything here is part of Desk, free, and runs on your own server.

## Getting in

Open your account (bottom right, your picture) › **Scripts and AI helpers** › **Add**. A token can do what you can do, or less: read only, or (through the API) only some spaces. It's shown once and kept only as a fingerprint. Remove it and it stops at once.

```bash
curl https://desk.example.com/api/v1/me -H "Authorization: Bearer desk_…"
```

600 requests a minute for each token. Over that you get `429` and a `Retry-After`. Mistakes come back as `{ "error": "bad-column" }`, with a name that says what was wrong. Something you can't open is `404`, the same as something that isn't there.

## What you can ask

| | |
|---|---|
| `GET /me` | Who the token belongs to |
| `GET /spaces` | Spaces you can open |
| `GET /spaces/{space}` | Columns, fields, goals, people |
| `GET /spaces/{space}/cards` | Cards, newest change first. `column` `assignee` (`me` works) `done` `q` `since` `archived` `limit` (200 at most) `cursor` |
| `POST /spaces/{space}/cards` | Add a card |
| `GET /cards/{card}` | One card and its comments, by id or key (`APO-12`) |
| `PATCH /cards/{card}` | Change it |
| `POST /cards/{card}/comments` | `{ "text": "…" }` |
| `GET /spaces/{space}/documents`, `GET /documents/{id}` | Documents, as Markdown |
| `GET /search?q=` | Cards, comments, documents, decisions |

All under `/api/v1`. The same list for machines is at `/api/v1/openapi.json`, without a token.

A card takes `title` `notes` `due` `start` (`YYYY-MM-DD`) `priority` (`none` `low` `medium` `high` `urgent`) `points` `assignee` (a person's id) `column` (a name or id) `done` `archived` `goal` `waitsFor` (card ids) and `fields` (by field id). Send only what changes.

```bash
curl -X PATCH https://desk.example.com/api/v1/cards/APO-12 \
  -H "Authorization: Bearer desk_…" -H "Content-Type: application/json" \
  -d '{ "column": "In review", "due": "2027-03-04" }'
```

Whatever a script changes appears on everyone's screen at once, and people can undo it like anything else.

## Being told when something happens

In a space: **Share › Connections › Tell people elsewhere › Another tool**. Choose what you want to hear. Each is a `POST`:

```json
{ "event": "card.finished", "space": { "id": "…", "name": "Apollo" }, "by": { "id": "…", "name": "Ada" },
  "card": { "title": "…" }, "column": "Done", "at": "2027-03-04T10:00:00.000Z", "url": "https://…" }
```

Events: `card.created` `card.finished` `card.moved` `card.assigned` `card.changed` `card.removed` `comment.created` `decision.made`.

Answer with any `2xx` within 8 seconds. If you don't, Desk tries again after 10 seconds, a minute, 10 minutes, an hour, 6 hours and 18 hours. `Desk-Delivery` stays the same between tries, so you can ignore one you've already had.

**Check it's really from Desk.** `Desk-Signature` looks like `t=1767225600,v1=9f86d0…`: the HMAC-SHA256, with your signing secret, of the time, a dot, and the body exactly as it came.

```js
const [t, v1] = header.split(',').map(x => x.split('=')[1])
const good = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')
const ok = crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(good)) && Math.abs(Date.now() / 1000 - t) < 300
```

Desk won't call addresses inside a private network, whatever name they go by. If your tools live there, start the server with `DESK_PRIVATE_HOOKS=on`.

## AI helpers (MCP)

Desk speaks the Model Context Protocol at `/mcp`, with the same tokens.

```bash
claude mcp add --transport http desk https://desk.example.com/mcp --header "Authorization: Bearer desk_…"
```

A helper can search, open spaces, read cards and documents. It **can't change your work**. What it suggests, it draws on tracing paper over the board, with its reason, and it stays a drawing until a person presses it down: all of it, one card, or none. A read-only token can't even draw.

Helpers that can only sign in through a browser (OAuth), and can't send a token, won't connect yet.

## GitHub and GitLab

In a space: **Share › Connections › Code**. You paste an address and a secret into the repository's webhook settings; there's no app to install and nothing gets access to your code. From then on a card's key in a branch, commit or pull request shows it on the card. Opening and merging can move the card; you choose where to.

A key in the title or branch moves the card. In the description, only `Closes APO-12` (or fixes, resolves, finishes) does; anything else is just a link.

## Calendars

**Out:** a private address for a space's dates, or for everything given to you, that Google Calendar, Outlook and Apple Calendar can follow. They decide how often to look; Google can take several hours.

**In:** paste a calendar's own private address in your account, and your day shows beside your work. Only you see it. Desk reads it every 15 minutes and never writes to it.
