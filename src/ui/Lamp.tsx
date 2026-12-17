/** The desk lamp: on for light, off for dark. Click it and the day turns. */
import { useEffect, useState } from 'react'
import { Glyph } from './Glyph'
import { flipLamp, isDark } from './daylight'
import { useAppState } from '../lib/store'

export function Lamp({ className = '', size = 36 }: { className?: string; size?: number }) {
  useAppState() // follows the setting…
  const [, again] = useState(0)
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'), f = () => again(n => n + 1); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, []) // …and the system's, on Auto
  const dark = isDark()
  return (
    <button className={'lamp-key ' + className} role="switch" aria-checked={!dark} aria-label="Desk lamp: light mode" title={dark ? 'Lamp on: light mode (L)' : 'Lamp off: dark mode (L)'} onClick={flipLamp}>
      <Glyph kind={dark ? 'lampoff' : 'lampon'} color="" size={size} />
    </button>
  )
}
