# Plugins

A plugin is **one HTML file**. Add it from a space: **Overview › Plugins › Add one**. Only the space's owner can.

It runs in a sealed frame. It has no network, no storage, no cookies, and can't touch the rest of Desk. It's told what's on the board, and all it can do back is suggest, on tracing paper. A person decides.

```html
<title>How many are late?</title>
<meta name="desk" content="people">   <!-- only if you need it: people, notes -->
<p id="n"></p>
<script>
  desk.board(b => {                    // now, and again whenever the board changes
    const today = new Date().toISOString().slice(0, 10)
    document.getElementById('n').textContent = b.cards.filter(c => !c.done && c.due && c.due < today).length
  })
</script>
```

| | |
|---|---|
| `desk.board(f)` | `f({ cards, columns, people, keep, theme })`. A card has `id title column due start priority (0–4) points done doneAt createdAt waitsFor`, plus `assignee` with **people** and `notes` with **notes** |
| `desk.sketch({ name, why, changes, added })` | Draw a plan. `changes`: `{ id, column, due, start, priority, points, title }`, only what differs. `added`: the same without `id` |
| `desk.open(id)` | Open a card |
| `desk.keep(value)` | Remember something for this space (20 KB), given back as `keep`. Everyone in the space shares it |

Colours to use: `--ink`, `--muted`, `--line`, `--lake`. They follow the theme. Put everything in the one file; images as `data:` addresses. 90 KB at most.

`even-week.html` is a real one to start from.
