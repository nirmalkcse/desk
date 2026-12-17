# Desk: from a beautiful app to a platform companies can run on

18 December 2026. Built from an audit of Desk's code, load tests, and three research reports (market, engineering, new ideas).
**Measured** means tested on this code. **Estimate** means a judgement. Sources are at the end.

## The short version

1. **Desk feels like a beginner's tool because of what's underneath, not how it looks.** There is no company above a space, no audit trail, no way to connect other tools, and it slows down badly past 5,000 cards.
2. **There is a real opening.** We found no free tool that combines polish, speed, offline use and live rooms with company sign-in, audit logs and integrations at no charge.
3. **Order matters more than quantity.** Safe, then fast, then company-ready, then powerful. Features added before that will break at scale.
4. **Desk's own idea is "work with manners".** Other tools make work move faster. Desk makes working together more considerate, with eight features we found no close equivalent for, or a clearly better version of.

## What was built (night of 17 to 18 December 2026)

Every phase below was built and committed on the branch `feat/live-collaboration`. Nothing was pushed or published.
Everything listed under **Not done** is still open.

| Measured after | Before | Now |
|---|---|---|
| Open a board with 50,000 cards | 9 s | 0.46 s |
| Tick a card with 50,000 cards | 5 s frozen | about 30 ms |
| Largest shared space | about 3,000 cards | 50,000 cards for 1,000 connected people; an edit reached everyone in 12 ms (95% within 22 ms) |
| People editing one room | over 1 s at 200 | 31 ms at 200 |
| A whole company | none | 10,000 people in 200 spaces, four servers on one Postgres, one killed midway: back in 5 s, all 20,526 changes kept |
| Accessibility | not checked | no faults from axe-core's WCAG 2.2 A and AA rules on every main screen |

**Phase 0, safe:** saved within a quarter of a second, crash and backup checks, security checks, CI.
**Phase 1, fast:** the numbers above.
**Phase 2, a company:** organisations, teams, roles, guests, audit record, two-step sign-in, passkeys, Google, Microsoft and OIDC sign-in.
**Phase 3, powerful:** fields, table, timeline, goals, overview, decisions, documents, search, attachments, the calm inbox, slipping notes under the door, trading instead of piling, tracing paper, requests from outside, approvals, starting points.
**Phase 4, connected:** API and tokens, signed webhooks, Slack and Teams, GitHub and GitLab, calendars both ways, moving in from Jira, Asana, Linear and Trello, rules, AI helpers over MCP that only draw on tracing paper, and the meeting that can finish early.
**Phase 5, for companies:** several servers on Postgres, company sign-in (OIDC, SAML) for proved domains, SCIM, a comment-only role, retention, legal hold, export of everything, status page, metrics, `setup.sh`, the 10,000-person test, and accessibility.
**Phase 6, platform:** AI on your own machine, captions from your own speech model, private rooms with end-to-end encryption, and sealed plugins.

**Not done:**
- **Translation and right-to-left languages.** Desk is English only. Doing it properly means moving every sentence into a catalogue, and having people who speak each language read it.
- **Ask quietly.** Not built. It needs a patent check first, as this plan said.
- **Custom roles.** Only the four fixed roles exist: owner, editor, commenter, viewer.
- **Calls for 100 or more.** LiveKit is supported, and `setup.sh` turns it on, but a call that size was never tried.
- **Never run here:** Safari, a real Postgres server other than the embedded test one, real email, real Google, Microsoft, Okta or Entra, passkeys in a real browser, Docker and `setup.sh` end to end, LiveKit, Ollama and whisper themselves (stand-ins that answer the same way were used), and the desktop app (`src-tauri` has no `tauri.conf.json`, and Rust isn't installed).
- **Needs people, not code:** an independent security audit, testing by people who use screen readers, a trademark search for "Desk", hosting, and SOC 2 if a buyer asks.

## Where Desk stands today

| Measured | Result | Verdict |
|---|---|---|
| Tick a card with 1,000 / 5,000 / 50,000 cards | 34 ms / 161 ms / **5 s frozen** | Fine for a person, not for a company |
| Open a board with 1,000 / 50,000 cards | 0.2 s / 9 s | Same |
| Largest shared space | about **3,000 cards**, then the server refuses its data | Blocks any large team |
| People editing in one room | 16 ms (p95) at 100 people; over 1 s at 200 | Good up to about 100 |
| People in one call | 8 at most | Needs a media server beyond that |
| History kept on each device | the last 5,000 events | Not an audit trail |

**Already strong, and worth protecting:** works offline, personal data stays on the device, instant undo, live rooms, security tests, no known vulnerabilities in dependencies, and a look and feel rivals don't have.

## What "free" can and can't mean

| | |
|---|---|
| **Free** | All the software: company sign-in (SAML, OIDC), automatic user accounts (SCIM), audit logs, roles, API, integrations, search, calls. Open-source parts exist for every one. |
| **Not free: hosting** | Estimates: about €45 a month for 50 active people, €395 for 1,000, €1,610 for 10,000, before extra traffic, email and AI. A company that hosts Desk itself pays its own bill, which is the honest "free for huge companies" offer. |
| **Not free: proof and people** | SOC 2 starts around $25,000 in the first year and passes $200,000 for large companies. A guaranteed response time needs staff on call. No code can replace either. |

Linear and Asana keep SAML sign-in for their Enterprise plans. **"Security is never an upsell"** is a promise Desk can make and they don't.

## Who it's for, and how it stays simple

Desk should do a few things better than anyone, match the essentials, and connect to the rest. ClickUp tries to be everything, and its speed request has about 1,100 votes. Linear stayed focused and passed $100M in revenue.

| | |
|---|---|
| **Beat everyone** | Speed, offline, calm, live rooms beside the work, considerate teamwork |
| **Match** | Custom fields, timelines, docs, search, automation, admin and security |
| **Connect, don't replace** | Slack, Teams, Zoom, GitHub, Google and Outlook calendars |

One app, revealed in layers. Nobody sees a layer they haven't turned on.

| Person | Sees |
|---|---|
| Beginner or student | The desk, sticky notes, simple lists. No setup |
| Engineer | Keyboard-first boards, GitHub links, API, sprints |
| Product manager | Roadmap, timelines, decisions, requests |
| Business or operations | Forms, approvals, custom fields, templates |
| Executive | Status that writes itself from real work, with no chasing |
| Client or guest | Only what they were invited to, free |
| Administrator | People, roles, sign-in, audit, retention, export |

---

## The phases

Each phase ships on its own, and the next one starts only when its gate is passed. Build times are rough estimates for this setup (you and Claude). Testing with real people takes calendar time nobody can compress.

### Phase 0: Make it safe
*Build: about an hour or two.* Problems found in today's code:

- **Accounts can be lost when the Docker container is replaced.** The database is saved outside the permanent volume. Space files survive with no owner, so anyone who knows a space's ID could claim it. (Found by reading the code, not reproduced.)
- **Non-stop editing can delay saving forever**, because every change restarts the save timer. Cap the wait at 5 seconds.
- **AI and large-call access need no sign-in**, so a stranger could run up an AI bill.
- Behind a web proxy, everyone shares one login limit. Password checks briefly block the whole server. Browser security headers are missing.
- Add nightly backups with a tested restore, automatic checks on every change, error reporting, and a licence file (there is none, so nobody may legally use or self-host Desk yet).

**Gate:** kill the server mid-edit and lose at most 5 seconds; replace the container and lose nothing; restore a backup successfully.

### Phase 1: Make it instant at any size
*Build: a few hours.*

- Draw only the cards on screen, and update only what changed.
- Store each card separately instead of rewriting everything on every change, keeping the old copy for two releases as a safety net.
- A 50,000-card test that fails the build if Desk gets slower.
- **Signature feature: The next line.** Put a note down mid-task and write one line: "Next, I'll…". It's waiting on top when you come back. Research found that a short "ready-to-resume" plan reduces the attention left behind on unfinished work.

**Gate:** with 50,000 cards, ticking one takes under 50 ms and a board opens in under 1 second. (Today: 5 s and 9 s.)

### Phase 2: Make it a company
*Build: one to two days, plus a few weeks of running old and new side by side.*

- **Organisations and teams** above spaces, with roles, free guests and an admin area. Everything later depends on this.
- **Postgres** for company data, and a **server-ordered change log** for cards in place of one growing file per space. Spaces move over one at a time, each reversible, with the originals kept for 90 days.
- **A true audit log** written by the server, not the browser.
- Sign in with Google or Microsoft, passkeys, two-step login, password reset and email.
- **Signature feature: Hand it over.** Carry a note to a colleague. They say back in one line what they'll do, and only then is it theirs. In nine hospitals, a handoff routine that included this step came with 23% fewer medical errors. Whether it carries over to office work is unproven, so we test it first (below).

**Gate:** 1,000 people in one organisation, 50,000 cards in one space, no lost edits in random offline tests, and automated proof that one company can never see another's data.

### Phase 3: Make it powerful
*Build: two to four days, in slices.*

- **Planning:** custom fields, saved views and filters, dependencies, timeline, goals and roadmaps, recurring work, bulk editing, templates.
- **Knowledge:** real documents with live editing, links between everything, comments and @mentions, file attachments, and one fast search across all of it.
- **Requests:** forms and approvals for people outside the team.
- **A calm inbox:** only mentions, assignments and replies by default. Everything else waits in a daily digest.
- **Status that writes itself** for executives, from real work, linked to its evidence.
- **Signature features:**
  - **Slip it under the door.** Your message arrives at their next break, not in the middle of their focus. Urgent still knocks.
  - **Trade, don't pile.** You choose how much your desk holds. When it's full, the person asking picks which of *their own* requests should wait.
  - **Tracing paper.** Lay a see-through sheet over a board and try a new plan, alone or together, then press down the parts you like. AI may only draw on tracing paper, never on the real board.
  - **Decisions that know when to reopen.** "We settled this, unless the launch slips." If it slips, it comes back once.

**Gate:** three outside teams run their real work on Desk for a month and choose to stay.

### Phase 4: Make it connected
*Build: two to three days, plus approval waits at some stores.*

In this order, because each builds on the last:

1. **Public API and signed webhooks**
2. **GitHub, then GitLab:** branches and pull requests move cards
3. **Google and Outlook calendars**
4. **Importers** from Jira, Asana, Trello and Linear, so switching takes minutes
5. **AI agents through MCP**, with the same permissions as a person, and always on tracing paper
6. **"When this, do that" rules**, as ready-made recipes instead of a blank canvas
7. **Slack and Teams:** post to them, don't copy them
- **Signature feature: The meeting that can finish early.** Invite people to questions, not topics. They answer beforehand, and if nothing is left, Desk offers to call it off.

**Gate:** a team moves from Jira or Trello in under 30 minutes with nothing missing.

### Phase 5: Make it enterprise-ready
*Build: two to three days. Certificates take months and money.*

- **Company sign-in (SAML, OIDC) and automatic accounts (SCIM)**, free for everyone.
- Custom roles, retention rules, legal hold, full export and deletion, choice of data location.
- Several servers at once, updates with no downtime, a public status page, one-command self-hosting.
- **Calls for 100 or more people** through LiveKit. Its own test held 150 people on video on one 16-core machine.
- Accessibility to WCAG 2.2 AA with a published report, and full translation, including right-to-left languages.
- A public security page and a vulnerability reporting address. Start SOC 2 when a real buyer asks.

**Gate:** a load test with 10,000 people, one server switched off midway, and no lost work.

### Phase 6: Make it a platform
*Only after real demand.*

- **Plugins** in a locked sandbox, so they can't read what they weren't given.
- **Private AI:** run a model on your own machine, or use your own key. Live captions and meeting notes with open models.
- End-to-end encrypted rooms for sensitive work. (Encrypting everything would break search, AI and automation.)
- **Signature feature: Ask quietly.** "Has anyone here dealt with this?" Each person's own device checks their past work, and you learn who can help only if they raise a hand. Needs a patent check first.

---

## Desk will never

These are public promises, and part of the product:

- Score people, rank them, or show managers who is "productive". A review of 94 samples found no evidence that monitoring improves performance, and found more stress.
- Let AI change real work without a person pressing it down.
- Charge extra for security, or make it hard to leave.
- Get slower to get bigger. Speed limits are checked on every change.

## What we deliberately won't build

| Idea | Why not |
|---|---|
| Our own Slack or Zoom for everything | Companies already have them. Connecting is worth more |
| The Zero sync engine, which the README plans | It doesn't support offline writes, and offline is a core strength |
| Notes that yellow when ignored, replaying a board, forecasts from your history | Others have them already |
| A race to build autonomous AI agents | Linear and others ship there almost every fortnight. Desk's edge is keeping people in control |

## Biggest risks

1. **Moving live spaces to the new storage** is the main chance of losing data. Hence side-by-side running and one-space-at-a-time switching.
2. **Writing our own card sync.** Test it against PowerSync (open source, works offline) first, and switch if ours isn't clean.
3. **Breadth.** Huly, the free suite closest to Desk, has shut down its hosted service and frozen its code. Wide and free is hard to sustain.
4. **Dependencies changing hands.** MinIO, a popular free storage server, was archived in April. Keep each part replaceable.

## Test the boldest idea before building it

Before writing code for **Hand it over**, ask five outside teams to try it on about 60 real handoffs in whatever chat they use. Half hand over as usual, half have the receiver restate it in one line. Build it if at least 1 in 5 restatements needs a real correction and it takes under a minute. Drop it if people just paste the title back.

## Decisions made

1. **First users:** product and tech teams of 10 to 200, plus their clients and executives. Massive companies follow after Phase 5.
2. **Licence:** Apache-2.0. Anyone can use, change and host Desk, including inside closed products.
3. **Everything is free.** No paid services, trials or accounts anywhere in the build. Hosting is self-hosting.

## Sources

Opened and checked for this plan:
[Zero: offline](https://zero.rocicorp.dev/docs/offline) ·
[Linear pricing](https://linear.app/pricing) ·
[Asana pricing](https://asana.com/pricing) ·
[Keycloak 26.8: free SCIM](https://www.keycloak.org/2026/10/keycloak-2680-released) ·
[LiveKit benchmark](https://docs.livekit.io/transport/self-hosting/benchmark/) ·
[MinIO archived](https://github.com/minio/minio) ·
[Huly frozen](https://github.com/hcengineering/platform) ·
[Hospital handoffs](https://hms.harvard.edu/news/safer-patient-handoffs) ·
[SOC 2 cost](https://drata.com/learn/soc-2/cost) ·
[Jira scenarios](https://support.atlassian.com/jira-software-cloud/docs/what-are-scenarios-in-advanced-roadmaps)

Opened by the researchers, not checked a second time:
[ClickUp speed votes](https://feedback.clickup.com/feature-requests/p/web-app-performance-and-speed-issues) ·
[Linear revenue](https://pulse2.com/linear-completes-99-million-tender-at-2-5-billion-valuation-as-arr-tops-100-million-and-net-retention-hits-177/?noamp=mobile) ·
[PowerSync licence](https://powersync.com/blog/new-open-era-for-powersync) ·
[Monitoring review](https://www.gwern.net/doc/sociology/technology/2022-ravid.pdf) ·
[Ready-to-resume plans](https://ideas.repec.org/a/inm/ororsc/v29y2018i3p380-397.html) ·
[Hosting prices](https://betterstack.com/community/guides/web-servers/hetzner-cloud-review/) ·
[Linear changelog](https://linear.app/changelog)

**Limits of this research:** "no equivalent found" means we searched and read vendor pages, not that we tried every product. Reddit and G2 were mostly out of reach, so evidence on Trello and Monday is thin. The load tests ran on one computer, with the simulated people on the same machine as the server.
