"""Desk's sound workbench: shared I/O, DSP and measurement helpers (numpy + ffmpeg only).

Carried over from the ProveniX film's v4 sound (real recordings only, which is what made it work). All internal
audio is float32 at 48 kHz, shape (channels, samples). Source recordings are decoded and resampled by ffmpeg (soxr,
precision 28). Every filter is a broad, gentle, zero-phase magnitude shape applied in the FFT domain (no steep
filters, no resonances): EQ makes real recordings comfortable, it never makes sounds.

The recordings themselves are not in this repository (their licences allow them inside Desk, not as files to
hand on). Point DESK_SOUND_LIBS at the folders that hold them, separated by ';' (see tools/sound/README.md).
"""
import hashlib, json, os, re, subprocess, sys, numpy as np
try: sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception: pass

SR = 48000
_HOME = "C:/Users/nirma/FilmAssets"
LIBS = os.environ.get("DESK_SOUND_LIBS", f"{_HOME}/desk-sound/lib;{_HOME}/provenix-sound/v4_lib;{_HOME}/provenix-sound/piano/x/SalamanderGrandPianoV3_48khz24bit").split(";")
IRDIR = os.environ.get("DESK_SOUND_IR", f"{_HOME}/provenix-sound/ir/IMreverbs")         # Voxengo IM Reverbs (baked in, never shipped)
SOFA = os.environ.get("DESK_SOUND_SOFA", f"{_HOME}/provenix-sound/hrtf/D1/D1_HRIR_SOFA/D1_48K_24bit_256tap_FIR_SOFA.sofa")  # SADIE II KU100, Apache-2.0
WORK = os.environ.get("DESK_SOUND_WORK", f"{_HOME}/desk-sound/work"); CACHE = WORK + "/cache"
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(os.path.dirname(HERE))
PUBLIC = REPO + "/public/sound"; QA = REPO + "/.shots/sound"
for d in (WORK, CACHE): os.makedirs(d, exist_ok=True)

def db(x): return 20 * np.log10(np.maximum(np.abs(x), 1e-12))
def undb(d): return 10 ** (np.asarray(d, dtype=float) / 20)
def L(p):
    """A recording by its path inside the library (pack folder / file)."""
    for lib in LIBS:
        if os.path.exists(f"{lib}/{p}"): return f"{lib}/{p}"
    raise FileNotFoundError(f"not in DESK_SOUND_LIBS: {p}")

# ------------------------------------------------------------------------------------------------ I/O
def ffmpeg(args):
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-y", "-loglevel", "error"] + args
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode: raise RuntimeError("ffmpeg failed: " + " ".join(cmd) + "\n" + r.stderr[-2000:])
    return r.stderr

def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=sample_rate,channels:format=duration", "-of", "json", path],
                       capture_output=True, text=True)
    j = json.loads(r.stdout); s = j["streams"][0]
    return dict(sr=int(s["sample_rate"]), ch=int(s["channels"]), dur=float(j["format"]["duration"]))

def load(path, ss=None, t=None, af=None, ch=None):
    args = []
    if ss is not None: args += ["-ss", f"{ss:.6f}"]
    if t is not None: args += ["-t", f"{t:.6f}"]
    args += ["-i", path]
    chain = (af + "," if af else "") + f"aresample={SR}:resampler=soxr:precision=28"
    nch = ch or probe(path)["ch"]
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error"] + args + ["-af", chain] + (["-ac", str(ch)] if ch else []) + \
          ["-f", "f32le", "-acodec", "pcm_f32le", "-"]
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode: raise RuntimeError(r.stderr.decode(errors="replace")[-2000:])
    return np.frombuffer(r.stdout, dtype=np.float32).reshape(-1, nch).T.copy()

def cached(key, fn):
    h = hashlib.sha1(json.dumps(key, sort_keys=True, default=str).encode()).hexdigest()[:20]
    p = f"{CACHE}/{h}.npy"
    if os.path.exists(p): return np.load(p)
    a = np.asarray(fn(), np.float32); np.save(p, a); return a

def src(path, ss=None, t=None, af=None, ch=None):
    """Cached decode of a source region."""
    return cached(["src", path, os.path.getsize(path), ss, t, af, ch], lambda: load(path, ss, t, af, ch))

def write_wav(path, a, bits=24, layout=None):
    a = np.asarray(a, np.float32)
    if a.ndim == 1: a = a[None]
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".f32"; a.T.astype("<f4").tofile(tmp)
    lay = layout or {1: "mono", 2: "stereo", 4: "4.0", 6: "5.1", 12: "7.1.4"}[a.shape[0]]
    ffmpeg(["-f", "f32le", "-ar", str(SR), "-ch_layout", lay, "-i", tmp, "-c:a", "pcm_s24le" if bits == 24 else "pcm_f32le",
            "-rf64", "auto", path])
    os.remove(tmp)

# ------------------------------------------------------------------------------------------------ DSP (gentle, zero-phase)
def mono(a): return a.mean(0) if a.ndim == 2 else a

def spec_apply(x, H):
    """Zero-phase filtering by a real magnitude response H(f) (array function)."""
    x = np.asarray(x, np.float32); n = x.shape[-1]; m = 1 << int(np.ceil(np.log2(n + 8192)))
    X = np.fft.rfft(x, m, axis=-1); f = np.fft.rfftfreq(m, 1 / SR)
    return np.fft.irfft(X * H(f), m, axis=-1)[..., :n].astype(np.float32)

def H_lp(fc, o=2): return lambda f: 1 / np.sqrt(1 + (f / fc) ** (2 * o))
def H_hp(fc, o=2): return lambda f: 1 / np.sqrt(1 + (fc / np.maximum(f, 1e-3)) ** (2 * o))
def H_bell(fc, g_db, oct_w=1.0):
    """A smooth bell on a log-frequency axis (Gaussian in octaves), g_db at fc, half-gain width ±oct_w/2 octaves."""
    s = oct_w / 2.355
    return lambda f: undb(g_db * np.exp(-0.5 * (np.log2(np.maximum(f, 1) / fc) / s) ** 2))
def H_shelf(fc, g_db, slope_oct=1.0, high=True):
    """A smooth shelf (logistic in octaves) reaching g_db above (high) or below fc."""
    return lambda f: undb(g_db / (1 + np.exp(-(np.log2(np.maximum(f, 1) / fc) / slope_oct * 4) * (1 if high else -1))))
def H_chain(*Hs):
    def H(f):
        out = np.ones_like(f)
        for h in Hs: out = out * h(f)
        return out
    return H

def comfort_eq(ear=-3.0, air_fc=14000, lowmid=1.0):
    """The film's 'comfort' curve for every transient (principle 1): a broad dip on the ear-canal resonance
    (2–5 kHz, centred 3.2 kHz), a gentle roll-off above 14 kHz, and a touch of low-mid warmth (250 Hz)."""
    return H_chain(H_bell(3200, ear, 1.4), H_lp(air_fc, 2), H_bell(250, lowmid, 1.5))

def fade(x, fin=0.002, fout=0.02):
    x = np.array(x, np.float32, copy=True); n = x.shape[-1]
    a = min(n // 2, int(fin * SR)); b = min(n // 2, int(fout * SR))
    if a: x[..., :a] *= np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    if b: x[..., n - b:] *= np.cos(np.linspace(0, np.pi / 2, b)) ** 2
    return x

def env_rms(x, win=0.005):
    m = mono(x).astype(np.float64) ** 2; k = max(1, int(win * SR))
    c = np.cumsum(np.concatenate([[0], m])); e = (c[k:] - c[:-k]) / k
    pad = k // 2
    return np.sqrt(np.maximum(np.concatenate([np.full(pad, e[0]), e, np.full(len(m) - len(e) - pad, e[-1])]), 0))

def onset(x, thresh_db=-30, win=0.001):
    e = env_rms(x, win); return int(np.argmax(e > e.max() * undb(thresh_db)))

def peak_index(x, i0=0, i1=None):
    m = np.abs(mono(x)); return i0 + int(np.argmax(m[i0:i1]))

def soften(x, ms=1.2, crest_db=None, lp_hz=2500, lp_ms=6.0):
    """Gentle transient shaping on a real hit (principle 1/2): the first `ms` of the attack is raised-cosine shaped
    (a softer 'mallet'), the first few ms are crossfaded towards a low-passed copy (the fingertip/felt quality: the
    highs arrive a hair later than the body), and optionally peaks above the 5 ms RMS + crest_db are pulled down with
    a smooth 1 ms gain curve (crest control, not limiting: it never touches the body)."""
    x = np.asarray(x, np.float32); m = mono(x)
    o = onset(m, -24)
    y = x.copy()
    if lp_hz:
        lp = spec_apply(x, H_lp(lp_hz, 1))
        n = int(lp_ms / 1000 * SR); w = np.zeros(x.shape[-1], np.float32)
        seg = np.cos(np.linspace(0, np.pi / 2, n)) ** 2
        w[o:o + n] = seg[:max(0, min(n, len(w) - o))]
        y = x * (1 - w) + lp * w
    if ms:   # raised-cosine attack starting just before the onset (whatever precedes it is pre-roll noise)
        n = max(1, int(ms / 1000 * SR)); g = np.ones(x.shape[-1], np.float32)
        a0 = max(0, o - n // 3); g[:a0] = 0.0
        r = (np.sin(np.linspace(0, np.pi / 2, n)) ** 2).astype(np.float32)
        g[a0:a0 + n] = r[:len(g[a0:a0 + n])]
        y = y * g
    if crest_db is not None:
        r = env_rms(y, 0.005); pk = np.abs(mono(y))
        lim = r * undb(crest_db)
        gr = np.minimum(1.0, lim / np.maximum(pk, 1e-9))
        k = int(0.001 * SR); ker = np.hanning(2 * k + 1); ker /= ker.sum()
        # minimum filter then smooth (so the gain curve is never sharper than ~1 ms)
        from numpy.lib.stride_tricks import sliding_window_view as sw
        pad = np.pad(gr, (k, k), mode="edge"); gmin = sw(pad, 2 * k + 1).min(1)
        g2 = np.convolve(gmin, ker, "same").astype(np.float32)
        y = y * g2
    return y.astype(np.float32)

def repitch(x, cents):
    """Micro-pitch by resampling (time and pitch move together, like a varispeed tape: natural for small offsets)."""
    if abs(cents) < 0.5: return x
    r = 2 ** (cents / 1200); n = x.shape[-1]; pos = np.arange(0, n - 1, r)
    if x.ndim == 1: return np.interp(pos, np.arange(n), x).astype(np.float32)
    return np.stack([np.interp(pos, np.arange(n), c) for c in x]).astype(np.float32)

def fconv(a, b):
    n = len(a) + len(b) - 1; m = 1 << int(np.ceil(np.log2(n)))
    return np.fft.irfft(np.fft.rfft(a, m) * np.fft.rfft(b, m), m)[:n].astype(np.float32)

# ------------------------------------------------------------------------------------------------ measurement
def band_db(x, lo, hi, ref_lo=40, ref_hi=20000):
    X = np.abs(np.fft.rfft(mono(x) * np.hanning(x.shape[-1]))) ** 2; f = np.fft.rfftfreq(x.shape[-1], 1 / SR)
    tot = X[(f >= ref_lo) & (f < ref_hi)].sum() + 1e-30
    return float(10 * np.log10(X[(f >= lo) & (f < hi)].sum() / tot + 1e-30))

def centroid(x, lo=40, hi=20000):
    X = np.abs(np.fft.rfft(mono(x) * np.hanning(x.shape[-1]))); f = np.fft.rfftfreq(x.shape[-1], 1 / SR)
    s = (f >= lo) & (f < hi); return float((X[s] * f[s]).sum() / (X[s].sum() + 1e-30))

def tilt(x):
    """Spectral slope (dB/octave) of third-octave band powers 125 Hz–8 kHz (pink ≈ −3, a dull hit ≈ −6 or steeper)."""
    X = np.abs(np.fft.rfft(mono(x) * np.hanning(x.shape[-1]))) ** 2; f = np.fft.rfftfreq(x.shape[-1], 1 / SR)
    cs = 125 * 2 ** (np.arange(19) / 3); pw = []
    for c in cs:
        s = (f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6)); pw.append(10 * np.log10(X[s].sum() + 1e-30))
    return float(np.polyfit(np.log2(cs), pw, 1)[0])

def ringiness(x, lo=1000, hi=9000):
    """Metallic ring indicator on the decay part (after the first 15 ms): max narrow-band peak over the median of the
    spectrum in lo–hi, in dB (a damped wooden tock ≈ 10–15; a bell/ringing metal ≥ 25)."""
    m = mono(x); o = peak_index(m) + int(0.015 * SR); seg = m[o:o + int(0.25 * SR)]
    if len(seg) < 2048: return 0.0
    X = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))); f = np.fft.rfftfreq(len(seg), 1 / SR)
    s = (f >= lo) & (f < hi); v = 20 * np.log10(X[s] + 1e-12)
    return float(v.max() - np.median(v))

def decay_ms(x, drop=20):
    e = env_rms(x, 0.002); p = int(np.argmax(e)); tail = e[p:]
    k = np.argmax(tail < e[p] * undb(-drop)); return float(k / SR * 1000) if k else float(len(tail) / SR * 1000)

def rise_ms(x):
    e = env_rms(x, 0.0005); p = int(np.argmax(e)); pre = e[:p + 1]
    a = np.where(pre < 0.1 * e[p])[0]; b = np.where(pre < 0.9 * e[p])[0]
    i10 = a[-1] if len(a) else 0; i90 = b[-1] if len(b) else 0
    return float(max(0, i90 - i10) / SR * 1000)

def crest_db(x, win=0.4):
    m = mono(x); p = peak_index(m); n = int(win * SR / 2)
    seg = m[max(0, p - n):p + n]; return float(db(np.abs(seg).max()) - db(np.sqrt((seg ** 2).mean()) + 1e-12))

def floor_db(x, win=0.05, pct=10):
    e = env_rms(x, win); return float(db(np.percentile(e, pct) + 1e-12))

def events(x, rel_db=18, min_gap=0.05, floor=None):
    """Segment a recording into events: regions where the 5 ms RMS is > floor + rel_db; returns [(i0, i1)]."""
    e = env_rms(x, 0.005); fl = undb(floor if floor is not None else floor_db(x))
    on = e > fl * undb(rel_db); idx = np.where(np.diff(on.astype(int)) != 0)[0] + 1
    b = np.concatenate([[0], idx, [len(on)]]); segs = []
    for i in range(len(b) - 1):
        if on[b[i]]: segs.append([b[i], b[i + 1]])
    out = []
    for s in segs:
        if out and s[0] - out[-1][1] < min_gap * SR: out[-1][1] = s[1]
        else: out.append(s)
    return [(int(a), int(c)) for a, c in out]

def describe(x):
    """The listening-proxy measurements of one event."""
    return dict(peak_db=round(float(db(np.abs(mono(x)).max())), 1), crest=round(crest_db(x), 1), rise_ms=round(rise_ms(x), 2),
                decay20_ms=round(decay_ms(x), 0), centroid=int(centroid(x)), tilt=round(tilt(x), 2),
                b2_5k=round(band_db(x, 2000, 5000), 1), above10k=round(band_db(x, 10000, 20000), 1),
                below150=round(band_db(x, 40, 150), 1), ring=round(ringiness(x), 1))

# ------------------------------------------------------------------------------------------------ loudness (ffmpeg ebur128)
def ebur(path):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True)
    t, M, S = [], [], []
    for l in r.stderr.splitlines():
        m = re.search(r"t:\s*([\d.]+)\s+TARGET:.*?M:\s*(-?[\d.inf]+)\s+S:\s*(-?[\d.inf]+)", l)
        if m: t.append(float(m.group(1))); M.append(float(m.group(2))); S.append(float(m.group(3)))
    s = r.stderr[r.stderr.rfind("Summary:"):]
    def g(k):
        m = re.search(k + r":\s+(-?[\d.]+|-inf)", s)
        if not m: raise RuntimeError(f"ebur128 gave no '{k}' for {path} (non-finite samples or an unreadable file?). ffmpeg said:\n" + r.stderr[-1500:])
        return float(m.group(1))
    return dict(t=np.array(t), M=np.array(M), S=np.array(S), I=g("I"), LRA=g("LRA"), TP=g("Peak"))

# ------------------------------------------------------------------------------------------------ Desk additions
def write_flac(path, a, bits=24):
    """Lossless 48 kHz / 24-bit FLAC, the delivery format of every interface sound."""
    a = np.asarray(a, np.float32)
    if a.ndim == 1: a = a[None]
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".f32"; np.clip(a, -1, 1).T.astype("<f4").tofile(tmp)
    lay = {1: "mono", 2: "stereo"}[a.shape[0]]
    ffmpeg(["-f", "f32le", "-ar", str(SR), "-ch_layout", lay, "-i", tmp, "-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", str(bits),
            "-compression_level", "12", "-map_metadata", "-1", path])
    os.remove(tmp)

def first_peak(x):
    m = mono(x); o = onset(m, -20); return peak_index(m, o, o + int(0.012 * SR))

def place_at(n, layers):
    """layers: [(signal (n,), peak_dBFS or None, start_s, align)] → mono. align 'peak' puts the first transient on start."""
    parts = []
    for x, pk, st, align in layers:
        a = np.asarray(mono(x), np.float32)
        if pk is not None: a = a * undb(pk - db(np.abs(a).max()))
        s = int(st * SR) - (first_peak(a) if align == "peak" else 0)
        parts.append((s, a))
    y = np.zeros(n, np.float32)
    for s, a in parts:
        i0 = max(0, s); j0 = i0 - s; m = min(n - i0, len(a) - j0)
        if m > 0: y[i0:i0 + m] += a[j0:j0 + m]
    return y

def ir(name, seconds=None, hp=None, lp=None):
    """A real room's impulse response (stereo), trimmed and faded; cached."""
    def make():
        x = load(f"{IRDIR}/{name}.wav", ch=2)
        if seconds: x = fade(x[..., :int(seconds * SR)], 0, min(0.3, seconds / 3))
        Hs = []
        if hp: Hs.append(H_hp(hp, 2))
        if lp: Hs.append(H_lp(lp, 2))
        if Hs: x = spec_apply(x, H_chain(*Hs))
        return x / (np.sqrt((x ** 2).sum() / 2) + 1e-12)   # unit energy per ear
    return cached(["ir", name, seconds, hp, lp], make)

def convolve_room(x, h, pre_ms=0.0):
    """Mono send x through stereo IR h → stereo, with optional pre-delay."""
    x = np.asarray(mono(x), np.float32); p = int(pre_ms / 1000 * SR)
    if p: x = np.concatenate([np.zeros(p, np.float32), x])
    return np.stack([fconv(x, h[0]), fconv(x, h[1])])

def rt60(h):
    """Schroeder-integrated decay: seconds for -60 dB (from the -5..-25 dB slope)."""
    e = mono(h) ** 2; s = np.cumsum(e[::-1])[::-1]; s = 10 * np.log10(s / s[0] + 1e-30)
    i5 = int(np.argmax(s < -5)); i25 = int(np.argmax(s < -25))
    return float(3 * (i25 - i5) / SR) if i25 > i5 else 0.0

def momentary_max(x):
    """Loudness as the ear hears a short sound: the loudest 400 ms (EBU R128 momentary, K-weighted), in LUFS."""
    x = np.atleast_2d(np.asarray(x, np.float32))
    k = spec_apply(x, H_chain(H_hp(38, 2), H_shelf(1500, 4.0, 1.0)))
    w = int(0.4 * SR); ms = (k.astype(np.float64) ** 2).sum(0)
    if len(ms) < w: ms = np.pad(ms, (0, w - len(ms)))
    c = np.cumsum(np.concatenate([[0], ms])); m = (c[w:] - c[:-w]) / w
    return float(-0.691 + 10 * np.log10(m.max() + 1e-20))
