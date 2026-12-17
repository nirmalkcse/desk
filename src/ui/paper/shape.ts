/*
 * The shape of a sticky note at rest: stuck flat along the top fifth, curling away below.
 * Shared by the offline renderer (tools/notes), which photographs it, and the live sheet,
 * which starts from it. That's why a note can come alive without anything jumping.
 * Units: one note is 1 wide; the middle is 0,0; y is up; z is towards you.
 */
export interface Curl { lift: number; left: number; right: number; wave: number }
/** Each note was pulled off the pad a little differently. */
export const CURLS: Curl[] = [
  { lift: 0.075, left: 0.012, right: 0.085, wave: 0.006 },
  { lift: 0.07, left: 0.075, right: 0.014, wave: -0.005 },
  { lift: 0.105, left: 0.03, right: 0.036, wave: 0.004 },
]
/** How much of the sheet has glue on it. */
export const GLUE = 0.2
/** The rendered images are 600 px for a 440 px note, seen from 5 notes away. */
export const FRAME = 600 / 440, EYE = 5

export const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/** Where a point on the paper is. u runs across, v runs down from the glued edge, both 0 to 1. */
export function restPoint({ lift, left, right, wave }: Curl, u: number, v: number): [number, number, number] {
  const free = Math.max(0, (v - GLUE) / (1 - GLUE))
  const corner = (d: number, k: number) => k * Math.pow(Math.max(0, 1 - d / 0.62), 2.2)
  const z = 0.002 + lift * Math.pow(free, 2.3) + corner(Math.hypot(1 - u, 1 - v), right) + corner(Math.hypot(u, 1 - v), left) + wave * Math.sin(u * Math.PI * 1.7 + 0.6) * free
  // Paper doesn't stretch: what goes up comes in.
  return [(u - 0.5) * (1 - 0.06 * z * smooth(0.5, 1, v)), 0.5 - v + 0.35 * z * free, z]
}
