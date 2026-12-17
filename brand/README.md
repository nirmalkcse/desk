# The Desk logo

**A clear desk with one thing on it.** The D is the desk. The space inside it is a sticky note with its corner
lifting, and that corner follows the curve of the D. The note is the only thing in colour, and it's turned six
degrees, because somebody put it there.

| File | Use it for |
|---|---|
| `wordmark.svg`, `wordmark-on-dark.svg` | The name. The mark is its first letter, so never put the mark beside it |
| `mark.svg`, `mark-on-dark.svg` | Wherever "Desk" is already written nearby, or space is tight |
| `mark-one-colour.svg`, `wordmark-one-colour.svg` | Print, stamps, engraving. Change the fill to any one colour |
| `app-icon.svg`, `app-icon-full.svg` | App icon, with rounded corners, and full bleed for systems that cut their own |
| `../public/icon.svg` | Browser tab: no fold, fills the square, follows light and dark |

- **Colours:** on light, ink `#1c1a17`, note `#f5cf52`, its back `#fff0bd`. On dark, paper `#eae8e3`, note `#e8ad2e`, its back `#fbdc8a`.
- **Space around it:** at least the width of the note. **Smallest:** mark 16 px, wordmark 16 px high.
- **Please don't** straighten the note, colour the D, add a shadow or outline, or put a tick in it.

Everything is outlines; the letters e, s, k come from Geist SemiBold (SIL Open Font License).
Run `node tools/logo/render.cjs` to make the PNG icons again after changing an app icon.
