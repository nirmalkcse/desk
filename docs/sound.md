# Desk's sound

Every sound in Desk is a **real recording** of a real object or place, edited with care. Nothing is synthesised
except brown noise, which is noise by nature. This replaces the synthesised sounds of D1 and D4 (sine and triangle
beeps, filtered hiss, a modal "foley" engine): they were tidy but they never sounded like anything you've touched.

## Principles

- **Real objects from Desk's world.** Wood, paper, a felt-tip pen, porcelain, a lamp's switch, a wooden door.
  Premium sound is mostly material: wood, felt, porcelain and brass read as quality; plastic and beeps read as cheap.
- **Comfortable, never sudden.** Every sound gets the comfort curve: a broad dip on the ear's most sensitive band
  (2 to 5 kHz, where fatigue lives), a gentle roll-off above 14 kHz, a touch of low-mid warmth. Attacks are softened
  by a millisecond or two (a fingertip, not a fingernail). Room beds have sudden peaks tamed by a look-ahead dip.
- **Rich, in four layers.** Every interface sound is built like a premium key or a well-made door: a *body* (the
  object's size and warmth, the real hit lowered, a whisper of analogue saturation for richness), a *detail* (the
  contact itself, open to 9 kHz so its grain is heard, arriving a hair after the body: felt first, then the edge),
  a *weight* (a very low recorded thump, felt more than heard: what makes it plush) and a *room* (a wooden salon
  close around it, the faintest bloom of a hall far behind, for depth). A final polish adds low-mid warmth and a
  soft lift of air above 9 kHz.
- **Levelled by loudness, as heard.** A tonal ring and a short tick of the same peak are not equally loud, so every
  interface sound is set by its EBU R128 momentary loudness, quietest first: pen (−40 LUFS), tap and peel (−39),
  stick (−38), drop and warn (−37), lamp (−36), "it worked" (−34), heavy (−33); knocks (−34); the timer's ding
  (−29). Takes vary by ±0.6 dB, as a hand does.
- **Never the same twice.** Each sound has several takes (different source hits, a few cents of pitch, a dB of level,
  layer timing). A press never repeats the take before it. Fast repeats get softer (−2 dB a press, at most −6), the
  way a hand does; a double fire within 30 ms is one sound.
- **A real room.** The interface sounds sit in a small 18th-century wooden salon; the door knocks in a hallway; the
  chime blooms in a hall. Real impulse responses (Voxengo IM Reverbs), baked in offline.
- **3D, honestly.** Browsers can't play Dolby Atmos. What Atmos does on headphones is binaural rendering through a
  head; Desk does that with a measured one (SADIE II, a Neumann KU100). The direct sound comes from where it happened
  on screen (the screen spans about ±22°); its room is all around. Multichannel recordings (ambisonic, four-channel,
  and a 7.1.4 Atmos bed) are rendered through the same head, each channel from where its microphone pointed.
  Profile → Appearance → Listening on: Headphones (3D) or Speakers (plain stereo).

## The sounds

| Moment | What you hear | Made from |
|---|---|---|
| tap (a choice) | a small wooden key | a chess piece seated on a board (body lowered, edge open), a button tick and a pump click for the crisp top, a felt weight; dice for variety |
| it worked (choose) | Felt piano: two soft notes rising a fifth, dampers down; Crystal: a fine glass touched, ringing a true note; Porcelain: a wooden seat, a cup answers | Salamander Grand Piano and a chess piece's thock; a glass and a piano string's resonance; a chess piece and a ceramic cup |
| drop | a card laid on a wooden desk | a page's air and slap, a chess piece low, a cardboard box's body |
| stick / peel | a paper note pressed; lifted | paper crumple, a cardboard body as a palm; the crackle rising, a button's release |
| pen | one felt-tip stroke | a marker writing cursive, softened and lowered |
| heavy | two heavy blocks meet; the floor feels it | cardboard box, chess piece, a recorded low thump (a dropped pipe), seismic rumble |
| warn | two muted knocks on felt | cardboard box low, a little wood |
| lamp on / off | a fine tactile switch thrown up / down: a small bump, a crisp snap, the mechanism, a warm housing, the spring's faint tink | a pump click, a small switch lowered, a button's press, a chess piece and felt weight, a lever switch's spring |
| chime (choose) | piano: one soft note, let ring; clock: an antique clock's deepest strike; bell: a hand bell an octave down; porcelain: a bowl struck twice | Salamander Grand Piano; an antique clock striking; a hand bell; a ceramic cup |
| knock tap (choose) | Drop: a drop into a porcelain bowl; Porcelain; Brass | a cave drip, a ceramic cup; a struck spade, lowered and held |
| knock door | two knuckle knocks on a wooden door, a little to your left | wooden door impacts, damped; a chess piece as the knuckle |

## The focus timer

A real mechanical kitchen timer, heard only at the moments you touch it and in its last minute. During focus it is
silent: that is the point of it.

| Moment | What you hear |
|---|---|
| turning the dial, ± | a ratchet's detent for each step, rising slightly in pitch as you wind further (a tightening spring); a step up rises, a step down falls |
| start | a quick run of the ratchet as it's wound, faster as the hand gets going, then the mechanism catching |
| pause | the escapement braked: a soft catch, darker than the start |
| reset | the spring let run down: the ratchet's clicks slowing and falling, then still |
| the last minute | a clock's tick and tock, two seconds apart and barely there a minute out (−56 LUFS), quickening smoothly to half a second and rising to −40 LUFS (a tap's level, never louder), brightening as it goes; in the last ten seconds the room opens and a soft wooden heartbeat joins each tock; the last tick falls 0.95 s before the end, a held breath, then the bell |
| the end | the chosen ding (piano, clock, bell or porcelain); a break's end is 3 dB softer, and a break only hears its last 20 seconds of ticking |

The last minute is one composed take, scheduled on the audio clock when the block starts (so it keeps time in a
hidden tab) and joined part-way when needed (after a pause, a change of length, a reload). Measured end to end in
the app with a 15-second block: ticks quickening from 0.72 to 0.52 s apart, the breath, the bell at 15.0 s.

## Places

Two real beds each, crossfading to new spots every 20 to 40 s on their own clocks, so a place never audibly loops,
plus real moments around you. Stretches are chosen by measurement (the steadiest 60 s, nothing intruding); rumble
under ~130 Hz is taken out where traffic and wind sat.

| Place | Beds | Moments |
|---|---|---|
| Forest rain | rain on forest leaves (four channels, Norway) · calm night rain | far thunder; a bird answers a finished focus block |
| Forest | a forest edge recorded for Dolby Atmos 7.1.4 · a deciduous wood at noon | birds, a woodpecker |
| Waterfall | a small waterfall recorded as a full sphere (ambisonic, Vermont) · a rocky creek with distant falls | a bird |
| Fireflies | a night wood, wind in the trees · quiet fields with slow cicadas (ambisonic) | tawny owls across the valley |
| Brown noise | generated (it is noise by nature) | none |

## Delivery

- Interface sounds and knocks: **lossless FLAC, 48 kHz / 24-bit**, a mono direct stem (placed in 3D live) and a
  stereo room stem, in three files: `ui` (3.6 MB, loaded when Sound is on), `knock` (0.8 MB, on the first touch),
  `more` (the alternatives, 1.3 MB, only when chosen).
- Places: beds in AAC at 320 kbps (lossless beds would be ~20 MB a take), moments lossless; about 7 MB a place,
  loaded only when that place is chosen.
- Nothing is pre-downloaded when Desk installs for offline use; each file is cached the first time it plays.
- `#listen` plays every sound, before and after, from left and right, and lets you choose the chime and knock by ear.

## Making them

`tools/sound` (Python + numpy + ffmpeg): `cues.py` (interface and knocks), `places.py` (ambience), `hrir.py` (the
head), `scan.py` (measure a recording's events). The recordings aren't in the repository; see `tools/sound/README.md`
and `public/sound/NOTICE.md` for their terms (Sonniss GDC 2024: royalty-free in Desk, not to be sold as they come
or used to train AI; Salamander piano: CC BY 3.0; SADIE II: Apache-2.0).

## Open

- **By ear.** Every level and balance here is measured, not heard. Listen on `#listen` (headphones and laptop
  speakers) and say what to change: each sound is a few lines in `cues.py`.
- **The tap.** It used to be silent (haptics only). It is now a tiny wooden key at −30 dBFS, since it fires on most
  buttons; if it's too much, it can go back to silent in one line.
- **Pencil on paper, and a sticky-note peel,** have no clean source in the bundle; they are shaped from a marker and
  paper crumple. Another free Sonniss year could give better ones.
- **The Atmos forest edge** was recorded on a suburb's outskirts: check it for distant traffic by ear.
