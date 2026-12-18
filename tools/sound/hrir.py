"""The measured head: SADIE II subject D1 (a Neumann KU100), 48 kHz, 256-tap HRIRs (Apache-2.0, University of York).

ffmpeg's sofalizer is used only to read the SOFA file: a unit impulse placed at one direction returns that
direction's left/right pair. Convention here: azimuth in degrees, negative = LEFT (as in src/rooms/sound/mix.ts),
elevation positive = up. A diffuse-field equaliser (the inverse of the head's average response over many directions,
smoothed to third-octave detail) is applied to every pair, so a sound straight ahead keeps its own tone and only
direction is added.
"""
import os as _o, sys as _s; _s.path.insert(0, _o.path.dirname(_o.path.abspath(__file__)))
import shutil, numpy as np
from lib import *

TAPS = 256

def _raw(az, el):
    """The raw pair for (az, el): (2, TAPS)."""
    def make():
        w = WORK + "/hr"; os.makedirs(w, exist_ok=True)
        if not os.path.exists(w + "/ku100.sofa"): shutil.copy(SOFA, w + "/ku100.sofa")
        if not os.path.exists(w + "/imp.wav"):
            imp = np.zeros((2, 4096), np.float32); imp[0, 64] = 1.0; write_wav(w + "/imp.wav", imp, bits=32)
        cwd = os.getcwd(); os.chdir(w)
        try:
            ffmpeg(["-i", "imp.wav", "-af", f"sofalizer=sofa=ku100.sofa:type=time:normalize=0:interpolate=0:speakers=FL {(-az) % 360:g} {el:g}|FR 180 -80:gain=0",
                    "-c:a", "pcm_f32le", "hr_tmp.wav"])
            h = load(w + "/hr_tmp.wav")[:, 64:64 + TAPS]
        finally: os.chdir(cwd)
        return h.astype(np.float32)
    return cached(["hrir-raw", az, el], make)

def _dfe():
    """Diffuse-field equaliser (magnitude, rfft bins of a 1024 FFT), from 96 directions on a sphere."""
    def make():
        dirs = [(az, el) for el in (-30, 0, 30, 60) for az in range(-180, 180, 15)]
        P = np.zeros(513)
        for az, el in dirs:
            h = _raw(az, el); P += (np.abs(np.fft.rfft(h, 1024, axis=-1)) ** 2).mean(0)
        P /= len(dirs); f = np.fft.rfftfreq(1024, 1 / SR); m = np.sqrt(P)
        # third-octave smoothing, then invert with limits (no boosts above +9 dB, gentle at the extremes)
        sm = np.array([np.sqrt((m[(f >= c / 2 ** (1 / 6)) & (f <= c * 2 ** (1 / 6))] ** 2).mean()) if c > 40 else m[1] for c in np.maximum(f, 1)])
        inv = 1 / np.maximum(sm, 1e-6); inv /= np.median(inv[(f > 300) & (f < 3000)])
        inv = np.clip(inv, undb(-12), undb(9))
        inv[f < 80] = inv[np.argmax(f >= 80)]; inv[f > 16000] = inv[np.argmax(f >= 16000)]
        return inv.astype(np.float32)
    return cached(["hrir-dfe-v1"], make)

def hrir(az, el=0):
    """The diffuse-field-equalised pair for (az, el), minimum-delay preserved, (2, TAPS)."""
    def make():
        h = _raw(az, el); H = np.fft.rfft(h, 1024, axis=-1) * _dfe()
        out = np.fft.irfft(H, 1024, axis=-1)[:, :TAPS + 64].astype(np.float32)
        return out * _balance()[:, None] * _unity()
    return cached(["hrir", az, el, "v4"], make)

def _unity():
    """Overall gain so that straight ahead is unity at the ears (0 dB from 300 Hz to 3 kHz): a sound keeps its level
    whether it is heard through the head (headphones) or not (speakers)."""
    h = _raw(0, 0); H = np.fft.rfft(h, 1024, axis=-1) * _dfe() * _balance()[:, None]; f = np.fft.rfftfreq(1024, 1 / SR)
    return float(1 / np.sqrt((np.abs(H[:, (f > 300) & (f < 3000)]) ** 2).mean()))

def _balance():
    """Per-ear gains that make straight ahead dead centre (this head reads ~1 dB right-heavy at 0 degrees)."""
    h = _raw(0, 0); H = np.fft.rfft(h, 1024, axis=-1) * _dfe(); e = (np.abs(H) ** 2).sum(-1)
    d = 10 * np.log10(e[0] / e[1]); return np.array([undb(-d / 2), undb(d / 2)], np.float32)

RUNTIME_AZ = list(range(-40, 41, 10))

def export_runtime(path):
    """The pairs the app convolves live (interface sounds, knocks): azimuths -40..40 every 10 degrees at ear level.
    Layout: little-endian float32, [direction][ear][tap]."""
    H = np.stack([hrir(az, 0) for az in RUNTIME_AZ]).astype("<f4")
    os.makedirs(os.path.dirname(path), exist_ok=True); H.tofile(path)
    return dict(az=RUNTIME_AZ, taps=int(H.shape[-1]), sr=SR)

def binaural(x, az, el=0):
    """Mono → binaural stereo from (az, el)."""
    h = hrir(az, el); x = np.asarray(mono(x), np.float32)
    return np.stack([fconv(x, h[0]), fconv(x, h[1])])

if __name__ == "__main__":
    for az in (-90, -30, 0, 30, 90):
        h = hrir(az); l, r = h
        itd = (np.argmax(np.abs(np.correlate(l, r, "full"))) - (len(l) - 1)) / SR * 1e6
        ild = db(np.sqrt((l ** 2).sum())) - db(np.sqrt((r ** 2).sum()))
        print(f"az {az:4d}: ILD L-R {float(ild):+5.1f} dB   lag {itd:+6.0f} us  (negative az = left: expect ILD > 0)")
    h0 = hrir(0); print("front pair energy match L/R:", round(float(db(np.sqrt((h0[0]**2).sum())) - db(np.sqrt((h0[1]**2).sum()))), 2), "dB")
