"""Desk's interface sounds and knocks, cut from real recordings (python -I tools/sound/cues.py).

Every sound is a small performance by real objects from Desk's world: wooden pieces on a board, paper, a felt-tip
pen, a porcelain cup, a lamp's switch, a wooden door. Each is built from layers of real takes, made comfortable
(the comfort EQ: a broad dip on the ear's most sensitive band, 2-5 kHz; a gentle roll-off of the air above 14 kHz; a
touch of low-mid warmth), its attack softened by a millisecond or two (a fingertip, not a fingernail), and given a
real warm room (an 18th-century wooden salon, baked in here: the impulse response itself is never shipped).

Several takes of each, slightly different in source, pitch (a few cents), level and layer timing, so no two
presses ever sound the same. Out:
    public/sound/<group>-dry.flac    mono, the direct sound (the app places it in 3D with a measured head)
    public/sound/<group>-room.flac   stereo, the same takes' room (heard around you, not from a point)
    public/sound/sounds.json         where each take sits in those files, and the head's directions
    public/sound/hrir.f32            the measured head's pairs for those directions
All 48 kHz / 24-bit lossless.
"""
import os as _o, sys as _s; _s.path.insert(0, _o.path.dirname(_o.path.abspath(__file__)))
import json, zlib, numpy as np
from lib import *
from sources import S, PIANO
import hrir as HR

# ------------------------------------------------------------------------------------------------ cutting
def clip(name, ss, dur, hp=None, lp=None, ear=-3.0, air=14000, warm=1.0, soft=None, cents=0, fin=0.002, fout=0.03,
         from_onset=True, damp=None, path=None):
    """A region of a real recording, made comfortable. soft=(attack_ms, lp_hz, crest_db|None); damp=(after_ms, tau_ms)
    shortens a real ring (as holding the struck object would)."""
    key = ["dclip1", name, path, ss, dur, hp, lp, ear, air, warm, soft, cents, fin, fout, from_onset, damp]
    def make():
        x = src(path or S[name], ss, dur + 0.25, None, 1)
        if from_onset:
            o = onset(x, -30); x = x[..., max(0, o - int(0.003 * SR)):]
        x = x[..., :int(dur * SR)]
        if cents: x = repitch(x, cents)
        Hs = [comfort_eq(ear, air, warm)]
        if hp: Hs.append(H_hp(hp, 2))
        if lp: Hs.append(H_lp(lp, 2))
        x = spec_apply(x, H_chain(*Hs))
        if soft: x = soften(x, soft[0], soft[2], soft[1])
        if damp:
            p = peak_index(x); n0 = p + int(damp[0] / 1000 * SR); t = np.arange(max(0, x.shape[-1] - n0)) / SR
            g = np.ones(x.shape[-1], np.float32); g[n0:] = np.exp(-t / (damp[1] / 1000)); x = x * g
        return fade(x, fin, fout)[0]
    return cached(key, make)

def texture(x, rms):
    """Level a texture by its RMS where its envelope is within 10 dB of its loudest."""
    en = env_rms(x, 0.05); top = en > en.max() * undb(-10)
    return x * undb(rms - db(np.sqrt((x[top] ** 2).mean()) + 1e-12))

U = lambda r, a, b: float(r.uniform(a, b))
SALON = lambda: ir("French 18th Century Salon", 1.4, hp=200, lp=5500)
HALL = lambda: ir("Highly Damped Large Room", 0.9, hp=160, lp=4500)
OPERA = lambda: ir("Scala Milan Opera Hall", 2.0, hp=220, lp=5000)

# ------------------------------------------------------------------------------------------------ the sounds
CHESS = (0.0, 0.893, 1.976)     # three warm wooden contacts
DICE = (0.122, 2.354)

# Every interface sound is built the same way, the way a premium mechanical key or a well-made door is:
#   body    the object's size and warmth (150-800 Hz): the same real hit, lowered, with a whisper of analogue
#           saturation for richness (odd harmonics, the way tape thickens a sound)
#   detail  the contact itself, kept open to 9 kHz so its grain is clearly heard, arriving a hair after the body's
#           start (a cushioned attack: felt first, then the crisp edge)
#   weight  a very low recorded thump (40-160 Hz) under it, felt more than heard: what makes a sound plush
#   room    a real wooden salon close around it, and far behind it the faintest bloom of a hall, so it has depth
def sat(x, drive=2.0, mix=0.3):
    """Parallel soft saturation: rounder and richer, never distorted (the dry signal stays underneath)."""
    p = float(np.abs(x).max()) or 1.0; y = np.tanh(drive * x / p) / np.tanh(drive) * p
    return ((1 - mix) * x + mix * y).astype(np.float32)

def body(name, ss, cents, lp=1500, hp=110, dur=0.12, soft=2.2, drive=2.0, path=None):
    return sat(clip(name, ss, dur, hp=hp, lp=lp, ear=-2, warm=2.0, cents=cents, soft=(soft, 900, None), fout=dur * 0.45, path=path), drive)

def detail(name, ss, cents, hp=1100, lp=9000, dur=0.06, soft=0.9, from_onset=True):
    return clip(name, ss, dur, hp=hp, lp=lp, ear=-2.5, air=18000, warm=0, cents=cents, soft=(soft, 5000, 14), fout=dur * 0.5, from_onset=from_onset)

def weight(k, cents=-600, lp=160, dur=0.16):
    return clip("BOX", (0.022, 0.309)[k % 2], dur, hp=38, lp=lp, ear=0, warm=0, cents=cents, soft=(3.0, 300, None), fout=dur * 0.5, damp=(20, 45))

PUMP = (0.209, 1.360, 2.036, 3.353)   # a dispenser pump's small, crisp plastic clicks: the finest top detail

def tap(r, k):
    """A choice made: a small wooden key, pressed. Warm body, a clear crisp edge, a soft felt weight under it."""
    hit, c = CHESS[k % 3], round(U(r, -40, 40))
    if k % 4 == 3: hit_src, hit = "DICE", DICE[k // 4 % 2]
    else: hit_src = "CHESS"
    n = int(0.16 * SR); t = 0.008
    dry = place_at(n, [(body(hit_src, hit, c - 520, lp=1500), -28 + U(r, -0.6, 0.6), t, "peak"),
                       (detail(hit_src, hit, c - 80), -23.5 + U(r, -0.8, 0.8), t + 0.0007, "peak"),
                       (detail("BUTTON", 0.0, round(U(r, -30, 30)), hp=1600, dur=0.04), -31 + U(r, -1, 1), t + 0.001, "peak"),
                       (detail("PUMP", PUMP[k % len(PUMP)], round(U(r, -40, 40)) - 200, hp=2500, lp=10000, dur=0.03, soft=0.6), -32 + U(r, -1, 1), t + 0.0012, "peak"),
                       (weight(k), -31, t + 0.002, "peak")])
    return dict(dry=dry, room=SALON, wet=-13, bloom=-30, lufs=-39, peak=-24)

TUNE = ("F#5", "A5", "C6")
def ting(x, note, vel=4):
    """A real click given voice by a real piano string: the click convolved with the string's own sustain (the
    hammer's strike left out), so it rings with a true, soft pitch. ProveniX's 'tuned ting'."""
    s = clip("", 0.12, 0.9, hp=200, lp=7000, ear=-3, warm=0, fin=0.01, fout=0.4, from_onset=True, path=PIANO(note, vel))
    s = s / (np.sqrt((s ** 2).sum()) + 1e-9); y = fconv(x[:int(0.03 * SR)], s)
    return fade(y, 0.002, 0.25)

def success_porcelain(r, k):
    """It worked (Porcelain): a soft wooden seat, then a small porcelain cup answers, its ring carrying a true note."""
    c = round(U(r, -30, 30)); hit = CHESS[(k + 1) % 3]
    cup = clip("CUP", (0.0, 1.646)[k % 2], 0.4, hp=380, lp=8000, ear=-4, air=18000, warm=0.5, cents=round(-450 + U(r, -25, 25)), soft=(1.6, 3500, 12), fout=0.18)
    n = int(0.9 * SR); t = 0.008; t2 = t + 0.048 + U(r, -0.004, 0.004)
    dry = place_at(n, [(body("CHESS", hit, c - 420, lp=1700), -26, t, "peak"), (detail("CHESS", hit, c - 100), -26, t + 0.0007, "peak"), (weight(k, -700), -32, t + 0.002, "peak"),
                       (cup, -25 + U(r, -0.5, 0.5), t2, "peak"), (ting(cup, TUNE[k % 3]), -31, t2 + 0.002, "peak")])
    return dict(dry=dry, room=SALON, wet=-11, bloom=-24, lufs=-34, peak=-20)

def piano_note(note, vel, cents, hold=0.42, lp=7000):
    """One real piano note, played softly, its dampers coming down after `hold` seconds (a felt piano's short,
    intimate note: the hammer's felt and the wood are heard, the sustain doesn't hang)."""
    x = clip("", 0, hold + 0.5, hp=110, lp=lp, ear=-3, warm=1.5, cents=cents, soft=(2.5, 1800, None), fin=0.002, fout=0.001, path=PIANO(note, vel))
    g = np.ones(len(x), np.float32); i0 = int(hold * SR); t = np.arange(len(x) - i0) / SR
    g[i0:] = np.exp(-t / 0.11); return fade(x * g, 0.001, 0.05)

def success_piano(r, k):
    """It worked (Felt piano): two soft notes rising a fifth, close and warm, the key's own wooden thock under the
    first. The pleasant 'done' of a felt piano, played gently, never a jingle."""
    v = (6, 7, 6, 7, 5, 6)[k % 6]; gap = 0.085 + U(r, -0.008, 0.008)
    lo = piano_note("F#5", v, 100 + round(U(r, -4, 4)))          # G5
    hi = piano_note("D#6", max(4, v - 1), -100 + round(U(r, -4, 4)), hold=0.5)  # D6, the fifth above
    thock = body("CHESS", CHESS[k % 3], -900, lp=700, hp=70, dur=0.08, soft=3.0)
    n = int(1.4 * SR); t = 0.008
    dry = place_at(n, [(lo, -24 + U(r, -0.5, 0.5), t, "peak"), (hi, -25 + U(r, -0.5, 0.5), t + gap, "peak"), (thock, -36, t, "peak"), (weight(k, -800), -35, t + 0.002, "peak")])
    return dict(dry=dry, room=SALON, wet=-10, bloom=-19, lufs=-34, peak=-20)

def success_crystal(r, k):
    """It worked (Crystal): a fingertip on a fine glass, and the glass rings out a clear, soft note."""
    c = round(U(r, -20, 20))
    glass = clip("GLASS", 0.0, 0.35, hp=600, lp=8500, ear=-5, air=18000, warm=0, cents=-700 + c, soft=(1.4, 4000, 12), fout=0.15)
    n = int(1.2 * SR); t = 0.008
    dry = place_at(n, [(glass, -26, t, "peak"), (ting(glass, ("A5", "C6", "A5")[k % 3], 5), -24, t + 0.001, "peak"),
                       (body("CHESS", CHESS[k % 3], -800, lp=800, hp=90, dur=0.06, soft=2.5), -37, t, "peak")])
    return dict(dry=dry, room=SALON, wet=-10, bloom=-18, lufs=-34.5, peak=-20)

def drop(r, k):
    """Something lands: a card laid on a wooden desk. The air it pushes, the paper's slap, the desk answering."""
    c = round(U(r, -40, 40)); hit = CHESS[k % 3]
    air = clip("PAGE", (1.505, 0.101)[k % 2], 0.10, hp=400, lp=9000, ear=-4, air=18000, warm=0, cents=c - 200, fin=0.05, fout=0.04, from_onset=False)
    slap = detail("PAGE", 1.196, c - 250, hp=500, lp=9000, dur=0.05, soft=0.8)
    n = int(0.36 * SR); t = 0.08
    dry = place_at(n, [(texture(air, -42), None, t - 0.075, "start"), (slap, -30 + U(r, -0.6, 0.6), t + 0.0008, "peak"),
                       (body("CHESS", hit, c - 500, lp=1400), -27, t, "peak"), (body("BOX", (0.022, 0.309)[k % 2], c - 350, lp=900, hp=60, dur=0.16), -28, t + 0.002, "peak"),
                       (weight(k, -650), -30, t + 0.003, "peak")])
    return dict(dry=dry, room=SALON, wet=-12, bloom=-28, lufs=-37, peak=-21)

def stick(r, k):
    """A paper note pressed flat: the paper's dry crackle, clearly, and the soft weight of a palm."""
    c = round(U(r, -40, 40))
    paper = detail("CRUMPLE", (0.4, 1.3, 2.25, 0.8)[k % 4], c - 150, hp=700, lp=9500, dur=0.06, soft=1.0)
    n = int(0.28 * SR); t = 0.008
    dry = place_at(n, [(paper, -25.5 + U(r, -0.8, 0.8), t, "peak"), (body("BOX", (0.022, 0.309)[k % 2], c - 520, lp=900, hp=60, dur=0.15, soft=2.8), -25, t + 0.003, "peak"),
                       (body("CHESS", CHESS[k % 3], c - 700, lp=1200, dur=0.08), -32, t + 0.003, "peak"), (weight(k, -700), -30, t + 0.004, "peak")])
    return dict(dry=dry, room=SALON, wet=-13, bloom=-30, lufs=-38, peak=-22)

def peel(r, k):
    """A paper note lifted away: the adhesive's fine crackle rising, the paper's body, the corner's soft release."""
    c = round(U(r, -40, 40)); ss = (0.10, 1.25, 2.20, 0.55)[k % 4]
    crack = clip("CRUMPLE", ss, 0.24, hp=700, lp=10000, ear=-3, air=18000, warm=0, cents=c - 150, fin=0.13, fout=0.04, from_onset=False)
    paperbody = clip("CRUMPLE", ss, 0.24, hp=120, lp=1100, ear=0, warm=2, cents=c - 900, fin=0.13, fout=0.05, from_onset=False)
    rel = clip("BUTTON", 0.165, 0.09, hp=150, lp=5000, ear=-3, soft=(1.5, 1500, None), fout=0.04)
    n = int(0.4 * SR)
    dry = place_at(n, [(texture(crack, -35 + U(r, -0.8, 0.8)), None, 0.004, "start"), (texture(sat(paperbody), -34), None, 0.004, "start"), (rel, -33, 0.23, "peak"),
                       (weight(k, -500, lp=200, dur=0.1), -36, 0.23, "peak")])
    return dict(dry=dry, room=SALON, wet=-12, bloom=-30, lufs=-39, peak=-25)

MARKER = ((1.322, 0.33), (4.279, 0.25), (10.030, 0.36), (0.193, 0.25), (6.470, 0.29))
def pen(r, k):
    """A line written: one felt-tip stroke on paper, its grain clear, and the paper's soft body on the desk under it."""
    ss, d = MARKER[k % len(MARKER)]; c = round(U(r, -40, 40))
    grain = clip("MARKER", ss - 0.01, d + 0.02, hp=380, lp=6000, ear=-6, air=18000, warm=0, cents=c - 250, fin=0.02, fout=0.06, from_onset=False)
    paper = clip("MARKER", ss - 0.01, d + 0.02, hp=110, lp=900, ear=0, warm=2, cents=c - 900, fin=0.03, fout=0.07, from_onset=False)
    n = int((d + 0.1) * SR)
    dry = place_at(n, [(texture(grain, -38.5 + U(r, -0.8, 0.8)), None, 0.004, "start"), (texture(sat(paper, 2.4, 0.4), -34), None, 0.004, "start")])
    return dict(dry=dry, room=SALON, wet=-13, bloom=-30, lufs=-40, peak=-26)

def heavy(r, k):
    """Something with weight: two heavy wooden blocks meet, their grain audible, and the floor feels it."""
    c = round(U(r, -40, 40)); hit = CHESS[k % 3]
    mass = clip("PIPE", (2.25, 7.687, 12.403)[k % 3], 0.6, hp=32, lp=150, ear=0, warm=0, fout=0.2)
    rumble = clip("RAILS", 0.25 + 1.1 * k, 1.2, hp=28, lp=110, ear=0, warm=0, fin=0.01, fout=0.5, from_onset=False, damp=(30, 260))
    n = int(1.1 * SR); t = 0.012
    dry = place_at(n, [(body("BOX", (0.022, 0.309)[k % 2], c - 380, lp=3000, hp=45, dur=0.24, drive=2.4), -19, t, "peak"),
                       (body("CHESS", hit, c - 600, lp=1500, dur=0.1), -24, t, "peak"), (detail("CHESS", hit, c - 150, dur=0.07), -17, t + 0.0008, "peak"),
                       (mass, -24, t + 0.006, "peak"), (texture(rumble, -44), None, t + 0.004, "start")])
    return dict(dry=dry, room=SALON, wet=-9, bloom=-22, lufs=-33, peak=-17)

def warn(r, k):
    """Look again: two muted knocks on felt-covered wood, the second a touch softer. Never a buzzer."""
    out = []; gap = 0.118 + U(r, -0.006, 0.006)
    for i, t in enumerate((0.01, 0.01 + gap)):
        c = round(U(r, -30, 30)) - 60 * i
        out += [(body("BOX", (0.022, 0.309)[(k + i) % 2], c - 620, lp=2000, hp=80, dur=0.13, soft=2.4, drive=2.2), -24 - 2 * i, t, "peak"),
                (detail("CHESS", CHESS[(k + i) % 3], c - 350, hp=900, lp=9000, dur=0.05, soft=1.4), -21 - 2 * i, t + 0.001, "peak"),
                (weight(k + i, -700), -31 - 2 * i, t + 0.002, "peak")]
    return dict(dry=place_at(int(0.4 * SR), out), room=SALON, wet=-12, bloom=-30, lufs=-37, peak=-22)

def lamp(up):
    def f(r, k): return _lamp(r, k, up)
    f.__doc__ = "The lamp switched " + ("on: a fine tactile switch thrown up: a small bump, a crisp snap, its warm housing, the spring inside." if up else "off: the same switch thrown down, deeper and a touch heavier."); return f

def _lamp(r, k, up):
    """A premium tactile switch, in five real parts: the finger meets a small bump (pre-travel), the actuator snaps
    (crisp, open to 9 kHz), the switch's own mechanism presses home, its housing answers warm and woody with a felt
    weight, and the spring inside gives the faintest metallic tink."""
    c = round(U(r, -20, 20)) + (0 if up else -380)
    bump = detail("PUMP", PUMP[(k + 1) % len(PUMP)], c - 300, hp=1800, lp=8000, dur=0.025, soft=0.8)
    snap = clip("DRYERSW", 0.0, 0.08, hp=900, lp=9000 if up else 7500, ear=-5.5, air=18000, warm=0, cents=c - 450, soft=(0.6, 4500, 14), fout=0.04)
    mech = clip("BUTTON", 0.0, 0.1, hp=180, lp=4500, ear=-3, warm=1.5, cents=c - 250, soft=(1.2, 1800, 14), fout=0.05)
    housing = body("CHESS", CHESS[k % 3], c - 650, lp=1300, dur=0.09, soft=2.0, drive=2.2)
    spring = clip("LEVER2", 0.0, 0.25, hp=2200, lp=8000, ear=-4, air=18000, warm=0, cents=c - 200, soft=(1.0, 4000, None), damp=(15, 60), fout=0.12)
    n = int(0.36 * SR); t = 0.024
    dry = place_at(n, [(bump, -40 + U(r, -1, 1), t - 0.018 - U(r, 0, 0.004), "peak"),
                       (snap, -25 + U(r, -0.5, 0.5), t, "peak"), (mech, -28, t + 0.0008, "peak"), (housing, -27 if up else -25.5, t + 0.0012, "peak"),
                       (weight(k, -550 if up else -800), -32 if up else -30, t + 0.002, "peak"), (spring, -43, t + 0.004, "peak")])
    return dict(dry=dry, room=SALON, wet=-12, bloom=-28, lufs=-36, peak=-21)

def chime_piano(r, k):
    """Time's up: one soft piano note, let ring with the pedal down, and the octave below it barely touched."""
    top = clip("", 0, 3.2, hp=120, lp=5200, ear=-4, soft=(3.0, 1500, None), fout=1.2, path=PIANO("A4", 6 + k % 2))
    low = clip("", 0, 3.0, hp=90, lp=3600, ear=-3, soft=(4.0, 900, None), fout=1.2, path=PIANO("A3", 3))
    n = int(3.4 * SR)
    dry = place_at(n, [(top, -23, 0.012, "peak"), (low, -34, 0.012 + 0.07, "peak")])
    return dict(dry=dry, room=OPERA, wet=-9, peak=-22)

def chime_bell(r, k):
    """Time's up: a small hand bell, an octave lower than it was made and held lightly, so it hums."""
    b = clip("BELL", 0.0, 3.0, hp=150, lp=2800, ear=-10, cents=round(-1200 + U(r, -15, 15)), soft=(2.5, 1500, None), damp=(400, 1500), fout=1.0)
    return dict(dry=place_at(int(3.4 * SR), [(b, -24, 0.012, "peak")]), room=OPERA, wet=-9, peak=-22)

def chime_porcelain(r, k):
    """Time's up: a porcelain bowl, struck softly with a felt mallet, then once more, quieter."""
    a = clip("CUP", 1.646, 0.5, hp=300, lp=4200, ear=-6, cents=round(-900 + U(r, -15, 15)), soft=(2.0, 1500, None), fout=0.25)
    b = clip("CUP", 0.0, 0.5, hp=300, lp=4000, ear=-6, cents=round(-1000 + U(r, -15, 15)), soft=(2.0, 1400, None), fout=0.25)
    n = int(1.6 * SR)
    dry = place_at(n, [(a, -24, 0.012, "peak"), (b, -31, 0.012 + 0.34, "peak")])
    return dict(dry=dry, room=OPERA, wet=-7, peak=-22)

# ---- the focus timer: a real mechanical kitchen timer (a clock's own ticks, a ratchet, a spring)
TICK = (1.109, 2.229, 0.402, 3.758)     # the clock mechanism's bright, short ticks
TOCK = (1.671, 0.866, 0.007)            # and its lower, slightly ringing tocks

def tick_take(k, cents=0, lp=7000, bright=True):
    src = TICK if bright else TOCK
    return clip("CLOCK", src[k % len(src)] - 0.004, 0.07, hp=500 if bright else 300, lp=lp, ear=-3, air=18000, warm=0.5, cents=cents, soft=(0.8, 3500, 14), fout=0.03)

def timer_detent(r, k):
    """The dial turned one step: a ratchet's detent clicking into place, a small wooden knob under the finger.
    (The app raises its pitch slightly as the dial winds further, as a tightening spring does.)"""
    c = round(U(r, -25, 25)); n = int(0.14 * SR)
    dry = place_at(n, [(tick_take(k, c - 100, lp=8000), -27, 0.008, "peak"), (body("CHESS", CHESS[k % 3], c - 700, lp=1200, dur=0.05, soft=2.0), -31, 0.008, "peak")])
    return dict(dry=dry, room=SALON, wet=-14, bloom=-32, lufs=-40, peak=-24)

def timer_start(r, k):
    """Wound and let go: a quick run of the ratchet as the spring is wound, then the mechanism catching and
    beginning to run (a soft, settled click, the timer's weight under it)."""
    clicks, t, gap = [], 0.006, 0.055
    for i in range(5):
        clicks.append((tick_take(k + i, round(U(r, -20, 20)) + 40 * i, lp=6000 + 400 * i, bright=i % 2 == 0), -34 + 1.2 * i, t, "peak"))
        t += gap; gap *= 0.82                                 # winding faster as the hand gets going
    t += 0.07
    catch = clip("LEVERS", 0.0, 0.16, hp=200, lp=6500, ear=-4, air=18000, warm=0.5, cents=round(-500 + U(r, -20, 20)), soft=(1.4, 2500, 14), fout=0.08)
    clicks += [(catch, -27, t, "peak"), (body("CHESS", CHESS[k % 3], -800, lp=1000, dur=0.08), -29, t + 0.001, "peak"), (weight(k, -800), -32, t + 0.002, "peak")]
    return dict(dry=place_at(int((t + 0.3) * SR), clicks), room=SALON, wet=-12, bloom=-28, lufs=-36, peak=-21)

def timer_pause(r, k):
    """Paused: the escapement braked, a soft catch, a touch darker than the start."""
    c = round(U(r, -20, 20))
    catch = clip("LEVERS", 0.0, 0.16, hp=160, lp=5000, ear=-4, warm=1, cents=c - 900, soft=(1.8, 2000, 14), fout=0.08)
    dry = place_at(int(0.3 * SR), [(catch, -27, 0.01, "peak"), (tick_take(k, c - 300, lp=5000, bright=False), -33, 0.012, "peak"), (weight(k, -900), -32, 0.012, "peak")])
    return dict(dry=dry, room=SALON, wet=-13, bloom=-30, lufs=-38, peak=-22)

def timer_reset(r, k):
    """Reset: the spring let run down, the ratchet's clicks slowing and falling, then still."""
    clicks, t, gap = [], 0.006, 0.026
    for i in range(7):
        clicks.append((tick_take(k + i, round(U(r, -20, 20)) - 60 * i, lp=7000 - 500 * i, bright=i % 2 == 0), -31 - 1.0 * i, t, "peak"))
        t += gap; gap *= 1.22                                 # slowing as the spring loses its pull
    clicks.append((body("CHESS", CHESS[k % 3], -900, lp=900, dur=0.07), -32, t, "peak"))
    return dict(dry=place_at(int((t + 0.3) * SR), clicks), room=SALON, wet=-13, bloom=-30, lufs=-38, peak=-22)

def chime_clock(r, k):
    """Time's up (Clock): the last, deepest strike of an antique clock, left to ring out."""
    x = clip("CLOCKMECH", 8.82, 4.2, hp=90, lp=4500, ear=-4, warm=1.5, soft=(3.0, 1500, None), fin=0.002, fout=1.6, from_onset=True)
    return dict(dry=place_at(int(4.4 * SR), [(x, -23, 0.012, "peak")]), room=OPERA, wet=-9, peak=-22)

def countdown_times(seconds=60.0, last=0.7):
    """When the last minute's ticks fall: two seconds apart at first, quickening smoothly to half a second, and
    none in the final 0.7 s (a held breath before the bell)."""
    out, t = [], 0.0
    while True:
        rem = seconds - t
        if rem < last: break
        out.append(t); t += 0.5 + 1.5 * (rem / seconds) ** 1.3
    return out

def countdown(r, k):
    """The last minute: a clock's tick and tock, sparse and faint at first, slowly quickening, a little louder and
    brighter as the end nears; in the last ten seconds the room opens around it and a soft wooden heartbeat joins
    each tock; then a breath of silence, and the bell (the chosen 'when time is up')."""
    S60 = 60.0; ts = countdown_times(S60); layers = []
    for i, t in enumerate(ts):
        rem = S60 - t; x = 1 - rem / S60                     # 0 at a minute out, 1 at the end
        bright = i % 2 == 0
        lvl = -12 * (1 - x) ** 0.8                           # from -12 dB to full
        swing = U(r, -0.006, 0.006) if i else 0
        layers.append((tick_take(i, round(U(r, -15, 15)) + (0 if bright else -140), lp=3800 + 3800 * x, bright=bright), -27 + lvl + (0 if bright else -0.8), t + swing + 0.01, "peak"))
        if rem < 10 and not bright:
            layers.append((body("CHESS", CHESS[i % 3], -900, lp=800, dur=0.07, soft=3), -33 + lvl, t + swing + 0.012, "peak"))
    dry = place_at(int((S60 + 0.02) * SR), layers)
    # the room opens in the last ten seconds: a fuller salon and a hall's bloom fade in under the ticks
    near = convolve_room(dry * undb(-14), SALON(), pre_ms=6)
    w1 = convolve_room(dry * undb(-9), SALON(), pre_ms=6); w2 = convolve_room(dry * undb(-20), BLOOM(), pre_ms=22)
    n = max(near.shape[1], w1.shape[1], w2.shape[1]); room = np.zeros((2, n), np.float32); open_ = np.zeros((2, n), np.float32)
    room[:, :near.shape[1]] += near; open_[:, :w1.shape[1]] += w1; open_[:, :w2.shape[1]] += w2
    tt = np.arange(n) / SR; m = np.clip((tt - (S60 - 12)) / 10, 0, 1) ** 1.5
    return dict(dry=dry, room_stereo=(room * (1 - m) + open_ * m).astype(np.float32), peak=-25)

# ---- knocks: Desk's own sound (a tap for something addressed to you; for a call, two knocks on a wooden door first)
def tone_drop(r, k):
    """Drop: a single drop of water falls into a porcelain bowl, and the bowl answers."""
    d = clip("DRIP", 0.03, 0.12, hp=200, lp=6500, ear=-6, cents=round(U(r, -120, 0)), soft=(0.5, 3000, None), fout=0.05)
    bowl = clip("CUP", 1.646, 0.42, hp=320, lp=4600, ear=-7, cents=round(-700 + U(r, -20, 20)), soft=(1.6, 2000, 12), fout=0.2)
    ring = clip("DRIP", 0.03, 0.12, hp=200, lp=5000, ear=-6, cents=round(-500 + U(r, -40, 40)), soft=(0.5, 3000, None), fout=0.05)
    return [(d, -21, 0.0, "peak"), (bowl, -24, 0.018, "peak"), (ring, -36, 0.20 + U(r, -0.01, 0.01), "peak")]

def tone_porcelain(r, k):
    """Porcelain: a felt mallet on a small porcelain bowl, a whisper of wood under it."""
    bowl = clip("CUP", (1.646, 0.0)[k % 2], 0.45, hp=320, lp=4400, ear=-7, cents=round(-600 + U(r, -20, 20)), soft=(2.0, 1800, 12), fout=0.22)
    wood = clip("CHESS", CHESS[k % 3], 0.06, hp=300, lp=2000, ear=-4, cents=-300, soft=(1.5, 900, None), fout=0.03)
    return [(bowl, -21, 0.0, "peak"), (wood, -33, 0.0, "peak")]

def tone_brass(r, k):
    """Brass: the same mallet on a brass cup, lower and warmer, held so it doesn't sing on."""
    cup = clip("SPADE", (0.0, 2.32, 4.411, 6.52)[k % 4], 0.9, hp=180, lp=3000, ear=-6, cents=round(-1500 + U(r, -20, 20)), soft=(2.5, 1200, 12), damp=(60, 420), fout=0.3)
    wood = clip("CHESS", CHESS[k % 3], 0.06, hp=300, lp=2000, ear=-4, cents=-300, soft=(1.5, 900, None), fout=0.03)
    return [(cup, -22, 0.0, "peak"), (wood, -33, 0.0, "peak")]

TONES = dict(drop=tone_drop, porcelain=tone_porcelain, brass=tone_brass)
DOOR = (0.0, 2.272, 6.072, 8.524, 11.139, 12.884)

def door(r, k):
    """Two soft knuckle knocks on a wooden door: the door's own body (low, damped) and the knuckle's small contact."""
    out = []
    for i, t in enumerate((0.0, 0.175 + U(r, -0.01, 0.01))):
        body = clip("DOORHITS", DOOR[(2 * k + i) % 6], 0.2, hp=75, lp=900, ear=0, cents=round(U(r, -60, 60)), soft=(2.0, 600, None), damp=(25, 55), fout=0.08)
        knuckle = clip("CHESS", CHESS[(k + i) % 3], 0.05, hp=500, lp=2600, ear=-4, cents=round(-200 + U(r, -40, 40)), soft=(1.2, 1300, None), fout=0.025)
        out += [(body, -21 - 1.5 * i, t, "peak"), (knuckle, -31 - 1.5 * i, t, "peak")]
    return out

def knock_tap(tone):
    def f(r, k):
        return dict(dry=place_at(int(0.9 * SR), [(x, p, t + 0.01, a) for x, p, t, a in TONES[tone](r, k)]), room=SALON, wet=-9, peak=-20)
    f.__doc__ = f"A knock ({tone}): one soft tap, for something addressed to you."; return f

def knock_door(r, k):
    """The door half of a call's ring, heard from a little to your left, where a door would be."""
    return dict(dry=place_at(int(0.75 * SR), [(x, p, t + 0.01, a) for x, p, t, a in door(r, k)]), room=HALL, wet=-8, peak=-19)

# group, takes, recipe, where it is heard from by default (azimuth, degrees; negative = left)
CUES = {
    "tap": ("ui", 8, tap, 0), "success": ("ui", 6, success_piano, 0), "drop": ("ui", 6, drop, 0), "stick": ("ui", 5, stick, 0),
    "peel": ("ui", 4, peel, 0), "pen": ("ui", 5, pen, 0), "heavy": ("ui", 4, heavy, 0), "warn": ("ui", 4, warn, 0),
    "lamp-on": ("ui", 2, lamp(True), 0), "lamp-off": ("ui", 2, lamp(False), 0), "chime": ("ui", 2, chime_piano, 0),
    "knock-drop": ("knock", 4, knock_tap("drop"), 0),
    # the focus timer
    "timer-detent": ("timer", 6, timer_detent, 0), "timer-start": ("timer", 3, timer_start, 0), "timer-pause": ("timer", 3, timer_pause, 0),
    "timer-reset": ("timer", 2, timer_reset, 0), "countdown": ("timer", 1, countdown, 0),
    # the alternatives you can choose instead (loaded only when chosen or listened to)
    "success-crystal": ("more", 4, success_crystal, 0), "success-porcelain": ("more", 4, success_porcelain, 0),
    "chime-bell": ("more", 1, chime_bell, 0), "chime-clock": ("more", 1, chime_clock, 0), "chime-porcelain": ("more", 1, chime_porcelain, 0),
    "knock-porcelain": ("more", 3, knock_tap("porcelain"), 0), "knock-brass": ("more", 3, knock_tap("brass"), 0),
    "knock-door": ("knock", 4, knock_door, -25),
}

# ------------------------------------------------------------------------------------------------ render
def render_take(f, seed, k):
    r = np.random.default_rng(seed); spec = f(r, k)
    dry = finish_dc(spec["dry"])
    if "bloom" in spec: dry = polish(dry)
    room = spec["room_stereo"] if "room_stereo" in spec else convolve_room(dry * undb(spec["wet"]), spec["room"](), pre_ms=6)
    if "bloom" in spec and "room_stereo" not in spec:
        far = convolve_room(dry * undb(spec["bloom"]), BLOOM(), pre_ms=22)
        n = max(room.shape[1], far.shape[1]); both = np.zeros((2, n), np.float32); both[:, :room.shape[1]] += room; both[:, :far.shape[1]] += far; room = both
    room = fade(room, 0, 0.12)
    # level: the combined sound (direct at the centre of the head + room) peaks at the cue's target
    n = max(len(dry), room.shape[1]); comb = np.zeros((2, n), np.float32)
    comb[:, :len(dry)] += HR.binaural(dry, 0)[:, :len(dry)]; comb[:, :room.shape[1]] += room
    g = undb(spec["peak"] - db(np.abs(comb).max()))
    if "lufs" in spec:   # level by loudness as heard (a tonal ring and a short tick of equal peak are not equally loud)
        g = undb(spec["lufs"] + r.uniform(-0.6, 0.6) - momentary_max(comb)); g = min(g, undb(-14 - db(np.abs(comb).max())))  # a hand never presses twice the same
    return (dry * g).astype(np.float32), (room * g).astype(np.float32)

BLOOM = lambda: ir("Scala Milan Opera Hall", 1.8, hp=450, lp=6500)

def polish(x):
    """The final touch on an interface sound: a little low-mid warmth, the ear's sensitive band eased, a soft lift of
    air above 9 kHz (so detail is heard without any edge), nothing above 17 kHz."""
    return spec_apply(x, H_chain(H_bell(240, 1.2, 1.2), H_bell(3300, -1.8, 1.4), H_shelf(9500, 2.0, 1.0), H_lp(17000, 1)))

def finish_dc(x):
    """DC block and a 1 ms fade-in so a take can never start on a click."""
    x = spec_apply(x, H_hp(18, 1)); return fade(x, 0.001, 0.01)

def trim(dry, room, rel=-52):
    """Cut the end once both stems have fallen `rel` dB below the take's peak (masked, inaudible): a 30 ms fade."""
    e = np.maximum(np.abs(np.pad(dry, (0, max(0, room.shape[1] - len(dry))))), np.abs(room).max(0))
    e = env_rms(e, 0.01) * 1.4
    last = np.where(e > np.abs(e).max() * undb(rel))[0]; n = int(last[-1]) + 64 if len(last) else len(e)
    d = np.zeros(n, np.float32); d[:min(n, len(dry))] = dry[:n]; rm = np.zeros((2, n), np.float32); rm[:, :min(n, room.shape[1])] = room[:, :n]
    return fade(d, 0, 0.004), fade(rm, 0, 0.03)

def build(only=None):
    os.makedirs(PUBLIC, exist_ok=True)
    groups, man = {}, {"version": 1, "sr": SR, "groups": {}, "cues": {}}
    for name, (grp, n, f, az) in CUES.items():
        takes = []
        for k in range(n):
            d, rm = trim(*render_take(f, zlib.crc32(name.encode()) % 10000 * 100 + k, k))
            takes.append((d, rm))
        groups.setdefault(grp, []).append((name, az, f.__doc__.strip() if f.__doc__ else "", takes))
    for grp, cues in groups.items():
        gap = int(0.05 * SR); D, R, at = [], [], 0
        for name, az, says, takes in cues:
            spots = []
            for d, rm in takes:
                spots.append([round(at / SR, 6), round(len(d) / SR, 6)])
                D += [d, np.zeros(gap, np.float32)]; R += [rm, np.zeros((2, gap), np.float32)]; at += len(d) + gap
            man["cues"][name] = {"group": grp, "az": az, "takes": spots, "says": says.split("\n")[0]}
        write_flac(f"{PUBLIC}/{grp}-dry.flac", np.concatenate(D)); write_flac(f"{PUBLIC}/{grp}-room.flac", np.concatenate(R, axis=1))
        man["groups"][grp] = {"dry": f"{grp}-dry.flac", "room": f"{grp}-room.flac", "seconds": round(at / SR, 3)}
    man["hrir"] = {"file": "hrir.f32", **HR.export_runtime(f"{PUBLIC}/hrir.f32")}
    with open(f"{PUBLIC}/sounds.json", "w", encoding="utf-8") as fh: json.dump(man, fh, indent=1)
    return man, groups

if __name__ == "__main__":
    man, groups = build()
    for grp, cues in groups.items():
        print(f"== {grp}: {man['groups'][grp]['seconds']} s, dry {os.path.getsize(f'{PUBLIC}/{grp}-dry.flac') // 1024} KB, room {os.path.getsize(f'{PUBLIC}/{grp}-room.flac') // 1024} KB")
        for name, az, says, takes in cues:
            d, rm = takes[0]; m = describe(d)
            print(f"  {name:16s} {len(takes)} takes  {len(d) / SR * 1000:5.0f} ms  dry pk {m['peak_db']:6.1f}  room pk {float(db(np.abs(rm).max())):6.1f}  rise {m['rise_ms']:5.2f}  cen {m['centroid']:5d}  2-5k {m['b2_5k']:5.1f}  >10k {m['above10k']:5.1f}  <150 {m['below150']:5.1f}")
