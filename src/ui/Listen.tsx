/*
 * #listen: every sound in Desk, to hear and choose by ear. Each press plays a different take. "Before" plays what the
 * same moment sounded like when it was synthesised, for comparison. Headphones give the 3D: "Left" and "Right" play
 * the sound from either side of the screen.
 */
import { useEffect, useRef, useState } from 'react'
import { chimeCue, CHIMES, chimeNow, DONES, doneCue, doneNow, setChime, setDone, type Chime, type Done } from '../lib/feel'
import { ring, setTone, tap, TONES, toneNow, type ToneId } from '../lib/knock-sound'
import { meter, play, prepare, wake } from '../lib/sound'
import * as amb from '../rooms/ambience'
import { Group, SpatialPick } from './profile'

const UI: [cue: string, name: string, when: string][] = [
  ['tap', 'A choice', 'Most buttons and picks: a small wooden key'],
  ['drop', 'Something lands', 'A card dropped on a board: laid on a wooden desk'],
  ['stick', 'A note pressed', 'A sticky note put down: paper, and a palm'],
  ['peel', 'A note lifted', 'A sticky note picked up: the adhesive letting go'],
  ['pen', 'A line written', 'Your next line, a task ticked: one felt-tip stroke'],
  ['heavy', 'Something with weight', 'A call arriving, a long press done: two blocks meet'],
  ['warn', 'Look again', 'Something isn’t right: two muted knocks on felt'],
  ['lamp-on', 'Lamp on', 'Light mode: a fine tactile switch thrown up'],
  ['lamp-off', 'Lamp off', 'Dark mode: the same switch thrown down, deeper'],
]

/** The synthesised originals, exactly as they were, for "Before". */
let oldCtx: AudioContext | null = null
function oldTone(freqs: number[], dur: number, gain: number, type: OscillatorType = 'sine') {
  oldCtx ??= new AudioContext(); const c = oldCtx, t = c.currentTime
  freqs.forEach((f, i) => {
    const o = c.createOscillator(), g = c.createGain(), at = t + i * dur * 0.6
    o.type = type; o.frequency.setValueAtTime(f, at)
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    o.connect(g).connect(c.destination); o.start(at); o.stop(at + dur + 0.02)
  })
}
function oldRustle(dur: number, gain: number, sweep: [number, number], rough = 0) {
  oldCtx ??= new AudioContext(); const c = oldCtx, t = c.currentTime, n = Math.ceil(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (rough ? 0.45 + 0.55 * Math.abs(Math.sin((i / c.sampleRate) * rough)) : 1)
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain()
  s.buffer = b; f.type = 'bandpass'; f.Q.value = 0.8
  f.frequency.setValueAtTime(sweep[0], t); f.frequency.exponentialRampToValueAtTime(sweep[1], t + dur)
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + dur * 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  s.connect(f).connect(g).connect(c.destination); s.start(t)
}
const BEFORE: Record<string, () => void> = {
  tap: () => {}, // it was silent: only haptics
  success: () => oldTone([1650, 2200], 0.06, 0.03, 'triangle'),
  drop: () => oldTone([520], 0.05, 0.025, 'triangle'),
  stick: () => { oldRustle(0.07, 0.09, [2400, 700]); oldTone([150], 0.07, 0.04, 'sine') },
  peel: () => oldRustle(0.2, 0.07, [1400, 5200], 190),
  pen: () => oldRustle(0.42, 0.035, [3600, 4600], 46),
  heavy: () => oldTone([160], 0.09, 0.05, 'triangle'),
  warn: () => oldTone([220], 0.12, 0.04, 'triangle'),
  'lamp-on': () => { oldRustle(0.03, 0.12, [2600, 900]); setTimeout(() => oldRustle(0.02, 0.07, [1800, 800]), 70) },
  'lamp-off': () => { oldRustle(0.03, 0.12, [2600, 900]); setTimeout(() => oldRustle(0.02, 0.07, [1800, 800]), 70) },
  chime: () => oldTone([660, 880], 0.5, 0.05),
}

/** A quiet level meter: what Desk is playing right now, in dBFS. */
function Meter() {
  const bar = useRef<HTMLSpanElement>(null), num = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let raf = 0, hold = -90
    const buf = new Float32Array(2048)
    const draw = () => {
      const m = meter()
      if (m) {
        m.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v))
        const d = p > 0 ? 20 * Math.log10(p) : -90; hold = Math.max(d, hold - 0.6)
        bar.current?.style.setProperty('--l', String(Math.max(0, Math.min(1, (hold + 60) / 60))))
        if (num.current) num.current.textContent = hold > -89 ? `${hold.toFixed(0)} dB` : '–'
      }
      raf = requestAnimationFrame(draw)
    }
    draw(); return () => cancelAnimationFrame(raf)
  }, [])
  return <div className="ls-meter" aria-hidden="true"><span ref={bar} className="ls-bar" /><span ref={num} className="num" /></div>
}

export function ListenPage() {
  const [done, setD] = useState<Done>(doneNow), [chime, setC] = useState<Chime>(chimeNow), [tone, setT] = useState<ToneId>(toneNow), [place, setPlace] = useState<amb.Sound>('off')
  const last = useRef<(() => void)[]>([])
  const stopMinute = () => { last.current.forEach(f => f()); last.current = [] }
  useEffect(() => { prepare('ui'); prepare('knock'); prepare('more'); prepare('timer'); return () => { amb.play('off'); stopMinute() } }, [])
  /** The timer's last stretch, as it plays: the ticks quickening, a breath, then the chosen bell. */
  const minute = (from: number) => { stopMinute(); wake(); last.current = [play('countdown', { offset: 60 - from, keep: true, az: 8 }), play(chimeCue(), { delay: from + 0.05, keep: true })] }
  const hear = (cue: string, az?: number) => { wake(); play(cue, az === undefined ? {} : { az }) }
  return (
    <div className="page read listen">
      <header className="ac-title"><h1>Every sound in Desk</h1><p>Real recordings, never synthesised. Each press plays a different take. With headphones, Left and Right come from either side of you.</p></header>
      <Meter />
      <Group><SpatialPick /></Group>
      <Group title="What you do" note="These play when Sounds is on (Profile, Appearance).">
        {UI.map(([cue, name, when]) => (
          <div key={cue} className="p-row ls-row">
            <span>{name}<small>{when}</small></span>
            <div className="ls-btns">
              <button className="btn sm" onClick={() => hear(cue)}>Hear</button>
              <button className="btn sm" onClick={() => hear(cue, -20)}>Left</button>
              <button className="btn sm" onClick={() => hear(cue, 20)}>Right</button>
              <button className="btn sm ghost" disabled={cue === 'tap'} title={cue === 'tap' ? 'It was silent before' : undefined} onClick={() => BEFORE[cue]?.()}>Before</button>
            </div>
          </div>))}
      </Group>
      <Group title="It worked" note="Saved, sent, done: the sound you hear most after a press.">
        <div className="p-row p-tones" role="radiogroup" aria-label="It worked"><span>When something works<small>Choose one</small></span>
          <div className="tones">{(Object.keys(DONES) as Done[]).map(k => (
            <div key={k} className={'tone' + (done === k ? ' on' : '')}>
              <button role="radio" aria-checked={done === k} className="tone-pick" onClick={() => { setD(k); setDone(k); hear(doneCue(k)) }}><b>{DONES[k].name}</b><small>{DONES[k].says}</small></button>
              <span className="ls-btns"><button className="btn sm" onClick={() => hear(doneCue(k), -20)}>Left</button><button className="btn sm" onClick={() => hear(doneCue(k), 20)}>Right</button></span>
            </div>))}</div></div>
        <div className="p-row ls-row"><span>Before<small>Two quick triangle tones</small></span><div className="ls-btns"><button className="btn sm ghost" onClick={() => BEFORE.success()}>Before</button></div></div>
      </Group>
      <Group title="The focus timer" note="A real kitchen timer: a ratchet as you turn it, a wind and a catch to start. During focus it stays silent; in the last minute a clock begins to tick, quickening, then a breath, then the bell.">
        {([['timer-detent', 'Turning the dial', 'A detent every step; it rises as the spring winds', [0.92, 1.0, 1.14]], ['timer-start', 'Start', 'Wound, and the mechanism catches', [1]], ['timer-pause', 'Pause', 'The escapement braked', [1]], ['timer-reset', 'Reset', 'The spring let run down', [1]]] as [string, string, string, number[]][]).map(([cue, name, when, rates]) => (
          <div key={cue} className="p-row ls-row"><span>{name}<small>{when}</small></span>
            <div className="ls-btns">{rates.length > 1 ? rates.map((rt, i) => <button key={i} className="btn sm" onClick={() => { wake(); play(cue, { rate: rt }) }}>{['5 min', '25', '60'][i]}</button>) : <button className="btn sm" onClick={() => hear(cue)}>Hear</button>}</div>
          </div>))}
        <div className="p-row ls-row"><span>The last minute<small>Sparse and faint at first, quickening toward the end, then the bell you chose below</small></span>
          <div className="ls-btns"><button className="btn sm" onClick={() => minute(15)}>Last 15 s</button><button className="btn sm" onClick={() => minute(60)}>Whole minute</button><button className="btn sm ghost" onClick={stopMinute}>Stop</button></div></div>
      </Group>
      <Group title="When time is up">
        <div className="p-row p-tones" role="radiogroup" aria-label="When time is up"><span>The kitchen timer’s ding<small>Choose one; it plays when a focus block ends</small></span>
          <div className="tones">{(Object.keys(CHIMES) as Chime[]).map(k => (
            <div key={k} className={'tone' + (chime === k ? ' on' : '')}>
              <button role="radio" aria-checked={chime === k} className="tone-pick" onClick={() => { setC(k); setChime(k); hear(k === 'piano' ? 'chime' : `chime-${k}`) }}><b>{CHIMES[k].name}</b><small>{CHIMES[k].says}</small></button>
            </div>))}</div></div>
        <div className="p-row ls-row"><span>Before<small>Two sine tones</small></span><div className="ls-btns"><button className="btn sm ghost" onClick={() => BEFORE.chime()}>Before</button></div></div>
      </Group>
      <Group title="Knocks" note="A tap for something addressed to you; a call knocks twice on a wooden door, a little to your left, first.">
        <div className="p-row p-tones" role="radiogroup" aria-label="Desk’s sound"><span>Desk’s sound<small>Choose one</small></span>
          <div className="tones">{(Object.keys(TONES) as ToneId[]).map(t => (
            <div key={t} className={'tone' + (tone === t ? ' on' : '')}>
              <button role="radio" aria-checked={tone === t} className="tone-pick" onClick={() => { setT(t); setTone(t); wake(); tap(t, true) }}><b>{TONES[t].name}</b><small>{TONES[t].says}</small></button>
              <button className="btn sm ghost" onClick={() => { wake(); ring(t, true, 1) }}>Call</button>
            </div>))}</div></div>
      </Group>
      <Group title="Places" note="A room’s ambience: real field recordings, two at once, moving so they never loop. About 7 MB each, loaded when chosen.">
        <div className="p-row p-tones" role="radiogroup" aria-label="Place"><span>Hear a place<small>Choose Quiet to stop</small></span>
          <div className="tones ls-places">{amb.SOUNDS.map(s => (
            <div key={s.id} className={'tone' + (place === s.id ? ' on' : '')}>
              <button role="radio" aria-checked={place === s.id} className="tone-pick" onClick={() => { wake(); setPlace(s.id); amb.play(s.id) }}><b>{s.name}</b></button>
            </div>))}</div></div>
      </Group>
    </div>
  )
}
