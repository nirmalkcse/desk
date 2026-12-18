"""List the events inside a source with listening-proxy measurements: python -I tools/sound/scan.py CHESS [rel_db]"""
import os as _o, sys as _s; _s.path.insert(0, _o.path.dirname(_o.path.abspath(__file__)))
from lib import *
from sources import S

for name in _s.argv[1].split(","):
    rel = float(_s.argv[2]) if len(_s.argv) > 2 else 18
    x = src(S[name], ch=1)[0]; p = probe(S[name])
    ev = events(x, rel_db=rel, min_gap=0.04)
    print(f"== {name}  {p['dur']:.1f}s {p['ch']}ch {p['sr']}Hz  floor {floor_db(x):.0f} dBFS  {len(ev)} events")
    for a, b in ev[:int(_o.environ.get("N", 40))]:
        seg = x[max(0, a - int(0.005 * SR)):min(len(x), b + int(0.15 * SR))]
        d = describe(seg)
        print(f"  {a / SR:7.3f}-{b / SR:7.3f}s  pk {d['peak_db']:6.1f}  rise {d['rise_ms']:5.2f}  dec20 {d['decay20_ms']:5.0f}ms  cen {d['centroid']:5d}  tilt {d['tilt']:5.1f}  2-5k {d['b2_5k']:5.1f}  >10k {d['above10k']:5.1f}  <150 {d['below150']:5.1f}  ring {d['ring']:4.1f}")
