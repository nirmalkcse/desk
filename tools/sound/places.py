"""Desk's places (a room's ambience), from real field recordings (python -I tools/sound/places.py).

Each place is two real beds that play on top of each other, crossfading to new spots now and then (so it never
audibly loops), plus a few real moments placed around you (far thunder, an owl across the valley, a woodpecker).

3D: recordings made in more than two channels are rendered for headphones through a measured human head (SADIE II
KU100): the waterfall and the night fields are ambisonic (a full sphere), the rain on leaves is four channels, and the
forest edge was recorded for Dolby Atmos (7.1.4: ear level, sides, behind and above). Each channel is placed where its
microphone pointed and heard through the head, the way Atmos renders for headphones.

A bed is a 60-second stretch, chosen by measurement: the steadiest stretch with no loud intrusions and the least
low rumble (traffic hides there). Comfort: nothing below 35 Hz, a soft 2 dB dip at the ear's most sensitive band, the
very top rolled off. Out: public/sound/places/<place>-<a|b>.m4a (AAC 320 kbps, 48 kHz stereo) and
public/sound/places/<place>-moments.flac (lossless), described in public/sound/places.json.
"""
import os as _o, sys as _s; _s.path.insert(0, _o.path.dirname(_o.path.abspath(__file__)))
import json, numpy as np
from lib import *
import hrir as HR

OUTDIR = PUBLIC + "/places"
BED_S = 60.0

# ------------------------------------------------------------------------------------------------ formats → binaural
def speakers_to_binaural(x, dirs):
    """x: (n_ch, n) speaker feeds; dirs: [(az, el)] (negative az = left) → (2, n)."""
    out = None
    for ch, (az, el) in enumerate(dirs):
        if az is None: continue
        b = HR.binaural(x[ch], az, el)
        out = b if out is None else out[:, :b.shape[1]] + b[:, :out.shape[1]]
    return out[:, :x.shape[1]]

CUBE = [(az, el) for el in (35, -35) for az in (-45, 45, -135, 135)]

def ambix_to_binaural(x):
    """First-order AmbiX (ACN W Y Z X, SN3D) → 8 virtual speakers on a cube (max-rE weighted) → binaural."""
    W, Y, Z, X = x[:4]; feeds = []
    for az, el in CUBE:
        a, e = np.radians(-az), np.radians(el)               # ambisonic azimuth is positive to the LEFT
        d = (X * np.cos(a) * np.cos(e) + Y * np.sin(a) * np.cos(e) + Z * np.sin(e))
        feeds.append((W + 1.732 * 0.577 * d) / len(CUBE) * 2)
    return speakers_to_binaural(np.stack(feeds), CUBE)

QUAD = [(-45, 0), (45, 0), (-135, 0), (135, 0)]
ATMOS_514 = [(-30, 0), (30, 0), (0, 0), None, (-135, 0), (135, 0)]      # the 5.1 stem: L R C LFE Ls Rs (rear surrounds)

def atmos_714(files, ss, t):
    """Pole Position's 7.1.4 split delivery (a 5.1 stem, side surrounds, top front, top rear) → binaural."""
    base = load(files[0], ss, t, ch=6); sides = load(files[1], ss, t, ch=2); tf = load(files[2], ss, t, ch=2); tr = load(files[3], ss, t, ch=2)
    n = min(base.shape[1], sides.shape[1], tf.shape[1], tr.shape[1])
    lfe = spec_apply(base[3, :n], H_lp(110, 2)) * undb(-6)
    feeds = np.stack([base[0, :n], base[1, :n], base[2, :n] + lfe, base[4, :n], base[5, :n], sides[0, :n], sides[1, :n], tf[0, :n], tf[1, :n], tr[0, :n], tr[1, :n]])
    dirs = [(-30, 0), (30, 0), (0, 0), (-135, 0), (135, 0), (-90, 0), (90, 0), (-45, 45), (45, 45), (-135, 45), (135, 45)]
    return speakers_to_binaural(feeds, dirs)

# ------------------------------------------------------------------------------------------------ choosing a stretch
def best_window(path, length, avoid=(0, 0), step=2.0):
    """The steadiest `length`-second stretch: least loudness spread, no intrusion > 7 dB over its median, least
    energy under 150 Hz relative to the whole (traffic and handling live there). Measured on a quick 8 kHz decode."""
    def make():
        r = subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", "8000", "-f", "f32le", "-"], capture_output=True)
        m = np.frombuffer(r.stdout, np.float32); sr = 8000; hop = sr // 4
        frames = len(m) // hop; e = np.array([np.sqrt((m[i * hop:(i + 1) * hop] ** 2).mean() + 1e-12) for i in range(frames)])
        # low band envelope (< 150 Hz) by FFT on the frames
        X = np.abs(np.fft.rfft(m[:frames * hop].reshape(frames, hop) * np.hanning(hop), axis=1)) ** 2; f = np.fft.rfftfreq(hop, 1 / sr)
        lf = X[:, (f > 20) & (f < 150)].sum(1) / (X[:, f > 20].sum(1) + 1e-20)
        return np.stack([20 * np.log10(e), lf])
    env = cached(["win-env", path, os.path.getsize(path)], make); edb, lf = env; fps = 4; w = int(length * fps)
    best, at = 1e9, 0.0
    for i in range(int(avoid[0] * fps), len(edb) - w - int(avoid[1] * fps), int(step * fps)):
        seg = edb[i:i + w]; med = np.median(seg)
        score = np.std(seg) + 3 * max(0, seg.max() - med - 7) + 20 * lf[i:i + w].mean()
        if score < best: best, at = score, i / fps
    return at, best

def comfort_bed(x):
    return spec_apply(x, H_chain(H_hp(35, 2), H_bell(3200, -2, 1.6), H_lp(15500, 1)))

def tame(x, over_db=16.0):
    """No sudden sounds: any instant more than `over_db` above the bed's 2 s running level (a raindrop on the
    microphone, a twig snapping close, a gust) is brought down by a smooth, look-ahead gain dip (it starts before the
    spike, offline, so it never lets the first millisecond through). The steady texture is never touched."""
    from numpy.lib.stride_tricks import sliding_window_view as sw
    m = np.abs(x).max(0); slow = env_rms(m, 2.0)
    want = np.minimum(1.0, slow * undb(over_db) / np.maximum(m, 1e-9))
    k = int(0.005 * SR); pad = np.pad(want, (k, k), mode="edge"); gmin = sw(pad, 2 * k + 1).min(1)
    ker = np.hanning(2 * k + 1); ker /= ker.sum()
    g = np.convolve(gmin, ker, "same").astype(np.float32)
    return (x * g).astype(np.float32)

def loop_fade(x, s=0.5):
    return fade(x, s, s)

def loudness(x):
    """Integrated loudness (LUFS) via ffmpeg, of a stereo float array."""
    tmp = WORK + "/lufs.wav"; write_wav(tmp, x, bits=32); return ebur(tmp)["I"]

def write_m4a(path, x, kbps=320):
    tmp = WORK + "/bed.wav"; write_wav(tmp, x, bits=24)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    ffmpeg(["-i", tmp, "-c:a", "aac", "-b:a", f"{kbps}k", "-ar", str(SR), "-movflags", "+faststart", "-map_metadata", "-1", path])

# ------------------------------------------------------------------------------------------------ the places
LIB = lambda p: L(p)
P = dict(
    rain_leaves=LIB("Justsoundeffects - Forests of Norway/RAINVege_Rain Mixed Forest Dropping On Leaves And Gravel Path_JSE_FoN_Quad.wav"),
    rain_night=LIB("Bolt - Backyard Rain & Thunder - Suburban Rain Recordings/RAIN_Rain at Night Slow Crescendo Calm Suburban_BOLT_BackyardRain_UsiPro.wav"),
    thunder=LIB("Bolt - Backyard Rain & Thunder - Suburban Rain Recordings/RAIN_Distant Thunder and Rain Long Thunderstorm C_BOLT_BackyardRain_UsiPro.wav"),
    atmos=[LIB(f"Pole Position - Ambiences for Atmos Vol 2 – Suburb Outskirts/AMB - 7.1.4 - Suburb Outskirts - Forest Edge - Outside Summerhouse - Many Birds - Wind - Atmos - {k}.wav")
           for k in ("EHR - 5.1 stem", "MKH8020 - Lss_Rss", "MKH8040 - Ltf_Rtf", "MKH8040 - Ltr_Rtr")],
    forest_noon=LIB("Justsoundeffects - Forest Ambiences/AMBForst_Spring Noon Deciduous Forest Gentle Wind Leaves Rustling Blackbird Raven in Background_JSE_FA.wav"),
    woodpecker=LIB("Justsoundeffects - Forests of Norway/BIRDMisc_Green Woodpeckers Calling On Lakeshore Far Away_JSE_FoN.wav"),
    bird=LIB("Jake Fielding - Sounds of Spain/BIRDSong_Bird, Nature, Isolated, Spain_Jake Fielding_Sounds of Spain.wav"),
    waterfall=LIB("Bolt - Immersive Creek -  Ambisonic Recordings of Undisturbed Creeks in Vermont/WATRFlow_Small Waterfall, Close, Constant, White Noise, Bubbling_Immersive Creek_RODE NTSF1 AmbiX.wav"),
    creek=LIB("Nick McMahan - Cascadia Flowing Water/WATRFlow_Creek Rocky Distant Falls Loop_Cascadia FW.wav"),
    night_wood=LIB("Systematic Sound - General Ambience Series - Nightscapes 01/AMBForst_Nighttime-Woodlands Windy Trees Rustling Quiet_SYSO_SYSO009.wav"),
    fields=LIB("Sonik Sound Library - Spatial Countryside/AMBRurl_Ambience, Countryside, Quite Fields, Slow Cicadas, 3 Close, Fly_KS_Spatial Counstryside-AmbiX_KSL_KS011.wav"),
    owls=LIB("Justsoundeffects - Forest Ambiences/BIRDPrey_Spring Night Deciduous Forest Many Tawny Owls Wind Leaves Rustling_JSE_FA.wav"),
)

def bed(key, kind, lufs, hp=None, lp=None, ear=0, avoid=(3, 3)):
    """One 60 s bed: the best stretch, rendered binaural if it has more than two channels, comforted, levelled."""
    path = P[key][0] if kind == "atmos" else P[key]
    ss, score = best_window(path, BED_S, avoid)
    def make():
        if kind == "atmos": x = atmos_714(P[key], ss, BED_S)
        elif kind == "ambix": x = ambix_to_binaural(load(path, ss, BED_S, ch=4))
        elif kind == "quad": x = speakers_to_binaural(load(path, ss, BED_S, ch=4), QUAD)
        else: x = load(path, ss, BED_S, ch=2)
        x = comfort_bed(x)
        Hs = []
        if hp: Hs.append(H_hp(hp, 2))
        if lp: Hs.append(H_lp(lp, 1))
        if ear: Hs.append(H_bell(3500, ear, 1.5))
        if Hs: x = spec_apply(x, H_chain(*Hs))
        return x
    x = tame(cached(["bed2", key, kind, ss, hp, lp, ear], make))
    x = x * undb(lufs - loudness(x))
    return loop_fade(x).astype(np.float32), ss, score

def find_events(path, band, rel_db, length, count, min_gap=4.0, ch=1):
    """The `count` clearest events in `band` (Hz): peaks of that band's envelope at least rel_db over its median."""
    x = src(path, ch=1)[0]; b = spec_apply(x, H_chain(H_hp(band[0], 2), H_lp(band[1], 2)))
    e = env_rms(b, 0.05); med = np.median(e); cand = []
    i = 0; hop = int(0.05 * SR)
    order = np.argsort(e[::hop])[::-1]
    for j in order:
        t = j * hop / SR
        if 20 * np.log10(e[j * hop] / med) < rel_db: break
        if t < 1 or t > len(x) / SR - length: continue
        if any(abs(t - c) < min_gap for c in cand): continue
        cand.append(t)
        if len(cand) >= count: break
    return sorted(cand)

def moment(path, t, length, az, el, peak, hp=None, lp=None, pre=0.6, dist_lp=None):
    """A real moment cut around time t, placed at (az, el) through the head."""
    x = load(path, max(0, t - pre), length, ch=1)[0]
    Hs = [H_bell(3200, -2, 1.6), H_hp(hp or 60, 2)]
    if lp: Hs.append(H_lp(lp, 2))
    if dist_lp: Hs.append(H_lp(dist_lp, 1))
    x = fade(spec_apply(x, H_chain(*Hs)), 0.25, min(1.2, length / 3))
    y = HR.binaural(x, az, el)
    return y * undb(peak - db(np.abs(y).max()))

PLACES = {
    "rain": dict(beds=[("rain_leaves", "quad", -27, dict(ear=-3)), ("rain_night", "stereo", -31)],
                 moments=[("thunder", (30, 220), 9, 12.0, 4, -30, dict(lp=2200, dist_lp=1500, pre=3.5)),
                          ("bird", (1500, 6000), 12, 3.0, 2, -34, dict(hp=700, lp=8000))]),
    "forest": dict(beds=[("atmos", "atmos", -29, dict(hp=130)), ("forest_noon", "stereo", -34)],
                   moments=[("woodpecker", (1200, 3500), 10, 3.5, 4, -34, dict(hp=500, lp=6000)),
                            ("bird", (1500, 6000), 12, 3.0, 4, -32, dict(hp=700, lp=8000))]),
    "waterfall": dict(beds=[("waterfall", "ambix", -27), ("creek", "stereo", -34)],
                      moments=[("bird", (1500, 6000), 12, 3.0, 3, -34, dict(hp=700, lp=8000))]),
    "night": dict(beds=[("night_wood", "stereo", -30, dict(hp=110)), ("fields", "ambix", -34)],
                  moments=[("owls", (300, 1100), 9, 3.0, 4, -32, dict(hp=200, lp=3500))]),
}

def build():
    rng = np.random.default_rng(7); man = {"version": 1, "places": {}}
    for name, spec in PLACES.items():
        beds = []
        for i, (key, kind, lufs, *opt) in enumerate(spec["beds"]):
            x, ss, score = bed(key, kind, lufs, **(opt[0] if opt else {}))
            f = f"{name}-{'ab'[i]}.m4a"; write_m4a(f"{OUTDIR}/{f}", x)
            beds.append({"file": f, "seconds": BED_S, "lufs": lufs, "from": os.path.basename(P[key][0] if kind == "atmos" else P[key]), "at": ss, "format": kind})
            print(f"  {name}-{'ab'[i]}: {kind:6s} from {ss:6.1f}s (score {score:.2f})  {os.path.getsize(f'{OUTDIR}/{f}') // 1024} KB  crest {crest_db(x, 60):4.1f} dB  <150 Hz share {band_db(x, 20, 150):5.1f} dB  2-5k {band_db(x, 2000, 5000):5.1f} dB  L/R {float(db(np.sqrt((x[0]**2).mean())) - db(np.sqrt((x[1]**2).mean()))):+.1f} dB")
        clips, spots, at = [], [], 0; gap = int(0.1 * SR)
        for key, band, rel, length, count, peak, kw in spec["moments"]:
            ts = find_events(P[key], band, rel, length, count)
            for t in ts:
                az = float(rng.choice([-1, 1]) * rng.uniform(25, 120)); el = float(rng.uniform(0, 25))
                y = moment(P[key], t, length, az, el, peak, **kw)
                spots.append({"kind": key, "at": round(at / SR, 6), "dur": round(y.shape[1] / SR, 6), "az": round(az), "src": round(t, 2)})
                clips += [y, np.zeros((2, gap), np.float32)]; at += y.shape[1] + gap
        mf = None
        if clips:
            mf = f"{name}-moments.flac"; write_flac(f"{OUTDIR}/{mf}", np.concatenate(clips, axis=1))
            print(f"  {name} moments: {len(spots)} ({', '.join(sorted(set(s['kind'] for s in spots)))}), {os.path.getsize(f'{OUTDIR}/{mf}') // 1024} KB")
        man["places"][name] = {"beds": beds, "moments": {"file": mf, "spots": spots}}
    with open(f"{PUBLIC}/places.json", "w", encoding="utf-8") as fh: json.dump(man, fh, indent=1)

if __name__ == "__main__":
    build()
