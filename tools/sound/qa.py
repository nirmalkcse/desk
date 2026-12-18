"""Spectral balance of each interface sound as heard (direct through the head at the centre + room): python -I tools/sound/qa.py"""
import os as _o, sys as _s; _s.path.insert(0, _o.path.dirname(_o.path.abspath(__file__)))
import json
from lib import *
import hrir as HR
m = json.load(open(PUBLIC + '/sounds.json')); G = {}
print(f"{'cue':10s} {'peak':>6s} {'body150-600':>11s} {'mid1-2k':>8s} {'pres2-5k':>8s} {'detail5-9k':>10s} {'air>9k':>7s} {'tilt':>5s} {'rise':>5s} {'len':>5s}")
for n in (_s.argv[1].split(",") if len(_s.argv) > 1 else ['tap', 'success', 'drop', 'stick', 'peel', 'pen', 'heavy', 'warn', 'lamp-on', 'lamp-off']):
    c = m['cues'][n]; g = c['group']
    if g not in G: G[g] = (load(PUBLIC + f'/{g}-dry.flac'), load(PUBLIC + f'/{g}-room.flac'))
    D, R = G[g]; st, du = c['takes'][0]; a = int(st * SR); b = a + int(du * SR)
    x = HR.binaural(D[0, a:b], 0)[:, :b - a] + R[:, a:b]
    print(f"{n:10s} {float(db(abs(x).max())):6.1f} {band_db(x,150,600):11.1f} {band_db(x,1000,2000):8.1f} {band_db(x,2000,5000):8.1f} {band_db(x,5000,9000):10.1f} {band_db(x,9000,20000):7.1f} {tilt(x):5.1f} {rise_ms(x):5.2f} {du*1000:5.0f}")
