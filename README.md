<picture><source media="(prefers-color-scheme: dark)" srcset="brand/wordmark-on-dark.svg"><img src="brand/wordmark.svg" alt="Desk" height="56"></picture>

A calm task tracker: a personal desk, project spaces with boards and lists, and (next phase) live rooms.
Built from the product plan. **Phase 1** (the desk), **Phase 2** (live rooms), **Phase 3** (agile toolkit, more views, whiteboard) **Phase 4** (desktop apps, AI assist, import and export) and **shared spaces with accounts** are done.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (parser, store)
npm run build      # typecheck + production build in dist/
```

### Rooms (Phase 2) need the server

```bash
npm run server     # Desk server on :8787 (rooms, calls, clock); Vite proxies to it
```

Calls need nothing else. Up to 8 people connect browser to browser; the server only introduces them.

| Setting | When you need it |
| --- | --- |
| `TURN_URL`, `TURN_SECRET` | Some people can't connect (strict office or campus firewalls). Run [coturn](https://github.com/coturn/coturn) with `use-auth-secret`; Desk makes passwords that expire after 6 hours. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Bigger calls, or many cameras. Calls then go through LiveKit. `docker compose up` runs both in dev mode. |
| `STUN_URL` | Use your own STUN server instead of Cloudflare's, or `off` for a local network only. |

Browsers allow microphones and screen sharing only on `https://` or `localhost`, so put a deployed server behind HTTPS.

## Run it for other people

Free, on any computer or small server you have:

```bash
./setup.sh                       # asks a few questions, then it's running (needs Docker)
npm ci && npm run build && npm start     # or without Docker
```

`setup.sh` can give it a real address with automatic HTTPS, turn on big video calls, and use Postgres. Run it again to change
your answers; the old ones are kept beside it.

Everything Desk keeps is in **one folder** (`/data` in the container, `data/` otherwise): accounts, rooms, files and backups.
Every change is saved within a quarter of a second. A backup is made every night and the last 14 are kept.

```bash
npm run backup                   # one now
npm run restore                  # lists them; with the server stopped, add: -- 20261218-0300
```

| Setting | What it does |
| --- | --- |
| `DESK_URL` | The address people use, such as `https://desk.example.com`. Turns on strict HTTPS |
| `DESK_PROXIES` | How many proxies are in front (usually `1`). Without it, everyone behind one shares the same sign-in limit |
| `DESK_SIGNUP` | `invite`: only people who've been invited, or whose company has its own sign-in, can make an account |
| `DESK_ADMINS` | Emails of the people who run this server, comma-separated. They get the Admin page (people, who may join, setup checks, backups) once their account has proved the address. A server that can't send email prints a one-time **setup code** in its log instead: sign in, open your profile, and enter it |

Settings can also live in a `.env` file beside `package.json`; anything already in the environment wins.
| `DESK_DATA` | Where Desk keeps everything |
| `DESK_BACKUPS`, `BACKUP_DIR` | How many nightly backups to keep (`0` for none), and where |
| `DATABASE_URL` | Use Postgres (see below) |
| `DESK_METRICS` | A password for `/metrics`, for Prometheus and Grafana. Without it there's nothing there |
| `DESK_PRIVATE_HOOKS` | `on` lets webhooks and calendars reach addresses inside your own network |
| `DESK_TRUST_DOMAINS` | Domains organisations here own, if they can't be proved in public DNS |
| `DESK_AI_OPEN` | `on` lets people use AI without signing in. Only for a server nobody else can reach |

`/#status` tells anyone whether it's working and how the last 30 days went. `/healthz` is for uptime checks. If something breaks
in someone's browser, the error (never their work) is written to this server's log and sent nowhere else. Security: [SECURITY.md](SECURITY.md).

**More than one server.** One ordinary computer is plenty for a thousand people. For more, or to update without stopping, run
several with the same `DATABASE_URL` and a load balancer in front. They share spaces, rooms, documents and who's where.
Attachments are files, so give them all the same `DESK_DATA` folder (a network disk). Updating: restart them one at a time;
people move to another by themselves. Postgres has its own backups: use `pg_dump`.

On one 12-thread laptop-class PC, four servers and one Postgres held 10,000 people working in 200 spaces. One server was killed
midway: everyone was back within 5 seconds, and all 20,526 changes were kept (`npx tsx tests/company.mts`).

**Checks:** `npm run check` (types, tests, build), `npm run check:crash` (killed server, lost database, restored backup),
`npm run check:security`, `npm run check:servers` (two servers on a real Postgres, one killed) and
`npm run check:browser` (real Chrome: everything above, accessibility, and **speed with 50,000 cards**; `PG=1` for Postgres).
All but the last run on every push (`.github/workflows/ci.yml`).

## Host it free on Cloudflare Pages

The app itself is static, so Cloudflare Pages can host it for free.

1. In the Cloudflare dashboard: **Workers & Pages → Create → Pages → Connect to Git**, and pick this repository.
2. Build settings: framework preset **None** (or Vite), build command `npm run build`, build output directory `dist`.
   Node 22 is pinned in `.node-version`.
3. Save and deploy. Every push to the main branch redeploys; other branches get preview URLs.

What works on Pages alone: everything on this device (desk, spaces, boards, logbook, timer, whiteboard and notes,
import and export). Rooms open in on-device mode. Sharing spaces, accounts, live rooms with other people, voice and
AI need the Desk server (`server/`), which runs anywhere Node runs; point the app at it with `VITE_SERVER_URL`.

## What's in Phase 2: rooms

- **Rooms** from the sidebar or a space's **Room** button, joined by invite link; you pick a name and colour once.
- **Door**: open, knock (newcomers wait until someone lets them in) or closed.
- **Shared timer** everyone sees tick together (server-corrected clock), with presets; one client advances it so it moves once.
- **Commit, then check in**: set a goal for the block; when it ends you're asked if you finished. Focus time goes to your Logbook.
- **Mics auto-mute** when a focus block starts (room setting).
- **Presence**: who's here, away (tab hidden), their goal, a glowing **desk lamp** while focusing, speaking rings, reactions, `/coffee`.
- **Shared notes** (live co-editing, merges concurrent typing), **chat**, **resource shelf** with upvotes.
- **Calls**: voice, cameras and screen share (below).
- **Music**: paste a YouTube, YouTube Music or Spotify link and it plays inside the room, from a queue everyone shares.
  YouTube gets Desk's own controls (play, seek, previous, next, volume); Spotify keeps its own. It follows you to other pages.
- **Ambience**: rain, forest, waterfall, night and brown noise, made live in the browser. It and the music drop while someone speaks.
- Rooms remember everything between sessions (saved on the server).

**Known limits:** rooms are joined by link, so the door is a courtesy, not security: anyone with the link can
read the room's data. (Shared spaces, below, do require an account and membership.) Signed-in people appear in
rooms under their account name and colour. Synced Spotify/YouTube
playback waits on the platform approvals described in the plan.

## Calls and working together

- **One call bar, everywhere.** Join from a room or a shared board; it stays with you as you move around Desk.
  You join muted. Your mic button fills as you speak, so you can see you're heard.
- **M** mutes and unmutes; **hold M** to talk. Talk while muted and the bar says so.
- **Screen share**: choose a tab, an app window or the whole screen; several people can share at once. Chrome and Edge open
  straight on your choice; Firefox and Safari can't share a single tab and show one list. Move over a shared screen and everyone sees where you point;
  drag to draw a line that fades by itself. Full screen, or pop it out over other apps.
- **Shared boards**: start a call from the header, and teammates get a notice with **Join**. Cards show who has them open,
  and have **comments**.
- **In rooms**: named carets in the notes, typing, message reactions, links, raised hands.
- **Yours to tune**: mic, camera, speaker, background noise, and a volume for each person.

How it works: `session.ts` is being in a room (door, timer, presence), `call.ts` is the one call you're in, and
`link.ts` carries media either directly or through LiveKit behind the same small interface.

**Known limits:** drawings appear inside Desk, not on top of the sharer's other windows (browsers don't allow that).
Phones can watch shared screens but most can't share their own.

## What's in Phase 1

- **My desk**: overdue, today, inbox and the next 7 days across every space.
- **Sticky notes** for today: pick one up (press and hold on a phone) and stick it anywhere on the page, on another day,
  or on Done. Rest it on a page in the sidebar to open that page and stick it there, or drop it on a board's column to move
  the card. Esc puts it back; **Tidy up** returns them to the row. Where you stick them is kept on this device.
- **Spaces** with **board** (drag and drop, keyboard-movable) and **list** views; add, rename and remove columns.
  Tick something in a list or table and its row travels to its new place, so you can see where it went.
- **Cards**: title, notes, due date and time, 8 labels, checklist, history. Everything saves as you type.
- **Plain-language quick add**: `Finance deck fri 5pm #case` → due Friday 5 pm in the “case” space.
- **⌘K command menu**, `N` new card, `G D` / `G L` navigation, `?` shortcuts.
- **Undo everywhere** (⌘Z / ⇧⌘Z and toast buttons); typing merges into one undo step.
- **Drawer** (archive) with restore and hold-to-delete; **Logbook** of finished work and focus time.
- **Focus timer** (25/5, 50/10, 15/3) that survives reloads.
- Light and dark themes from the plan's palette, reduced-motion support, optional sounds. The **lamp** in the sidebar (or `L`)
  switches them: the dark is a film that peels off the page, or is laid back over it (`src/ui/film.ts`, `daylight.ts`).
- Local-first: data lives in IndexedDB (localStorage fallback), syncs between open tabs. **Opens with no internet**, too.
- **The next line**: stop in the middle of something and you can leave yourself one handwritten line, "Next, I'll…". It's on
  top when you come back. Skip it three times and it stops offering.
- **Fast at any size**: with 50,000 cards, Desk opens in about half a second and everything else takes under a twentieth.

## What's in Phase 3: agile and canvas

- **Team tools** switch per space (the plan's Level 3). Off by default; turning it off keeps the data.
- **Story points** (1–13) and **priority** on cards; shown on the card face only when set.
- **Backlog and sprints**: plan sprints with dates and a goal, move cards in, start (one active per space),
  complete with a retro; unfinished cards go back to the backlog or into the next sprint. Finished sprints are archived.
- **Sprint bar** on the board with progress and days left; the board shows sprint cards (toggle for all).
- **Soft WIP limits** per column: the count turns clay and a toast nudges, but nothing is blocked.
- **Insights**: burndown (vs ideal), cumulative flow (14 days, rebuilt from the event log), median and 85th-percentile
  cycle time, recently finished cards. Every chart has hover tooltips and a table view.
- **Table view** (sortable) and **Calendar view** (month grid; double-click a day to add, drag to reschedule).
  These appear once a space has 10+ cards or any due date, or in team mode.
- **Whiteboard** in rooms (Notes | Whiteboard): marker in 4 inks, sticky notes, text, eraser, pan and zoom,
  live cursors, undo, templates (2×2 matrix, issue tree, retro), and **Make card** from a sticky note
  (into the room's space, or your inbox). Built in-house on the room's Yjs document rather than tldraw,
  whose production use needs a commercial licence.

## Sharing, companies and accounts

- **Share a space** from its header and it becomes one live board for everyone in it. Your inbox and other spaces stay on
  your device. Invite links (7 days) can edit or view. Access changes take effect at once, even for people already connected.
- **Organisations**: people, teams, guests and roles on one page (your menu → *Set up an organisation*). Give a whole team a
  space, or everyone. Guests are free and see only what they're invited to. Admins see that a closed space exists, not what's in it.
- **Rules** an admin can set: two-step sign-in for everyone, only company sign-in, no outsiders, who can add spaces, emptying
  the drawer, legal hold. **Record**: who did what, when, from where, as a page or a download.
- **Signing in**: password, two-step codes with spare ones, passkeys, links by email, and Google, Microsoft or any company
  that speaks OpenID Connect. See and end your sessions, download everything the server has about you, or delete your account.
- **Hand it over**: carry work to a colleague with what matters most. They say back in one line what they'll do, and it only
  becomes theirs once you've said *yes, that's it*. Plain assigning is still one click.
- **Offline**: edits wait safely on your device and merge when you're back, field by field. **Undo is personal**: ⌘Z never
  reverts someone else.

**How it works** (`server/hub.ts`, `src/lib/sync.ts`): a change is a few fields of one thing. The server checks the sender may
make it, drops anything that isn't allowed, merges it in the order it arrived, saves it, and then tells everyone. Someone
returning says the last number they saw and gets only what's new. Tests edit at random from three people, offline and on,
and everyone must end up identical. Measured on one ordinary computer (`npx tsx tests/load.mts`): 1,000 people connected to
a space with 50,000 cards, and an edit reaches all of them in about 12 ms.

| Setting | What it does |
| --- | --- |
| `DATABASE_URL` | Use Postgres instead of the built-in SQLite, for several servers at once. Back it up with `pg_dump` |
| `SMTP_URL`, `SMTP_FROM` | Send invitations and password links through a mail server you have. Without it, admins copy links |
| `DESK_SIGNUP` | `invite` to let in only people with an invitation |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Continue with Google. Register `<DESK_URL>/api/auth/sso/google/back` with them |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT` | The same for Microsoft (`…/sso/microsoft/back`) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_NAME` | Any other provider: Okta, Keycloak, Authentik… (`…/sso/company/back`) |

## For companies

All of it free, for everyone. In an organisation's page:

- **Company sign-in** with OpenID Connect or SAML (Okta, Entra, Google Workspace, Keycloak and others). First you prove you own the
  domain, with one DNS record, so nobody can set up a sign-in that pretends to be your company.
- **Directory** (SCIM): accounts appear when people join and close the moment they leave. Teams stay in step.
- **Roles**: owner, can edit, can comment, can view. Someone who comments can also answer, and say yes when asked, but not change anything.
- **Rules**: two-step sign-in for all, only company sign-in, no outsiders, emptying the drawer after a while, and legal hold.
- **The record** of who did what, and **Take everything**: one zip with every space, document, attachment and the record.

## Private, and yours

- **AI on your own machine, free.** Run [Ollama](https://ollama.com) (or LM Studio, llama.cpp, vLLM) on the server and Desk
  finds it: nothing goes to anyone else. Or point `DESK_AI_URL` and `DESK_AI_MODEL` at any server that speaks OpenAI's chat
  format, or set `ANTHROPIC_API_KEY` to use Claude. AI drafts standups, breaks cards into steps, recaps rooms, and **sketches
  plans on tracing paper**. It never changes your work by itself.
- **Captions** in calls, from a speech model you run yourself (whisper.cpp, faster-whisper): `DESK_CAPTIONS_URL`. Each person
  turns them on for their own voice, and can keep what they said in the room's notes.
- **Private rooms**, locked in the browser with a key only the link holds. The server keeps what it can't read. Calls in them
  are always browser to browser. Lose the link and the room can't be opened again, by anyone.
- **Plugins**: one HTML file each, run sealed off with no network and no way into the rest of Desk. They see the board and can
  only suggest, on tracing paper. See [plugins/README.md](plugins/README.md) and the example in `plugins/`.

## Planning, writing and working together

Nothing here shows until a space needs it: small spaces stay a board and a list.

- **See it your way**: filter, group and sort any space, and keep the ways of looking that are useful. **Fields** of your own
  (text, numbers, choices, dates, people, links). A **table** you can write in, with many rows changed in one undoable step.
- **Timeline**: drag a card to move it, its ends to stretch it. Lines show what has to finish first. **Goals** gather cards
  from across the board. Work can **wait for** other work, **repeat**, or **need a yes** from someone.
- **Overview**: where things stand, written from the work itself: what finished, what's stuck, when it'll likely be done
  (drawn from six weeks of real history, or not at all). Every line opens the cards behind it. It says nothing about people's speed.
- **Documents**: written together live, offline too. `/` for shapes, `@` for people, `[[` for cards. Select words and make them a card.
- **Search** (⌘K) looks inside cards, comments, documents and decisions, only in spaces you can open. **Attachments**: drop, paste or choose.
- **Requests**: a page anyone can ask from without an account. Each becomes a card, and they get a link to see how it's going.

**Working with manners**, the part that's Desk's own:

- **Tracing paper**: lay a see-through sheet over a board or timeline and try a plan, alone or together. Nothing underneath
  changes until you press it down: all of it, or one card.
- **Slip it under the door**: a note waits for someone's next break. The sender is never told when, or that they're busy.
  *It can't wait* knocks at once, and runs out after five an hour.
- **Trade, don't pile**: say how much your desk holds. When it's full, whoever asks picks which of *their own* requests should wait.
- **Decisions that know when to reopen**: "we present the conservative case, *unless the deadline moves*". If it moves, it's
  back on the table once, with why.
- **For you**: only what someone meant you to see (handed over, mentioned, answered). Everything else stays where it is.

## Joined to everything else

Nothing to install, no accounts to open, no keys to buy. Details in [docs/api.md](docs/api.md).

- **Moving in**: drop in a Jira, Asana, Linear or Trello export. Epics and projects become goals, blockers become waiting,
  small sub-tasks become steps, and whatever Desk has no place for becomes a field, so nothing's left behind. You see what's coming first.
- **When this, do that**: ready-made sentences with blanks ("When a card moves to *In review*, ask *Ben* for a yes"). They run on the server.
- **GitHub and GitLab**: put `APO-12` in a branch or pull request and it's on the card; opening and merging move it.
- **Slack, Teams, or anything else**: told in a sentence when work finishes or something's decided. Signed, and tried again for a day.
- **Calendars**, both ways: your dates in Google, Outlook or Apple Calendar, and your day beside your work.
- **An API**, and **AI helpers** (MCP) with your own access, or less. What a helper suggests is drawn on **tracing paper**; only a person presses it down.
- **The meeting that can finish early**: invite people to questions. They answer beforehand, what's settled doesn't need the time,
  and if nothing's left, call it off.

## What's in Phase 4: desktop, AI and integrations

### Desktop apps (Windows and macOS, Electron, `desktop/`)
- **One-click install.** Windows: double-click, an animated Desk splash while it installs (a few seconds, no admin
  prompt), then Desk opens; shortcuts on the desktop and Start menu, an uninstaller in Settings > Apps. macOS: a
  disk image to drag into Applications, one universal build for Apple silicon and Intel.
- **It updates itself, like a game launcher.** Desk looks for a new version, fetches it in the background, then a
  small card says what's new with *Restart to update* (or it opens in the new version next time). After an update,
  the card shows what changed, once. *Check for updates…* is in the tray and the Help menu. On a Mac the card
  offers the download until the app is signed. Updates come from published GitHub releases.
- **Where Desk lives, chosen on first run.** *On this computer*: a private Desk server runs inside the app, on
  127.0.0.1 only, with its data in the app's own folder; the first account made there looks after it. *My team's
  server*: the window opens your team's Desk address, so the app is always the same version as the server.
  Change it any time from the tray or the menu.
- **Quick add from anywhere**: ⌥ Space on a Mac, Alt+Shift+Space on Windows. **Tray / menu-bar timer**: the focus
  countdown in the menu bar (tooltip on Windows); the tray opens Desk, quick-adds, and starts or pauses the timer.
  Closing the window keeps Desk running there.
- Native notifications, one running copy, the window reopens where you left it, links open in your browser, and
  camera, microphone and screen sharing are allowed only for Desk's own pages.
- **A default server**: build with `DESK_DEFAULT_SERVER=https://…` (or the `DESK_SERVER_URL` repository variable in
  CI) and the app opens it straight away. A free one with no card: Render and Neon, [docs/hosting-render.md](docs/hosting-render.md)
  (or Oracle Cloud, [docs/hosting-oracle.md](docs/hosting-oracle.md)).

```bash
npm run desktop        # build, then open the app from this checkout
npm run desktop:dist   # installers for the machine you're on, in release/
```

Installers for Windows, macOS and Linux are built by `.github/workflows/desktop.yml` when you push a tag like
`v0.5.0`, into a draft GitHub release; publishing it ships the update. They're unsigned until you add the signing secrets listed in the workflow:
until then Windows shows a SmartScreen notice (More info > Run anyway) and macOS asks you to allow Desk once in
System Settings > Privacy & Security.

### AI assist (Claude, server-side)
- **Break into steps** on any card: 3 to 7 first steps, pick which to keep, add as checklist items or cards.
- **Room recap**: summary, decisions and action items from the room's notes and chat; add actions as cards or the recap to the notes.
- **Draft my standup** and **Draft my weekly review** from your activity, with Copy.
- **Ask about my work** from ⌘K: answers cite the cards they came from (click to open).

Nothing is sent until you click, and each screen says what it sends. Calls run on the server, so the key never
reaches the browser. The server uses `claude-opus-5-5` with structured JSON output (validated before use), a
per-feature effort level, and Anthropic's server-side refusal fallback (`fallbacks: "default"`), so a declined
request is retried on Anthropic's recommended fallback model. Turn it on by giving the server credentials:

```bash
ant auth login   # or set ANTHROPIC_API_KEY for the server process
```

Options: `DESK_AI=off` disables AI; `DESK_AI_PER_HOUR` (default 40) caps calls per client address per hour.
Without credentials, AI buttons explain that AI isn't set up.

### Import and export (⌘K → Import and export)
- **Import**: Trello board JSON (lists, cards, labels, checklists, due dates), any CSV with a title column
  (status/list columns become board columns), or a Desk backup. Imports become a new space and can be undone.
- **Export**: full JSON backup, CSV for spreadsheets, Markdown checklists, and an `.ics` calendar of due dates.

## Architecture

| Layer | Now | Planned |
| --- | --- | --- |
| UI | React 19 + TypeScript, Vite | same |
| State | One immutable store (`src/lib/store.ts`) with named actions, undo/redo and an event log | Actions become Zero mutators; queries become Zero queries |
| Storage | IndexedDB on device | Zero client replica, synced with Postgres |
| Drag and drop | dnd-kit (pointer, touch and keyboard) | same |
| Desktop | Electron app (`desktop/`): installer wizard, built-in or team server, global hotkey, tray timer, notifications, updates | Signed releases |
| Rooms | Yjs over WebSocket (`server/index.ts`); calls over WebRTC, direct or through LiveKit | tldraw whiteboard, Zero for cards |

Every write goes through a small named action (`addCard`, `moveCard`, `toggleDone`…), so adding the
sync engine replaces the storage layer without touching components.

## Logo

A clear desk with one thing on it: the D is the desk, and the space inside it is a sticky note. Files and rules are in
[`brand/`](brand/README.md); in the app it's `src/ui/Logo.tsx`. `node tools/logo/render.cjs` makes the PNG icons again.

## Rendered art

Icons (`public/icons`) and sticky-note paper (`public/notes`) are modelled in three.js and rendered once, offline:
`node tools/icons/render.cjs` and `node tools/notes/render.cjs` (both need the playwright package). Note colours are CSS
(`--sty`, `--st0` to `--st7`), so they can change without rendering again.

A note that's touched becomes a simulated sheet of paper (`src/ui/paper/`): `sheet.ts` is the physics (glue, bending, air),
`stage.ts` draws it with WebGL, and `shape.ts` is its resting shape, shared with the renderer so the two match. After
changing `shape.ts`, render the notes again. With reduced motion, or without WebGL, notes lie flat and everything still works.

## Files

```
src/lib/   types, dates, parse (quick add), store (state + actions), db (persistence)
src/ui/    App (shell, keys), Board, CardSheet, CommandMenu, Timer, views (desk, list, logbook, drawer)
src/rooms/ RoomPage, CallBar, Stage (screens, pointers), call, link (media), session, conn (realtime sync), chat, Music, player, sound/ (ambience), me (identity)
server/    index.ts (live documents, call set-up, time, AI, static app), ice.ts (STUN and TURN), accounts.ts (users, spaces, invites), ai.ts (Claude),
           security-check.ts, poke-timer.ts (dev helpers)
src/lib/sync.ts  shared-space sync engine; auth.ts  account client
desktop/   desktop app (Electron): first-run setup, built-in server, tray, shortcut, notifications, installers
src/styles.css   design tokens and components
```

## Licence

[Apache-2.0](LICENSE). Free to use, change and host, for anyone. Fonts: Geist and Kalam (SIL Open Font License), served by Desk itself.
