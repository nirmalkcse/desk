# Security

**Found a problem?** Please report it privately through this repository's *Security → Report a vulnerability* page, not in a public issue.
Say what you did, what happened, and what you expected. You'll get an answer, and credit if you'd like it.

What Desk promises, and checks on every change (`npm run check:security`):

- Passwords and session tokens are stored only as hashes. Password checks take the same time whether or not the account exists.
- A shared space is invisible to anyone who isn't in it. Viewers' edits are dropped by the server, not just hidden in the app.
- Removing someone closes their live connection straight away.
- Browsers are told to run only Desk's own scripts, and never to show Desk inside another site.
- AI features need a signed-in person, and nothing is sent to AI until someone asks.
- Everything Desk keeps is in one folder (`DESK_DATA`), backed up every night. Nothing is sent to anyone else.

Running Desk for others? Put it behind HTTPS, set `DESK_URL`, and set `DESK_PROXIES` to the number of proxies in front of it.
