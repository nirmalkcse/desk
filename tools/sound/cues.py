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

def tap(r, k):
    """A choice made: a tiny wooden key press (a chess piece seated, a faint button tick over it)."""
    if k % 4 == 3: body = clip("DICE", DICE[k // 4 % 2], 0.06, hp=240, lp=2600, ear=-4, cents=round(U(r, -60, 0) - 100), soft=(1.2, 1300, 14))
    else: body = clip("CHESS", CHESS[k % 3], 0.06, hp=230, lp=2400, ear=-4, cents=round(U(r, -40, 40) - 120), soft=(1.1, 1200, 14), fout=0.03)
    tick = clip("BUTTON", 0.0, 0.05, hp=900, lp=5200, ear=-6, cents=round(U(r, -30, 30)), soft=(0.7, 2500, 14), fout=0.02)
    n = int(0.12 * SR)
    dry = place_at(n, [(body, -30 + U(r, -0.8, 0.8), 0.006, "peak"), (tick, -39 + U(r, -1, 1), 0.006 + U(r, -0.0015, 0), "peak")])
    return dict(dry=dry, room=SALON, wet=-16, peak=-30)

def success(r, k):
    """It worked: a soft wooden seat, and a small porcelain cup answers it, a little higher."""
    seat = clip("CHESS", CHESS[(k + 1) % 3], 0.10, hp=110, lp=1600, ear=-4, cents=round(-250 + U(r, -30, 30)), soft=(1.5, 900, 14), fout=0.05)
    cup = clip("CUP", (0.0, 1.646)[k % 2], 0.32, hp=420, lp=4400, ear=-9, cents=round(-450 + U(r, -25, 25)), soft=(1.4, 2200, 12), fout=0.14)
    n = int(0.5 * SR)
    dry = place_at(n, [(seat, -31 + U(r, -0.7, 0.7), 0.008, "peak"), (cup, -29 + U(r, -0.7, 0.7), 0.008 + 0.042 + U(r, -0.004, 0.004), "peak")])
    return dict(dry=dry, room=SALON, wet=-11, peak=-26)

def drop(r, k):
    """Something lands: a card laid on a wooden desk (a breath of air, the paper's slap, the desk's body)."""
    air = clip("PAGE", (1.505, 0.101)[k % 2], 0.09, hp=500, lp=5500, ear=-6, cents=round(-200 + U(r, -40, 40)), fin=0.03, fout=0.04, from_onset=False)
    slap = clip("PAGE", 1.196, 0.05, hp=600, lp=5000, ear=-6, cents=round(-300 + U(r, -40, 40)), soft=(0.8, 2500, 12), fout=0.025)
    desk = clip("CHESS", CHESS[k % 3], 0.09, hp=90, lp=1300, ear=-3, cents=round(-480 + U(r, -40, 40)), soft=(1.6, 800, None), fout=0.05)
    box = clip("BOX", (0.022, 0.309)[k % 2], 0.16, hp=55, lp=700, ear=0, cents=round(-350 + U(r, -40, 40)), soft=(2.0, 500, None), fout=0.08)
    n = int(0.3 * SR); t = 0.07
    dry = place_at(n, [(texture(air, -48), None, t - 0.07, "start"), (slap, -38, t + 0.001, "peak"), (desk, -30 + U(r, -0.7, 0.7), t, "peak"), (box, -31 + U(r, -0.7, 0.7), t + 0.002, "peak")])
    return dict(dry=dry, room=SALON, wet=-14, peak=-27)

def stick(r, k):
    """A paper note pressed flat: a dry crackle of paper and the soft weight of a palm."""
    paper = clip("CRUMPLE", (0.4, 1.3, 2.25, 0.8)[k % 4], 0.05, hp=700, lp=5000, ear=-7, cents=round(-200 + U(r, -40, 40)), soft=(1.0, 2500, 12), fout=0.02)
    palm = clip("BOX", (0.022, 0.309)[k % 2], 0.14, hp=50, lp=480, ear=0, cents=round(-550 + U(r, -40, 40)), soft=(2.5, 400, None), fout=0.07)
    n = int(0.25 * SR)
    dry = place_at(n, [(paper, -35 + U(r, -1, 1), 0.006, "peak"), (palm, -29 + U(r, -0.7, 0.7), 0.009, "peak")])
    return dict(dry=dry, room=SALON, wet=-15, peak=-28)

def peel(r, k):
    """A paper note lifted away: the slow crackle of the adhesive letting go, rising, then the corner's release."""
    crack = clip("CRUMPLE", (0.10, 1.25, 2.20, 0.55)[k % 4], 0.22, hp=900, lp=6500, ear=-6, cents=round(-150 + U(r, -40, 40)), fin=0.12, fout=0.04, from_onset=False)
    rel = clip("BUTTON", 0.165, 0.09, hp=200, lp=2600, ear=-4, soft=(1.5, 900, None), fout=0.04)
    n = int(0.36 * SR)
    dry = place_at(n, [(texture(crack, -40 + U(r, -1, 1)), None, 0.004, "start"), (rel, -42, 0.21, "peak")])
    return dict(dry=dry, room=SALON, wet=-14, peak=-32)

MARKER = ((1.322, 0.33), (4.279, 0.25), (10.030, 0.36), (0.193, 0.25), (6.470, 0.29))
def pen(r, k):
    """A line written: one short stroke of a felt-tip pen on paper."""
    ss, d = MARKER[k % len(MARKER)]
    s = clip("MARKER", ss - 0.01, d + 0.02, hp=450, lp=4400, ear=-8, cents=round(-300 + U(r, -40, 40)), fin=0.02, fout=0.06, from_onset=False)
    return dict(dry=place_at(int((d + 0.08) * SR), [(texture(s, -43 + U(r, -1, 1)), None, 0.004, "start")]), room=SALON, wet=-16, peak=-33)

def heavy(r, k):
    """Something with weight: two heavy wooden blocks meet, and the floor feels it."""
    box = clip("BOX", (0.022, 0.309)[k % 2], 0.22, hp=45, lp=1500, ear=0, cents=round(-400 + U(r, -40, 40)), soft=(1.5, 700, None), fout=0.12)
    wood = clip("CHESS", CHESS[k % 3], 0.07, hp=600, lp=4300, ear=-5, cents=round(U(r, -40, 40)), soft=(0.9, 2200, 16), fout=0.03)
    mass = clip("PIPE", (2.25, 7.687, 12.403)[k % 3], 0.6, hp=32, lp=150, ear=0, warm=0, fout=0.2)
    rumble = clip("RAILS", 0.25 + 1.1 * k, 1.2, hp=28, lp=110, ear=0, warm=0, fin=0.01, fout=0.5, from_onset=False, damp=(30, 260))
    n = int(1.1 * SR)
    dry = place_at(n, [(box, -21, 0.012, "peak"), (wood, -25, 0.010, "peak"), (mass, -28, 0.018, "peak"), (texture(rumble, -50), None, 0.016, "start")])
    return dict(dry=dry, room=SALON, wet=-10, peak=-21)

def warn(r, k):
    """Look again: two muted knocks on felt-covered wood, the second a touch softer. Never a buzzer."""
    a = clip("BOX", (0.022, 0.309)[k % 2], 0.12, hp=90, lp=1000, ear=0, cents=round(-650 + U(r, -30, 30)), soft=(2.0, 500, None), fout=0.06)
    b = clip("BOX", (0.309, 0.022)[k % 2], 0.12, hp=90, lp=950, ear=0, cents=round(-710 + U(r, -30, 30)), soft=(2.2, 450, None), fout=0.06)
    w = clip("CHESS", CHESS[k % 3], 0.05, hp=300, lp=1800, ear=-4, cents=-300, soft=(1.5, 900, None), fout=0.03)
    n = int(0.36 * SR); gap = 0.115 + U(r, -0.006, 0.006)
    dry = place_at(n, [(a, -28, 0.01, "peak"), (w, -33, 0.01, "peak"), (b, -30, 0.01 + gap, "peak"), (w, -35, 0.01 + gap, "peak")])
    return dict(dry=dry, room=SALON, wet=-14, peak=-28)

def lamp(up):
    def f(r, k): return _lamp(r, k, up)
    f.__doc__ = "The lamp switched " + ("on: a real switch clicked up, a touch brighter." if up else "off: the same switch clicked down, a touch darker."); return f

def _lamp(r, k, up):
    sw = clip("LEVER", 0.191, 0.2, hp=130, lp=4400 if up else 3600, ear=-5, cents=round((80 if up else -180) + U(r, -25, 25)), soft=(1.5, 2200, 14), fout=0.1)
    n = int(0.3 * SR)
    return dict(dry=place_at(n, [(sw, -27 + U(r, -0.5, 0.5), 0.01, "peak")]), room=SALON, wet=-14, peak=-27)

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
    "tap": ("ui", 8, tap, 0), "success": ("ui", 6, success, 0), "drop": ("ui", 6, drop, 0), "stick": ("ui", 5, stick, 0),
    "peel": ("ui", 4, peel, 0), "pen": ("ui", 5, pen, 0), "heavy": ("ui", 4, heavy, 0), "warn": ("ui", 4, warn, 0),
    "lamp-on": ("ui", 2, lamp(True), 0), "lamp-off": ("ui", 2, lamp(False), 0), "chime": ("ui", 2, chime_piano, 0),
    "knock-drop": ("knock", 4, knock_tap("drop"), 0),
    # the alternatives you can choose instead (loaded only when chosen or listened to)
    "chime-bell": ("more", 1, chime_bell, 0), "chime-porcelain": ("more", 1, chime_porcelain, 0),
    "knock-porcelain": ("more", 3, knock_tap("porcelain"), 0), "knock-brass": ("more", 3, knock_tap("brass"), 0),
    "knock-door": ("knock", 4, knock_door, -25),
}

# ------------------------------------------------------------------------------------------------ render
def render_take(f, seed, k):
    r = np.random.default_rng(seed); spec = f(r, k)
    dry = finish_dc(spec["dry"]); room = convolve_room(dry * undb(spec["wet"]), spec["room"](), pre_ms=8)
    room = fade(room, 0, 0.12)
    # level: the combined sound (direct at the centre of the head + room) peaks at the cue's target
    n = max(len(dry), room.shape[1]); comb = np.zeros((2, n), np.float32)
    comb[:, :len(dry)] += HR.binaural(dry, 0)[:, :len(dry)]; comb[:, :room.shape[1]] += room
    g = undb(spec["peak"] - db(np.abs(comb).max()))
    return (dry * g).astype(np.float32), (room * g).astype(np.float32)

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
