/*
 * The logo: a clear desk with one thing on it. The D is the desk, and the space inside it is a sticky
 * note with its corner lifting. The note is the only thing in colour, and it isn't quite straight,
 * because somebody put it there. The wordmark uses the mark itself as its first letter.
 * Files for use elsewhere, and how to use them, are in /brand. With `intro` it arrives: the desk settles, the note is
 * set down on it with a little sway, its corner lifts, and the name is written out beside it (screens.css, "The front door").
 */
const DESK = 'M9 10a3 3 0 0 1 3-3h18a25 25 0 0 1 0 50h-18a3 3 0 0 1-3-3z'
const NOTE = 'M13.86 19.99L40.71 17.16L42.23 31.58A12.5 12.5 0 0 1 31.11 45.32L16.69 46.84z'
const BACK = 'M42.23 31.58A12.5 12.5 0 0 1 31.11 45.32C30.81 40.07 35.79 32.51 42.23 31.58z'
const ESK = 'M62.42 38.2Q62.42 32.32 64.68 27.86Q66.94 23.39 71.06 20.97Q75.19 18.55 80.65 18.55Q85.99 18.55 90.04 20.95Q94.08 23.35 96.28 27.92Q98.49 32.48 98.49 38.69V40.7H71.77Q71.96 45.58 74.38 48.11Q76.8 50.63 80.94 50.63Q83.94 50.63 85.92 49.32Q87.89 48 88.74 45.46L97.95 46.04Q96.44 51.52 91.87 54.68Q87.3 57.85 80.82 57.85Q75.27 57.85 71.11 55.42Q66.94 53 64.68 48.56Q62.42 44.11 62.42 38.2ZM80.65 25.65Q76.96 25.65 74.62 27.99Q72.27 30.32 71.77 34.65H89.13Q88.85 30.23 86.61 27.94Q84.36 25.65 80.65 25.65ZM103.72 45.15 112.93 44.76Q113.44 47.77 115.44 49.37Q117.44 50.97 121.22 50.97Q124.46 50.97 126.23 49.93Q128 48.89 128 46.75Q128 45.42 127.36 44.58Q126.72 43.75 124.95 43.11Q123.18 42.46 119.73 41.87Q113.97 40.9 110.69 39.45Q107.41 38 106.02 35.83Q104.63 33.66 104.63 30.41Q104.63 25.03 108.75 21.79Q112.86 18.55 120.52 18.55Q127.82 18.55 131.96 22.03Q136.1 25.51 136.9 31.2L127.77 31.62Q127.31 28.72 125.4 27.07Q123.49 25.42 120.42 25.42Q117.28 25.42 115.62 26.7Q113.96 27.97 113.96 30.07Q113.96 31.59 114.7 32.57Q115.44 33.55 117.07 34.16Q118.7 34.77 121.65 35.23Q127.58 36.15 130.98 37.58Q134.38 39.01 135.85 41.18Q137.32 43.34 137.32 46.61Q137.32 51.93 132.92 54.89Q128.52 57.85 121.2 57.85Q115.8 57.85 111.95 56.25Q108.1 54.65 106.05 51.78Q104 48.92 103.72 45.15ZM144.6 7H153.61V36.39L169.02 19.39H180.12L165.43 35.04L180.61 57H170.5L159.53 40.38L153.61 46.66V57H144.6Z'

// The name's three letters (the e has a counter, so two subpaths), for an entrance letter by letter.
const [E, S, K] = (() => { const i = ESK.indexOf('M103.72'), j = ESK.indexOf('M144.6'); return [ESK.slice(0, i), ESK.slice(i, j), ESK.slice(j)] })()
/** The whole wordmark as a black shape, for masking the sheen that passes over it. */
export const wordmarkMask = () => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='9 6 172 53'><path d='${DESK}'/><path d='${ESK}'/></svg>`)}")`

const Art = () => <><path className="lg-desk lg-d" d={DESK} pathLength={1} /><g className="lg-note"><path d={NOTE} /><path className="lg-back" d={BACK} /></g></>

/** The mark by itself. Decorative unless it's given a title. */
export function Mark({ size = 28, title }: { size?: number; title?: string }) {
  return <svg className="logo" viewBox="4 4 56 56" width={size} height={size} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}><Art /></svg>
}
/** The name. `height` is the height of the D. */
export function Wordmark({ height = 24, intro }: { height?: number; intro?: boolean }) {
  return <svg className={'logo' + (intro ? ' intro' : '')} viewBox="9 6 172 53" width={height * 172 / 50} height={height * 53 / 50} role="img" aria-label="Desk"><Art /><g className="lg-desk lg-esk"><path className="lg-e" d={E} /><path className="lg-s" d={S} /><path className="lg-k" d={K} /></g></svg>
}
