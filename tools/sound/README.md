# tools/sound: how Desk's sounds are made

Every sound in Desk is cut from **real recordings**, never synthesised. The method is the one that worked for the
ProveniX film: real recordings, real rooms, and a measured human head for 3D.

    python -I tools/sound/cues.py      # interface sounds and knocks → public/sound/*.flac, sounds.json, hrir.f32
    python -I tools/sound/scan.py CHESS,CUP [rel_db]   # list a source's events with measurements
    python -I tools/sound/hrir.py      # check the head (left/right, centre balance)

Needs Python 3 with numpy, and ffmpeg on the PATH. The recordings are **not** in this repository (their licences
allow them inside Desk, not as files to hand on). Set:

- `DESK_SOUND_LIBS`: folders holding the Sonniss GDC 2024 packs and the Salamander piano, separated by `;`
- `DESK_SOUND_IR`: the Voxengo IM Reverbs folder
- `DESK_SOUND_SOFA`: SADIE II `D1_48K_24bit_256tap_FIR_SOFA.sofa`
- `DESK_SOUND_WORK`: a scratch folder (decoded sources are cached there)

`sources.py` names every recording used. See `public/sound/NOTICE.md` for the terms, and `docs/sound.md` for the design.
