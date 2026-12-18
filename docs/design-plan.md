# Desk, by hand: the design plan

A plan to make every screen of Desk feel like one well-made object: calm, exact, quick, and pleasant to touch. It also adds a proper front door, a profile page, and admin pages that only admins see.

The quality bar is [second-nature](https://github.com/nirmalkcse/second-nature) (MIT), Nirmal's design skill. Its rules, numbers, tokens and code are the reference throughout, adapted to Desk's own names. Where this plan gives a number without a source, it comes from that skill's "Numbers that matter".

Everything stays free and open source. No new paid service, font or package.

---

## 1. The sentence

> **When** I sit down to work, alone or with my team, **I want** my day, my spaces and my people to be where I left them, **so I can** start the one thing that matters without hunting for it.

- **The one action on most screens:** start or finish the next card.
- **The feeling to leave:** a tidy desk in a quiet room. Calm, capable, a little warm.
- **The point of view:** Desk is a *place*, not a dashboard. Objects on it behave like paper, card, wood and brass. They don't wear those textures; they *behave* like them: weight, friction, a soft landing, a quiet click.

---

## 2. What we found

Measured on the built app (`npm run build`, port 8080, sample workspace), at 1440 × 900 and 390 × 844, and with second-nature's `audit.mjs` over `src/`.

### Layout
- **Three page widths, three left edges.** Desk's column is about 950 px wide, Logbook's 770 px, Drawer's 700 px, and the board runs full width. Moving between them, the title jumps sideways every time.
- **The dock covers content.** The last row of the Desk inbox and Logbook sits under the floating dock, and the "Sample added" slip covers the row above it. Pages have no bottom inset for the dock or the phone's home bar.
- **The space header on a phone breaks into four ragged rows:** title, view switch, then "Team tools · Share · Room · Archive" with a stray underline, then "Find here · Filter · Tracing paper", then "Fields" on its own.
- **The card sheet on a phone is a floating box** with gaps on all sides. It should be a sheet from the bottom that you can pull down to put the card back.
- **Rooms' "Join the room as…" box** floats in the middle of an empty page, with no sign of which room you're joining.

### Code (second-nature audit: 1 breaks trust · 192 feel cheap · 9 polish · 0 look generic)
- **162 hover styles apply on touch screens**, so they stick after a tap.
- **11 transitions animate layout** (`width`, mostly progress bars), which costs a layout pass every frame.
- **10 form fields are under 16 px** (13.5–14.5 px), so iPhone zooms the page when you tap them.
- **6 `ease-in` curves** on things that respond to you (sheet closing, slips leaving, a card sinking), which read as lag.
- **3 uses of `100vh`**, which overflow behind phone toolbars.
- **3 transitions of 600 ms or more.** Two are clocks, which are allowed; one (a background wipe at 650 ms) is not.
- **1 click handler on a `div`** (the tracing-paper mark), which a keyboard can't reach.
- **Bundle:** the first load is 833 kB of script (270 kB compressed). The document editor (556 kB) and calls (612 kB) are already split off, but the first screen still carries code most visits never use.

### 2b. The style sheet, counted
All styling lives in one file, `src/styles.css` (1,583 lines, 180 kB), plus 142 inline `style={{}}` blocks. It grew by adding "passes" at the end, so later rules quietly override earlier ones: `.top` is defined 5 times, `.card` and `.dock` 4, and there are 28 `!important`.

| What | Today | After |
|---|---|---|
| Spacing, type, z-index, width tokens | none | one scale each |
| Corner radii | 41 values; tokens used for 8 % | 7 steps, concentric |
| Gaps and padding | 31 gap values, 174 padding combinations; about a third on a 4 px grid | 12 steps, all on 4 px |
| Text sizes | about 38, including 12 between 10 and 15.5 px in half-pixel steps | 8 roles |
| Font weights | 12 (300 to 750, including 560, 620, 670) | 5 (300, 450, 500, 600, 650) |
| Shadows | 97 different, 86 used once | 4 levels |
| Transitions | 30 durations; **49 % name no curve**, so they get the browser's default | 6 motion tokens, all named |
| Press scale | 9 different values; about half the buttons have none | one: 0.97 |
| Hover lift | -1 to -5 px or scale 1.05–1.18 | one, mouse only |
| Buttons | 73 classes, heights 28 / 32 / 36 / 42 / 44 | one button, 3 kinds × 3 sizes |
| Fields | 11 heights (28–56), 3 focus styles, `outline:none` set globally | one field, one focus ring |
| Menus and popovers | about 10 designs, 5 entry animations | one |
| Switches | two (blue 36 × 22, green 42 × 25), plus checkboxes posing as switches | one, a real `switch` input |
| Dialog veils | 4 tints | one |
| Dialog widths | 460, 500, 520, 540, 560, 620 | Reading width or a sheet |
| Page widths | 760, 780, 820, 1000, 1040, 1500, full | three |
| Page titles | 8+ treatments, and Connect has an unstyled `h1` | one page head |
| Things pinned to the bottom | toasts, the next-line slip, bulk bar, call bar, music: each with its own offset (82, 86, 94, 96, 148, 158 px), so they collide in calls | one bottom stack that lays them out |
| Empty space under every page | about 270 px (two paddings added together) | the dock's height + 16 px + safe area |
| Breakpoints | 10 widths, no container queries | 3 sizes, container queries |
| Colours outside tokens | 160 hex, 362 rgba; cool greys in dark mode clash with the warm palette | roles only, warm in both modes |

**Bugs it found:**
- On phones the space header keeps 28 px edges while the content uses 14 px: the phone rule is overridden by a later one.
- `.tick` names both the chart axis labels and the Logbook ticks; the later `fill:none` probably hides the axis labels in Insights. Needs a look.
- `.goal` gives the room timer's form a card background by accident; `.chips` is defined three times.
- The lifted card sits under the rail (z 30 vs 40), so the rail isn't dimmed.
- The lift animation starts from a 12 px corner, but cards are 15 px.
- Every page change blurs and rebuilds the whole content area.
- The Logbook draws every finished card ever, each day delayed 45 ms × its position, with no cap.

### What's already good, and stays
- The illustrated objects on the rail (mug, notebook, magnifier, crate, briefcase, cap, lamp, headphones, drawer box). They're the start of a real world.
- Sticky notes with paper weight, the desk lamp switch, the logbook, tracing paper, notes under the door, the focus timer. This plan makes them consistent rather than replacing them.
- Geist and Kalam, the warm paper background, the restrained colour, 0 "generic" marks in the audit, and 0 axe faults.

---

## 3. Foundations: one system for every value

Every value comes from a token. Desk keeps its own names (`--muted`, `--faint`, `--out` and so on); the scales underneath change to second-nature's.

### 3.1 Space: a 4 px base
`4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 · 64 · 80 · 96`
- Space inside a group is always smaller than the space around it (card padding 12–16, between cards 8–12, between sections 32–48).
- No other gap values. The audit's long tail of odd values (13, 14, 18, 22…) is snapped to the nearest step.

### 3.2 Shape: continuous corners, concentric radii
- **Radius scale:** `6 · 10 · 14 · 20 · 28 · 38 · full`.
- **Continuous corners** (Apple's squircle) wherever the browser draws them: `corner-shape: superellipse(1.8)` with the radius raised about 1.4–1.6× so it looks as soft, inside `@supports`. Chrome and Edge (and so the Windows desktop app) have it since 139; Safari only since 27.3, released four days ago; Firefox not yet. Others keep a normal round corner, which is the right fallback. No SVG masks: they clip shadows and focus rings.
- **Concentric rule:** a shape inside another uses `inner = outer − gap`. So the dock (radius 28, padding 8) holds a search field of radius 20, and a card sheet (28, padding 16) holds fields of radius 12.
- **Standalone touch controls are capsules** (Share, Restore, Walk in).
- One hairline weight: 1 px at 8 % ink in light, 10 % paper in dark; 0.5 px on 2× screens, so it's one device pixel. Borders only where space and tone can't do the separating.

### 3.3 Type: Geist, one scale
| Role | Size / line | Weight | Tracking |
|---|---|---|---|
| Hero number (today's date, Logbook count) | 64–80 / 1.0 | 300 | −0.04 em |
| Title 1 (page title) | 28 / 34 | 650 | −0.02 em |
| Title 2 (section, card sheet title) | 22 / 28 | 600 | −0.015 em |
| Title 3 (column name, group) | 17 / 22 | 600 | −0.01 em |
| Body | 16 / 24 | 450 | 0 |
| Callout (card title on board) | 15 / 21 | 500 | 0 |
| Footnote (meta, dates) | 13 / 18 | 450 | 0 |
| Caption (eyebrows like UP NEXT) | 11 / 14 | 600 | +0.06 em, small caps |

- Kalam only on paper that a hand wrote on (sticky notes, notes under the door). Never on controls.
- `text-wrap: balance` on titles, `pretty` on paragraphs, `tabular-nums` on every figure that changes (timer, counts, dates in the week strip, Logbook bars).
- Reading text caps at `65ch`.
- Fields are 16 px or more, always.

### 3.4 Colour: roles, written once
- Role tokens with `light-dark()`: `--ink`, `--ink-2`, `--ink-3` (today's `--muted`, `--faint`), `--paper`, `--paper-2`, `--paper-3`, `--fill-*`, `--hairline`, `--accent`, `--accent-text`, plus `--danger`, `--warn`, `--ok`.
- **One accent per view.** Today the Desk home has red "Bring 1 overdue", red "Overdue · Yesterday", blue "Undo" and a blue focus ring all competing. Overdue becomes a quiet ink-red *mark*, not red words; the accent is saved for the one primary action.
- `prefers-contrast: more` firms text and hairlines; `forced-colors` keeps every control visible.

### 3.5 Depth: four levels, and materials only on what floats
| Level | Used for | Shadow |
|---|---|---|
| 0 | the desk itself | none |
| 1 | cards and notes at rest | a 1 px contact shadow and a 3 px soft one |
| 2 | a card you've picked up, menus | 6–16 px soft |
| 3 | sheets and dialogs | 16–40 px |
| 4 | something being dragged | 32–80 px, and the card tilts 1–2° |

- Shadows are tinted toward the paper, never grey.
- **Frosted material** (blur 20–30 px, saturate 180 %) only on the dock, the rail on scroll and sheets, because they float over moving content. Never one frosted layer on another, and never on cards. Only Chromium honours the system's `prefers-reduced-transparency`, so Profile → Appearance also gets a **Reduce transparency** switch that makes them solid everywhere.
- In dark mode, raised surfaces get lighter rather than casting bigger shadows, with a faint light hairline.

### 3.6 Motion: springs as tokens
| Token | For | Value |
|---|---|---|
| `--instant` | colour and opacity on hover | 100 ms ease-out |
| `--press` | the press itself | 100 ms down, spring back on release |
| `--spring-micro` | toggles, ticks, chips | ≈300 ms, no bounce |
| `--spring-swift` | menus, popovers, slips | ≈440 ms, no bounce |
| `--spring-smooth` | sheets, pages, the drawer | ≈500 ms, no bounce |
| `--spring-release` | after a drag or a flick | ≈540 ms, bounce 0.15–0.25 |
| `--ease-out` | everything with fixed ends | `cubic-bezier(0.22, 1, 0.36, 1)` |

- Springs are baked into CSS `linear()` easings (second-nature's `springToCSS`), so most motion needs no JavaScript. `linear()` can't carry a finger's speed or change target mid-way, so anything a finger drives uses the JavaScript spring (section 5), time-based so it is right at 60 Hz (Safari's cap) and 120 Hz alike.
- Follow-up steps start at a spring's *perceived* duration, not when it finally settles.
- Under reduced motion every spring becomes a 120–200 ms fade; travel and bounce go.
- **Never `ease-in` on anything that answers you. Never `transition: all`. Only `transform` and `opacity` move.**

---

## 4. Layout: one desk, every screen size

### 4.1 Page widths: three, and one left edge
Every page is built from the same frame: the rail, the page, the dock.

| Width | Max | Pages |
|---|---|---|
| **Reading** | 680 px (≈65ch) | Card page, documents, profile, sign-in, settings |
| **Working** | 1040 px | Desk home, Logbook, Drawer, admin pages, list view |
| **Wide** | the whole page, with 24–32 px edges | Board, calendar, timeline, rooms |

- Reading and Working pages share **one left edge**: the column is centred in the space beside the rail, and a reading page sits on the same left line as a working page would. Titles no longer jump between pages.
- Every page starts with the same **page head**: the page's object (the illustrated icon), the title in Title 1, at most one primary action on the right. Same height, same baseline, on every page.
- On ultrawide screens (over 1600 px), the Working width stays put and the extra room becomes calm margin. Boards may grow to 1800 px, then centre.

### 4.2 The dock gets its own room
- Every page reserves space at the bottom: dock height + 16 px + the phone's safe area (`env(safe-area-inset-bottom)`). Nothing sits under the dock again.
- Slips (toasts) appear **above** the dock, in the same column, never covering a row you're reading. They stack, and the newest one pushes the others up with a spring.

### 4.3 Sizes, decided by space, not devices
Container queries on the page (not the window), so the same component looks right in a side panel or full screen.

| Class | Width | What changes |
|---|---|---|
| Compact | under 600 | The rail hides; the dock's left button opens **Places** as a sheet. Card pages and menus become bottom sheets. One column. |
| Regular | 600–1024 | The rail shows icons only. Sheets become side panels on the right. |
| Wide | over 1024 | The rail shows, panels sit beside the content, boards show 4+ columns. |

- `dvh`/`svh` instead of `vh`. `overscroll-behavior: contain` on panels and sheets so the page behind never scrolls.
- Touch targets 44 × 44 px on touch, 28 px on a mouse; hit areas grow invisibly where the drawn control is smaller.
- Landscape phones and foldables: the dock moves to the side when the height is under 500 px.

---

## 5. Physics: things move like things

One small motion module, `src/lib/physics.ts`, adapted from second-nature's `physics.js` (MIT, credited). It gives a spring solver, interruptible `animate()`, a full `draggable()`, rubber-banding, momentum projection and velocity tracking. Desk already has bits of this spread around the notes and drag code; they all move onto the one module.

### The rules
1. **While your finger or mouse is down, the object follows 1:1.** No easing, no lag.
2. **On release, it lands where it was going,** not where you let go: project the velocity forward (rest ≈ position + velocity × 0.5), pick the nearest stop.
3. **Edges stretch, they don't stop dead.** Rubber band `(1 − 1 / (x·0.55/d + 1)) · d` on board scrolling past the first and last column, sheets pulled past fully open, the drawer pulled past its end, the timer dial past 0 and 120.
4. **Anything you can grab can be caught mid-flight.** Every animation is interruptible and keeps its speed when you take hold of it again.
5. **Bounce only where you supplied the energy:** a flicked card, a thrown note, a released sheet. A sheet opened by a button doesn't bounce.

### Where it shows
| Moment | Today | After |
|---|---|---|
| Opening a card | lifts off the board (a FLIP animation) from the wrong corner radius, under an undimmed rail | the same lift, done with a shared-element view transition, matched radius, the rail dimmed; closing puts it back in its slot |
| Card on a phone | floating box | **bottom sheet with two detents** (half, full); pull down to put it back; the board shrinks back slightly behind it, like a stack of paper |
| Dragging a card | lifts (−1.6°, scale 1.035), then settles | keeps that, on depth level 4; neighbours **part like paper on a table**; on release it lands where it was heading, with the release spring |
| Flicking a card on a phone | — | flick left or right to move it one column; velocity decides, not distance |
| Board scroll | stops at the ends | rubber-bands at the first and last column |
| Drawer | a page | **slides out from the bottom of the rail like a real drawer**, with a little weight at the end of its travel |
| Moving between pages | blur and rebuild of the whole page, 420 ms | React 19.3's `<ViewTransition>` (Desk already has 19.3.1), 200 ms: the page head stays put while the content below crossfades with a 4 px rise. Keyboard navigation stays instant |
| Checking a card off | glides to the bottom | the tick **draws itself** (stroke, 180 ms), then the row glides down with a spring |

---

## 6. Feedback: every touch gets an answer

### 6.1 Every control has every state
Rest, hover (mouse only), focus (`:focus-visible`), pressed, busy, done, failed, disabled. One component per kind: **one** button, **one** field, **one** menu, **one** sheet, **one** switch, **one** segmented control, **one** slip. The audit lists today's duplicates (section 2b).

- **Answer on the way down,** within 100 ms: press scales to 0.97 with the shadow tightening, then springs back on release.
- **Hover only where there's a mouse:** all 162 hover rules move inside `@media (hover: hover) and (pointer: fine)`. Touch gets the pressed state instead.
- **Busy without spinners where the shape is known:** skeletons in the final shape, shown only after 300 ms, so quick loads show nothing at all.
- **Undo instead of "Are you sure?"** everywhere except deleting forever, which keeps hold-to-confirm.
- **Confirm in place before using a slip:** the button becomes a tick for 1.2 s, the row moves to its new place, the count ticks up (`useOptimistic`). Slips are only for things that happen out of sight, or that offer Undo, and a slip with an action doesn't vanish on a timer while you're still reading it; it leaves when you act or move on.
- **Long-press (500 ms) or right-click opens a card's menu**, and every gesture has a visible button too.

### 6.2 One feedback vocabulary
`feel('selection' | 'light' | 'medium' | 'success' | 'warning' | 'error')`. Desk already has `feel()` with 10 vibration patterns, called from 38 files; it narrows to this vocabulary:
- **Visual, always.**
- **Haptic** where a physical thing would click, only on the frame it happens: a card landing in a column, a dial detent, hold-to-confirm completing. Chrome on Android vibrates (10 ms). Firefox removed vibration in 2024 and Safari never had it; the iPhone trick of clicking a hidden switch was patched in iOS 26.5, so it's out, and the copy of that trick in `src/lib/feel.ts` comes out too. On iPhone, Desk's real on/off settings become native `switch` inputs, which give a real click when *you* flip them. The desktop app can add trackpad haptics on a Mac later.
- **Sound, rarely and quietly** (since 18 Dec 2026, real recordings: see [docs/sound.md](sound.md); this first version was synthesised with Web Audio, no files to load), 20–80 ms, peaking around −24 dB, and **off until you turn it on** (Profile → Sound). On Safari it's set to *ambient*, so it mixes with your music and respects the silent switch. Every sound has a visual twin. Desk already synthesises tones and paper rustles, off by default; they're tuned to these limits. Paper slide for a card landing, a pencil tick for done, a soft wooden knock for a drawer closing, a brass tick for the timer. Never on errors.

---

## 7. Simplicity: one thing at a time

Each screen is asked: remove, let the system decide, wait until asked, or merge.

### Desk (home)
- Keep: the date, Up next, Later today, This week, Inbox.
- **"Bring 1 overdue to today"** stops being a red link beside the greeting; overdue cards get a quiet mark, and one "Bring overdue to today" sits in Up next only when it applies.
- **Focus and Done** under Up next become the one primary action (Start) and a tick.
- **This week** becomes a single strip of seven days with dots; you open a day to see its cards. It stops competing with Later today.

### A space
- **One header row:** the space's object and name · the view switch (Board, List, Table, Calendar, Timeline) · **Share** (the one primary action) · a **⋯** menu.
- Into the ⋯ menu: Team tools, Room, Fields, Archive.
- **Find, Filter and Tracing paper** become one **search field that understands filters** ("urgent", "@nirmal", "due fri"), with Tracing paper as a toggle beside it.
- On a phone: name and ⋯ on one row; the view switch scrolls sideways under it; that's all.

### Card sheet
- Title, the tick, the date and person as chips, steps, notes, activity. Everything else (fields, links, code, approvals) waits behind "More", and appears inline once it has a value.

### Drawer
- **Restore** is the only button. Delete forever moves to a swipe (phone) or the row's menu (desktop), and keeps hold-to-confirm.

### Rooms
- Joining shows the room's name and who's in it, with your name filled in when you're signed in, so "Walk in" is one tap.

### Account
- The Account dialog that holds everything becomes a **Profile page** (section 9).

### Templates: see it before you start, make it yours in one sheet
Desk has six starting points today (Plain, Software team, Product roadmap, Client work, Content calendar, Hiring), but each is only a name and a list of columns: you can't see what you'll get, and you can't adjust it before it's made.

**1. A gallery that shows, not tells.** "New space" opens a row of templates, the centred one forward and the others falling back (the carousel depth from the reels). Each is a **live miniature of the real board**, drawn with Desk's own cards and its example work, so you know what it is before reading a word. Arrow keys and swipes move through it; Enter picks.

**2. "Make it yours": one sheet, a live preview beside it.** Every choice already has a good default, so **Create** works straight away. Each change shows in the preview as you make it:
- **Name, object and colour.** The name is suggested from the template; the object comes from the rail's set.
- **Columns.** Rename in place, drag to reorder, add or remove. Desk keeps a Done column, and says so.
- **Fields.** Switches for what this template suggests (Priority, Points, Client, Due, Owner…), each shown on the preview's cards.
- **Views.** Board, List, Table, Calendar, Timeline: tick what you want; the first is where the space opens.
- **Team tools** (sprints, points, insights) on or off.
- **Start with examples** on or off. Examples are marked as examples on each card, and one "Clear the examples" slip removes them all at once.
- **Who it's for:** just me, my team, or with a client. "With a client" sets the client up as a commenter, who sees cards but can't move them.

**3. Templates for the people Desk is for** (product and tech teams of 10–200, their clients and executives). The example cards in each read like real work in that kind of team, never placeholder text:

| Template | What it gives you |
|---|---|
| Plain | To do, Doing, Done. Nothing else |
| Sprint | Backlog to Done, points, a two-week sprint, review column |
| Product roadmap | Ideas to Launched, area and confidence fields, timeline view |
| Bug triage | New, Confirmed, Fixing, Shipped; severity; a request form for reporting bugs |
| Launch checklist | Grouped steps with owners and a launch date; calendar view |
| Client project | Briefed to Done, a "With the client" column, client as commenter, weekly hand-over |
| Weekly update for leaders | Wins, risks and asks as three columns, a one-click summary for executives |
| Goals | Goals with progress rings and the cards that serve them (the Overview view) |
| Hiring | Applied to Decided, role and stage fields, interview kit as a document |
| Content calendar | Ideas to Published, channel field, calendar first |

**4. Your own templates.** "Save as a template" on any space keeps its columns, fields, views, rules and (optionally) its cards. In an organisation, admins can share templates with everyone and choose which one new spaces start from.

**5. Documents too.** New documents offer a few starting pages (meeting notes, a spec, a retro, a decision record) with the same live preview.

This lands in **D2** (gallery, sheet, the new templates) and **D3** (shared organisation templates, which need the admin pages).

### Knocks: invites and notifications
A notification in Desk is a **knock**: someone at your door. It should be rare, unmistakable and calm.

**What counts as a knock.** Only what's addressed to *you*, with sound reserved for what can't wait:
| Kind | Sound | Where it shows |
|---|---|---|
| Someone calls you into a room or a call | the ring (below), up to 30 s | the knock slip, the computer's own notification |
| Someone mentions you, assigns you, asks for your approval | one soft tap | the knock slip, then *For you* |
| A card you follow changes, someone joins your space | none | *For you* only, gathered into the digest |
| Your focus timer ends | the timer's own brass tick | the dock |

**The knock slip.** One small paper slip, the same one every time, drops into the bottom stack above the dock: the caller's face, one line ("Asha is calling you into **Strategy room**"), who's already inside, and two plain buttons, **Join** and **Not now**. While it rings, the slip's edge drains like a fuse, and the slip leaves on its own after 30 s. "Not now" offers a quick reply ("In 5 minutes", "Can't today") that the caller sees at once. A missed call becomes a folded note in *For you*. No bell icon, no red badges: unread notes show as a note peeking under the rail's door.

**On your computer, even when Desk is closed.**
- **While Desk is open** (even in a background tab): a native notification on macOS (Notification Center) and Windows (Action Center), with **Join** and **Not now** buttons where the browser supports them (Chrome and Edge do; Safari shows the banner only). Desk plays its own sound and marks the system banner silent, so you never hear two.
- **When Desk is closed:** web push, the browser's own free push channel (Chrome, Edge, Firefox, and Safari on macOS 13+). The server signs each push with its own key and encrypts it end to end, so the browser maker's push service carries it but can't read it. A server admin can turn web push off entirely.
- **In the desktop app:** native notifications through Tauri, with Desk's own sound where the system allows it (macOS yes; Windows only plays system sounds for unpackaged apps).
- **Honest limit:** browsers don't let a website choose the system notification's sound. When Desk is fully closed, the computer plays its standard notification sound; Desk's own tone plays whenever Desk is open in any tab, or in the desktop app.
- Permission is asked **at the moment it matters**: the first time someone calls you, or when you turn on "Tell me when I'm away", never on page load.

**Calm by default.**
- **Focus holds knocks.** While the kitchen timer runs, knocks wait until your break, except calls from people you mark as "always let through".
- **Quiet hours** (from your profile), and **mute a space** or **mute a room** for a day, a week or for good.
- Everything else gathers into the calm inbox and the daily digest.

**The sound: Desk's own.** Not a synth blip, not a marimba chime, not a hotel desk bell. Desk's rail is a row of porcelain keys, and its rooms have doors, so the sounds come from those two objects:
- **The tap** (mentions, approvals): a felt-tipped mallet on a small porcelain bowl. One strike, its inharmonic ring decaying naturally over about 600 ms, a little warm wood in the transient, a hint of the room around it.
- **The ring** (calls): two soft knuckle knocks on a wooden door, then the porcelain answers. It repeats gently every 4 seconds, a little quieter each time, and stops after 30 s or as soon as you answer.

How it's made (superseded 18 Dec 2026: the knocks are now real recordings, see [docs/sound.md](sound.md)): rendered by Desk's own foley engine (`src/rooms/sound/foley.ts`, since removed), which already models struck objects from measured vibration modes. Nothing is a sample, so there are no audio files to license. The rules:
- Nothing above about 6 kHz (no sparkle that pierces), with the fundamental of the bowl around 700–900 Hz.
- A natural decay, never a hard cut-off; peaks around −18 dB so it sits under music rather than over it.
- No two notifications in a row sound identical: each strike varies very slightly in force and position, the way a real one would.
- On Safari the audio session is *ambient*, so it respects the silent switch and mixes with your music.
- Rendered once into a buffer when Desk starts, so it plays the instant it's needed.
- Exported as WAV for the desktop app.

**I can't hear what I make.** So this phase renders **three candidate tones** (different bowls, mallets and rooms) to WAV files and a small listening page. You choose by ear, and the chosen one becomes Desk's sound.

**Server work.** An `invite` that the server sends to a person (to a room or a call, signed like today's call passes), push subscriptions per device, VAPID keys generated and kept by the server, and delivery that follows each person's quiet hours, focus and mutes. All free: web push needs no paid service.

---

## 8. The world of Desk: real-world metaphors

The rule: **metaphors live in behaviour and in a few quiet illustrations, never in costume.** No fake leather, no wood-grain backgrounds, no stitched edges. A card *behaves* like card stock; it doesn't wear a texture. Frequent actions stay fast; character goes to rare moments.

| Place in Desk | Real object | How it behaves |
|---|---|---|
| The page | **the desk surface** | The warm paper background; things placed on it cast soft contact shadows |
| The rail | **porcelain keys on a shelf** (exist) | Each space is its object (magnifier, crate, briefcase, cap); the light glides to the current one; hovering lifts it 2 px |
| Cards | **index cards** (partly exist: lift, tilt, aged dog-ears) | Lift when picked up, tilt slightly when dragged, part their neighbours, land with a soft settle |
| Sticky notes | **sticky notes** (exist, real paper physics in WebGL) | Peel, breeze and stick stay; tidy-up carries them home; dropping one on the torn calendar pages dates it |
| Inbox | **a letter tray** | New items slide in from the top; zero inbox shows an empty wire tray |
| Notes slipped under the door | **a folded note** (exists) | Slides in from the bottom edge, unfolds when opened |
| Drawer (archive) | **a desk drawer** | Slides out with weight; things put away drop in; delete forever is a **shredder** with hold-to-confirm |
| Focus timer | **a kitchen timer** (exists; the dock edge turns gold while focusing) → a real dial | Turn the dial to set (detents every 5 minutes, a tick each), it winds back as time passes; finishing gives one soft ding (if sound is on) |
| Theme switch | **the desk lamp** (exists) | Click the lamp and dark mode peels away like a film from the corner, as today; on phones a small pull-chord |
| Logbook | **a bound notebook** | A ribbon marks this week; the week's bars are ink strokes that draw in once per visit |
| Tracing paper (try a plan) | **vellum** (exists) | A translucent sheet slides over the board; pressing it down merges the plan with a soft press |
| Share | **a key on a tag** | The invite link is a key tag with the role written on it (Can edit, Can comment, Can view) |
| Rooms | **a door** (exists: shut, ajar, open, knock) | The join step shows the nameplate and who's inside; people in the room are name tags on the hooks |
| Profile | **your ID badge** | A card with your photo or initials, name and colour; flip it for security details |
| Admin (organisation) | **the front desk** | People, teams, keys (roles) and the visitor book (audit record) |
| Admin (the server) | **the building's plant room** | Calm dials for health, storage and connected people |
| The dock | **a hand of cards** (exists, fans out) | Stays; it becomes the one bottom stack that everything else lines up above |
| Hand-over and next-line | **a handwritten slip** (exist) | Stay; they join the bottom stack instead of their own offsets |
| Slips (toasts) | **a receipt slip** | Slides up from the dock, tears away when swiped or done |
| Undo | **an eraser** | The undo slip carries a small eraser mark; Ctrl+Z works everywhere |
| Empty states | **a clean desk** | One line drawing, one sentence, one button |
| Loading | **paper sliding in** | Skeletons in the shape of what's coming; no spinners where the shape is known |

### A second lens: antialgorithm
[antialgorithm](https://github.com/mankidev/antialgorithm) (MIT) checks every open creative choice against the first, most average pick. For Desk that means:
- **Each look comes from Desk's own world, with a reason.** The warm paper ground is earned because Desk *is* a desk of paper things. It doesn't become the answer for everything: a room takes its ground from the room (its light at that hour), the Logbook from ink, the server admin from the plant room. Paper chosen only because it reads as "not made by a machine" is a default too.
- **No default app shell.** No top bar with search, bell and avatar; no row of stat cards. The server admin's overview is one plain statement in large type ("Everything's running", or what isn't) with the exact figures small beside it.
- **Options that differ in kind.** Every moment in D5 is checked with one question: could it belong to any other product? If yes, it's reworked.
- **Words that only Desk could say.** No "seamless", "supercharge" or "unlock"; empty states say something true about that place.
- **Working parts stay plain.** Buttons, fields, labels and data are never roughened or themed. Character lives in the surfaces and the moments.

---

## 9. Accounts: a front door, a profile, and admin pages

Desk's account engine is already strong: password, two-step codes, passkeys, the places you're signed in, export, delete, and company sign-in. What's missing is the *rooms* for them. Today everything is stacked in one Account dialog, and there's no admin for the server as a whole.

### 9.1 The front door (`#signin`, `#signup`)
A full page at the Reading width, not a dialog. The Desk mark, one sentence, and:
1. **Email first.** Type your email; Desk decides what comes next.
   - If your company signs in through Okta, Google or Microsoft (a proved domain), it goes straight there.
   - If you have a passkey, your device offers it.
   - Otherwise a password, or "Email me a link" when email is set up.
2. **Passkey** as a single button for people who have one.
3. Creating an account asks for **name and email only**, then a password or passkey. Colour is picked for you (you can change it on your profile).
4. Forgotten password, verify email and invite pages share the same frame.
- Fields are 16 px, labels above, errors under the field in plain words. Wrong password doesn't say whether the email exists.
- Signed out, Desk still works on this device as it does now; the front door is for sharing and other devices.

### 9.2 Your profile (`#me`)
A page at the Reading width, with **your ID badge** at the top (photo or initials, name, email, colour). Sections down the page, each a grouped list:

| Section | What's in it |
|---|---|
| **Profile** | Name, photo (new, optional, resized in the browser, stored on your server), colour, pronouns (optional), time zone (detected) |
| **Sign-in & security** | Password, two-step sign-in, passkeys, **the places you're signed in** (with "Sign out everywhere else") |
| **Notifications** | What reaches you, quiet hours, the email digest |
| **Appearance & feel** | Lamp (light, dark, follow the system), sound on or off, haptics, reduce motion and reduce transparency (both follow the system by default) |
| **Rooms & calls** | Today's room settings (camera, mic, captions) |
| **Connected apps** | API tokens, calendar addresses, MCP (today's "Tools") |
| **Your data** | Download everything, delete account (hold to confirm) |

Your organisations are listed under the badge, each with your role and a way into it.

### 9.3 Organisation admin (`#org-<id>`): the front desk
It exists today with People, Teams, Spaces, Rules, Sign-in and Record tabs. It gets the same page frame and grouped lists, and:
- **Only owners and admins see the admin sections at all.** Members see People and Teams, read-only. The server already refuses admin actions to members; the page stops showing them.
- People: search, filter by role, invite by email or link, change role, switch someone off, and see where they're signed in (sign them out).
- Visitor book (audit record): search and filter by person and action, export.

### 9.4 Server admin (`#admin`): new
For whoever runs this Desk server. **Invisible to everyone else:** no menu item, and the server answers 404 to anyone who isn't a server admin.

| Section | What's in it |
|---|---|
| **Overview** | Health (the existing status numbers), people online, rooms open, storage used, last backup |
| **People** | Every account on the server: search, switch off or on, sign out everywhere, send a reset link, make or remove a server admin |
| **Joining** | Who may create an account: anyone, invite only, or only these email domains |
| **Organisations** | Every organisation, its owners and size |
| **Setup checks** | Email, AI, captions, calls (LiveKit), HTTPS address: each says *working*, *not set up*, or *failing, and why*, with a "Send a test" button |
| **Backups** | The nightly copies, and "Back up now" |

**Who is a server admin** (decision 1, decided): the people listed by email in `DESK_ADMINS`, once their account has proved it owns that email. Server admins can make others admins from the People section. Server-side, this is one migration (a `server_admins` table), one `server/admin.ts` route file, every action written to the audit record, and tests that a non-admin gets 404 from every admin route.

---

## 10. Speed: nothing waits

**Budgets, checked in CI by the browser tests:**
- Every tap answers within 100 ms (INP under 100 ms on this PC, under 200 ms on a 4× slowed CPU).
- No frame over 50 ms while dragging, scrolling or opening a sheet (Long Animation Frames API in the speed test; Chrome only, which is what the tests run).
- Heavy work after a tap yields first (`scheduler.yield()`), so the answer paints in the same frame.
- First load under 300 kB of script compressed for the Desk home (today 270 kB plus what it pulls in).

**How:**
- **Split the first load:** the command menu, organisation and admin pages, profile, importers, rules editor and AI drawing all load on first use, not up front. The document editor and calls are already split.
- **Only `transform` and `opacity` move.** The 11 `width` transitions become `scaleX` on progress bars.
- **`content-visibility: auto`** on board columns and Logbook days off screen. Board, table, list, drawer and timeline already draw only what's on screen (`Windowed.tsx`); the Logbook, organisation people, inbox and room chat join them, and the Logbook's stagger is capped to the first screenful.
- **No blur on page changes,** and the page isn't rebuilt from scratch on every view switch.
- The dock's always-on frosted glass stays (it's the one place it earns it); the music glow's endless 44 px blur loop pauses when the music does.
- Hover shadows on board cards fade a ready-made shadow layer's opacity instead of redrawing the shadow.
- **React 19:** `useTransition` for view switches and filters so typing never waits for the board to redraw; `useDeferredValue` for search.
- **Preload on intent:** hovering or pressing a space on the rail starts loading it before the click lands.
- `will-change` only during a drag, removed afterwards.

---

## 11. The little things

- The text caret, selection colour and focus ring all use the accent, softened.
- Scrollbars thin and quiet, only while scrolling, on Windows and Linux.
- Numbers that change (timer, counts) never jiggle: tabular figures, and counts roll rather than jump.
- Dates read like a person would say them: "Fri", "Tomorrow 5 pm", "Last Tuesday".
- No empty page ever: every list has a one-line empty state that says what to do.
- Titles are trimmed by meaning, not by the edge: long card titles wrap to two lines, then fade, with the full title on hover or focus.
- The tab title and favicon change during focus ("12:40 · Market sizing").
- Keyboard: every action has a shortcut shown in its menu; `?` shows them all.
- Right-to-left mirrors the layout but not the clock or the timer dial.
- Printing a board or the Logbook gives a clean page.

### From the two reference reels
Two short videos of craft details, each mapped to where it belongs in Desk, and changed where a straight copy wouldn't suit a calm desk.

| Idea | In Desk | Phase |
|---|---|---|
| Dark-mode wipe | Already there: the lamp peels the dark away like a film. Stays | — |
| Number odometer | Counts that change (Logbook total, column counts, the timer) roll digit by digit, tabular figures, no blur | D1 |
| Text decode | Not the scramble (it reads as a terminal, not a desk). Its idea, text arriving visibly, becomes **ink settling** for words the AI writes on tracing paper | D5 |
| Drag lift | Already there (−1.6°, lift); gets the depth level and the landing spring from §5 | D1 |
| Avatar fan-out | The stacked faces on a shared space or room spread apart on hover or focus, each with its name | D2 |
| Toast stack | Already there; becomes the one bottom stack above the dock | D0 |
| Swipe actions | On phones, swipe a row: right to finish, left to put it in the drawer. Long-press menu as the visible twin | D1 |
| Checkmark draw | The tick draws itself (180 ms), then the row glides | D1 |
| Carousel depth | The starting-points gallery for a new space, and the room ambience picker: the centred one forward, the others falling back | D2, D5 |
| Delete collapse | Archiving or deleting closes the gap with a spring, the way finished rows already glide | D1 |
| Sticky action bar | The card sheet on a phone keeps its one action (Done) pinned above the home bar; request forms keep Send in reach | D2 |
| One primary button | §3.4 and §7: one accent action per view | D0–D2 |
| Total price upfront | No prices in Desk, but the same honesty: say the whole effect before committing. "Archive 12 cards", the import preview, tracing paper showing exactly what pressing down will change | D2 |
| Live preview | Space icon and colour, your badge colour, rules showing which cards match right now as you edit them | D2–D3 |
| Forgiving search | The command menu and smart search tolerate typos and partial words, ranked locally, no new package | D2 |
| Icons need labels | The view switch stops hiding names on inactive tabs; the rail names each object in its peek; icon-only buttons get visible labels on phones | D2 |
| Inline validation | Sign-in and forms check each field when you leave it, with a quiet tick when it's right | D3 |
| Autocomplete | Every sign-in and profile field gets its `autocomplete` value (email, name, current and new password, one-time code), so password managers and passkeys just work | D3 |
| Smart defaults | Dates read from what you type (exists), a colour picked for you, the last view you used, the room settings you chose last time | D2–D3 |
| Recently viewed | The command menu opens on what you touched last: cards, spaces, rooms, documents | D2 |

---

## 12. Phases

Each phase is a commit on its own, with screenshots at 360, 390, 768, 1024, 1440, 1920 and 2560 px, light and dark, and every browser suite, axe and `audit.mjs` run.

| Phase | What | Done when |
|---|---|---|
| **D0. Foundations** | Tokens in `src/styles/tokens.css` and the page frame in `src/styles/frame.css`; the repeats that fold safely folded (the rest, tangled with phone overrides, fold screen by screen in D2, where the rest of `styles.css` is split up); tokens (space, radius, type, colour roles, depth, motion, z-index), continuous corners, the page frame (three widths, one left edge, page head), the dock inset, hover gated to mice, 16 px fields, `dvh`, no `ease-in` on responses, the tracing-paper mark as a button, the bugs in 2b, one bottom stack | audit: 0 *breaks trust*, under 10 *feels cheap*; all pages share one left edge in screenshots |
| **D1. Physics and feedback** | `physics.ts`, one press behaviour, springs as CSS, sheets with detents, rubber bands, View Transitions between pages and card ↔ sheet, the feedback vocabulary, sound (off by default) | the drag, sheet and travel tests pass; no long frames during a drag |
| **D2. Screens** | Desk home, the one-row space header and smart search, board, card sheet, list and table, calendar, Logbook, Drawer, Rooms join, command menu, slips above the dock, **the template gallery and "Make it yours" sheet, and the new templates**, and **the states pass** (below) | each screen matches its section above at every width |
| **D3. Accounts and admin** | Front door, profile page (with photo, time zone, notifications, appearance), organisation admin restyled and hidden from members, server admin (owner's email from `DESK_ADMINS`), setup checks, **shared organisation templates** | non-admins get 404 from every admin route (tests); sign-in, reset and invite flows pass in the browser on both databases |
| **D4. Knocks** | Invites to rooms and calls, the knock slip, native notifications (open tab, web push, desktop app), focus and quiet hours, mutes, three candidate tones for you to choose by ear | an invite reaches another signed-in browser in under a second and its computer's notification centre; nothing sounds while focusing; push can be turned off by a server admin |
| **D5. The world** | The timer dial, the drawer, the shredder, the letter tray, the notebook ribbon, the key tag, the door, the ID badge, receipt slips, empty-state drawings | each moment works with a keyboard and under reduced motion |
| **D6. Speed and the details pass** | Split the first load, virtual rows, preloading on intent, content-visibility, the little things list, a final second-nature critique | the speed budgets pass on a 4× slowed CPU; axe 0; audit 0 *feels cheap* |

**Where D2 landed.** Built: the one-row space header with ⋯, labelled view tabs; the Desk home (quiet overdue, one Start, the week strip); one switch, one menu surface, one segmented control, one button family; the Drawer with Restore alone; the room door naming its room; the command menu opening on what you touched last and forgiving one typo; the states pass with its own browser suite; templates with a live preview, "Make it yours", nine templates and examples you clear in one go. **Moved to D6:** typed filters in the find field ("urgent", "due fri"), the avatar fan-out, the card sheet's "More", and splitting the rest of `styles.css` while folding its 42 tangled repeats.

**Where D3 landed.** Built: the front door as a page (inline checks, back to where you were, no colour question), the profile page with your badge and photo, name, colour, organisations, lamp, sounds, haptics, *reduce transparency*, your desk, connected apps, security and data; server admins from `DESK_ADMINS` once proved, plus a one-time setup code in the log for servers without email, and admins made by admins; the admin page (one plain statement, people, who may join, organisations, setup checks, backups), every action written to the record and 404 for everyone else; photos checked by their bytes and shown only to people signed in; templates saved from any space and shared by organisation admins. Organisation pages already kept admin controls from members. **Not yet:** pronouns and time zone on the profile (time zone is read from the device), notification settings (they arrive with D4).

**Where D4 landed.** Built: calling someone into a room (only people you share a space or organisation with; never a private room, whose key mustn't pass through the server), the knock slip with its fuse, Join, Not now and a word back, missed calls in For you; a soft tap for what's addressed to you; system notifications while Desk is open but hidden (silent, with Desk's own sound) and web push when it's closed (RFC 8291 encryption and VAPID signing on Node's own crypto, no package), forgotten when a browser says the device is gone, off with `DESK_PUSH=off`; quiet hours (in your own time zone) and "calls ring even while I focus"; three candidate tones rendered by the foley engine, all peaking at −18 dB with under 1% of their energy above 6 kHz, chosen in your profile. **Simplified:** "calls ring through focus" is one switch for everyone rather than a list of people; mutes per space and room wait for D6. **Chosen by ear:** Drop, a drop of water into a porcelain bowl, is Desk's sound (Porcelain and Brass stay as choices in your profile). **Needs a person:** hearing push on a real Mac and Windows machine.

**Where D5 landed.** Built: the kitchen-timer dial (sixty minutes a turn, a detent and a tap every five, arrow keys too); slips that tear away when flicked and spring back from a nudge; the Drawer sliding out with weight; a ribbon marking today in the Logbook's week; share links as a key on a tag naming the role; words the AI writes on tracing paper settling in like ink; new letters sliding into the tray; faces on a shared space fanning out; the centred choice coming forward in the phone's template row. All still under reduced motion. **Not built:** a shredder for deleting forever (it would be costume: hold-to-confirm already says it), a room's nameplate and coat hooks (the join step names the room; who's inside needs presence before joining), and a carousel for the ambience picker.

**Where D6 landed.** The first load fell from 903 kB to 658 kB of script (291 kB to 213 kB compressed, inside the 300 kB budget): rarely visited pages, the call bar and music (with Yjs and WebRTC behind them) and the sound engine now load when needed or once the first screen is up. Command-menu search lower-cases card text once per change instead of on every key and keeps typing ahead of its results; the speed suite passes again. Typed filters in the find field ("urgent", "today", "this week", "done", "waiting", "@name"; quotes search as written). Mute a space for a day, a week or for good: its notices still arrive, quietly. Caret and controls in the accent, thin scrollbars, balanced headings, a clean printed page, Logbook days drawn only when near. The second-nature audit ends at 0 breaks trust, 5 feels cheap (older layout transitions: cursors, the rail's light, timeline bars), 9 polish (mostly clocks, rightly linear). **Not done:** splitting the rest of `styles.css` and folding its 42 tangled repeats (it needs a careful pass with the computed-style check, screen by screen); muting a room; trimming long card titles to two lines.

**The states pass (D2).** Every screen gets every state designed, not left to chance, and checked by a browser suite that captures each one at phone and desktop sizes, light and dark:
- **Loading:** nothing for the first 300 ms; then a skeleton in the shape of what's coming (cards, rows, a document's lines), never a spinner where the shape is known; the old view stays, dimmed slightly, while a view switch finishes.
- **Empty:** one quiet drawing from Desk's world, one true sentence about this place, one action. Never a blank page.
- **Error:** what happened and what to do, in plain words, next to the thing that failed; a way to try again; nothing blamed on the person.
- **Offline:** what still works (everything on this device) and what will catch up later, said once, not on every screen.
- **Signed out / no permission:** what you can see, and the one step that would let you do more.
- **Busy → done → failed:** buttons that change in place (a tick for 1.2 s, or the reason it failed), not slips for everything.
- **Long and short content:** a 200-character card title, a one-letter space name, 0 and 10,000 cards, a name in Arabic.

Order matters: subtraction and foundations first, so motion and metaphors land on a structure that won't move again.

### What only a person can check
How it *feels* in the hand, and whether it works in Firefox and Linux's WebKitGTK (the fallbacks): springs on a 120 Hz phone, haptics on an Android phone, whether the iPhone haptic trick works, sound levels on real speakers, and a session with someone using a screen reader. I'll say which of these were and weren't checked at each phase.

---

## 13. Decisions to make first

1. **Who is the server admin?** *Decided:* the owner's own account, named by email in `DESK_ADMINS` in the server's local settings (`.env`, never committed; the server learns to read it in D3). That email only counts once the account has proved it owns it (verified email or company sign-in), so nobody can claim it by signing up first.
2. **Interface sounds** (paper, pencil, drawer): off until turned on (recommended), or on quietly by default. *Knock sounds* (calls, mentions) are on by default with their own switch, because a call you can't hear is a missed call.
3. **Phone navigation:** keep the dock with a Places sheet (recommended, fewer bars on screen), or a bottom tab bar with four places.
4. **How much character:** behaviour and a few illustrations (recommended), or richer drawn objects (a real drawer, a real dial) on the screens that have them.
5. **Profile photos:** *Decided:* yes. People name themselves once, on their account, and can upload a photo (resized in the browser, kept on their own server) that shows wherever their avatar does: rooms, cards, presence, notes. Signed in, nothing asks for a name again.
