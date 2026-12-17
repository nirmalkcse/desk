# Accessibility

**Aim:** WCAG 2.2, levels A and AA. **Last checked:** 18 December 2026.

This is our own check, not an independent audit, and nobody who uses a screen reader every day has tested Desk yet. That matters more than anything below, and it's what we'd do next.

## What's checked, every time

`npm run check:browser -- firm` opens every main screen in Chrome, in light and dark, and on a phone-sized window, and runs [axe-core](https://github.com/dequelabs/axe-core) with all of its WCAG 2.0, 2.1 and 2.2 A and AA rules. Screens: desk, inbox, logbook, drawer, board, list, table, calendar, timeline, overview, documents, backlog, insights, a card, sharing, search, shortcuts, account, connections, an organisation's pages, and status. It finds **no faults**. Automatic tools find roughly a third to a half of real problems.

It also goes through the desk with only the Tab key and checks that everything reached has a name and shows that it's been reached.

## What works

- **Keyboard:** everything has a key or can be reached with Tab. `?` lists the keys. Cards on a board are picked up with Space and moved with the arrows, and each move is spoken.
- **Seeing:** text is at least 4.5 to 1 against its background in both themes. We haven't checked every screen at 200% text size, or looked for every place where only colour carries a meaning.
- **Movement:** if your system asks for less movement, Desk's animations stop.
- **Touch:** what you press is at least 24 pixels across, or has space around it. Cards, columns and the timeline can be moved without dragging.

## What doesn't, yet

- **Rooms.** The shared canvas is drawn, not written, so a screen reader can't read what's on it. Chat, the call and the timer beside it can be read.
- **Sticky notes** can be moved anywhere only with a pointer. The same cards are in the list, where everything can be done from the keyboard.
- **Calls** have no live captions unless someone turns them on (see the README), and they're made by software, so they get things wrong.
- **Language:** Desk is in English only.

Found something that gets in your way? Please open an issue and say what you were trying to do.
