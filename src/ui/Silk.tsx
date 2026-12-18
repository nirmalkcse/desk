/*
 * Behind the front door: silk. One of six deep shades, a different one each time Desk opens (never the same as
 * last time). The cloth is a height field: long flowing folds, crisp on one side of each ridge and soft on the
 * other, the way draped silk falls; lit like satin, with a tight bright sheen on the crests inside a wider glow,
 * a faint twill that only shows in the light, a cool second light for depth, and edges that fall into shadow.
 * Drawn on the GPU at no more than 30 frames a second; one still frame with reduced motion; a gradient where
 * WebGL2 isn't available. Nothing follows the cursor.
 */
import { useEffect, useRef } from 'react'

type RGB = [number, number, number]
/** Each shade: the shadow in the folds, the colour, the sheen. */
export const SHADES: { name: string; tone: [RGB, RGB, RGB] }[] = [
  { name: 'Midnight', tone: [[.010, .016, .05], [.075, .11, .25], [.62, .70, .92]] },
  { name: 'Emerald', tone: [[.005, .05, .035], [.04, .27, .2], [.6, .9, .77]] },
  { name: 'Burgundy', tone: [[.07, .005, .02], [.36, .05, .11], [.96, .6, .64]] },
  { name: 'Onyx', tone: [[.006, .006, .008], [.07, .07, .08], [.7, .7, .74]] },
  { name: 'Mocha', tone: [[.12, .075, .05], [.40, .29, .21], [.94, .84, .74]] },
  { name: 'Ink plum', tone: [[.04, .015, .06], [.22, .10, .28], [.88, .68, .94]] },
]

const LAST = 'desk:silk'
/** A new shade each time Desk opens, like a roulette that never lands on the same one twice running. */
function spin(): number {
  let last = -1
  try { last = Number(localStorage.getItem(LAST) ?? -1) } catch { /* private window */ }
  let i = Math.floor(Math.random() * (SHADES.length - 1))
  if (last >= 0 && last < SHADES.length && i >= last) i++
  try { localStorage.setItem(LAST, String(i)) } catch { /* fine */ }
  return i
}
/** Chosen once per opening, so it stays put while you're on the door. */
export const SHADE = spin()
/** And where the drape starts, so the folds fall differently each time too. */
const DRAPE = 20000 + Math.random() * 600000
const css = (c: RGB) => `rgb(${c.map(v => Math.round(v * 255)).join(' ')})`
/** For whatever sits on the silk (the glass card, the fallback). */
export const silkVars = () => { const [a, b, c] = SHADES[SHADE].tone; return { '--silk-0': css(a), '--silk-1': css(b), '--silk-2': css(c) } as React.CSSProperties }

const FRAG = `#version 300 es
precision highp float;
uniform vec2 R; uniform float T; uniform vec3 S0, S1, S2; out vec4 o;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 4; i++) { v += a * n(p); p = m * p; a *= .5; } return v; }
float fold(float x){ return sin(x) + .32 * sin(2. * x + .9) + .08 * sin(3. * x + 2.1); }
float H(vec2 p){
  float t = T * .05;
  vec2 w = vec2(fbm(p * .55 + vec2(t * .4, 0.)), fbm(p * .55 + vec2(3.7, -t * .3)));
  vec2 q = p + (w - .5) * 1.1;
  float a = fold((q.x * .85 + q.y * .5) * 2.7 + t) * (.7 + .3 * sin(q.y * .9 - t * .5));
  float b = fold((q.x * .3 - q.y * .95) * 1.9 - t * .8) * .5;
  float c = sin((q.x * 1.4 + q.y * .25) * 5.5 + w.x * 5. + t * 1.4) * .08;
  return .2 * (a + b + c);
}
void main(){
  vec2 p = gl_FragCoord.xy / R.y; float e = 1.2 / R.y, h0 = H(p);
  vec3 N = normalize(vec3(-(H(p + vec2(e, 0)) - h0) / e, -(H(p + vec2(0, e)) - h0) / e, 1.));
  vec3 V = vec3(0, 0, 1), L1 = normalize(vec3(-.5, .65, .58)), L2 = normalize(vec3(.7, -.3, .5));
  vec3 col = mix(S0, S1, smoothstep(.1, .85, clamp(dot(N, L1), 0., 1.)));
  float nh = clamp(dot(N, normalize(L1 + V)), 0., 1.);
  float sheen = (pow(nh, 80.) * .72 + pow(nh, 14.) * .24) * (.92 + .08 * (.5 + .5 * sin((p.x + p.y) * R.y * .9)));
  col = mix(col, S2, clamp(sheen, 0., 1.));
  col += mix(S2, vec3(.8, .85, 1.), .5) * pow(clamp(dot(N, normalize(L2 + V)), 0., 1.), 24.) * .11;
  vec2 c = gl_FragCoord.xy / R - .5; col *= 1. - .56 * dot(c, c);
  o = vec4(col, 1.);
}`

export function Silk() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!, gl = c.getContext('webgl2', { antialias: false, alpha: false })
    if (!gl) { c.hidden = true; return }
    const sh = (t: number, src: string) => { const x = gl.createShader(t)!; gl.shaderSource(x, src); gl.compileShader(x); return x }
    const pr = gl.createProgram()!
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }')); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr)
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { c.hidden = true; return }
    gl.useProgram(pr)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const at = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)
    const u = (k: string) => gl.getUniformLocation(pr, k), [s0, s1, s2] = SHADES[SHADE].tone
    gl.uniform3fv(u('S0'), s0); gl.uniform3fv(u('S1'), s1); gl.uniform3fv(u('S2'), s2)
    const R = u('R'), T = u('T'), still = matchMedia('(prefers-reduced-motion: reduce)').matches, t0 = performance.now() - DRAPE
    let raf = 0, last = 0
    const draw = (t: number) => {
      const r = Math.min(devicePixelRatio || 1, 1.5) * .8, w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r)
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
      gl.viewport(0, 0, w, h); gl.uniform2f(R, w, h); gl.uniform1f(T, (t - t0) / 1000); gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const tick = (t: number) => { raf = requestAnimationFrame(tick); if (t - last < 33) return; last = t; draw(t) }
    const redraw = () => draw(performance.now())
    if (still) { redraw(); addEventListener('resize', redraw) } else raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', redraw) }
  }, [])
  return <canvas ref={ref} className="fd-silk" aria-hidden="true" />
}
