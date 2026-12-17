/*
 * Offline renderer for Desk's sticky notes. A thin sheet is modelled stuck down along its top
 * strip and curling away below it, then lit by a wide soft light (many small lights averaged),
 * so the shadow is tight where the paper touches and loose where it lifts. Two images each:
 *   note<n>.webp    the paper, white, with its own light and grain; the app tints it
 *   shadow<n>.webp  what it casts on the desk
 * Run by tools/notes/render.cjs.
 */
import * as THREE from 'three'
import { CURLS, EYE, restPoint, smooth, type Curl } from '../../src/ui/paper/shape'

const PX = 600, NOTE = 440, SS = 2, LIGHTS = 120
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true })
renderer.setPixelRatio(1); renderer.setSize(PX * SS, PX * SS)
renderer.toneMapping = THREE.NoToneMapping
renderer.outputColorSpace = THREE.LinearSRGBColorSpace
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap
renderer.setClearColor(0, 0)

function sheet(curl: Curl) {
  const N = 200, g = new THREE.PlaneGeometry(1, 1, N, N), p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) p.setXYZ(i, ...restPoint(curl, p.getX(i) + 0.5, 0.5 - p.getY(i)))
  g.computeVertexNormals()
  return g
}

/** Average many lights spread over a wide, soft source up and to the left. */
function lit(scene: THREE.Scene, cam: THREE.Camera) {
  const w = PX * SS, sum = new Float32Array(w * w), buf = new Uint8Array(w * w * 4), gl = renderer.getContext()
  const light = new THREE.DirectionalLight(0xffffff, 2.2)
  light.castShadow = true; light.shadow.mapSize.set(2048, 2048); light.shadow.bias = -0.0006; light.shadow.normalBias = 0.002
  Object.assign(light.shadow.camera, { left: -1, right: 1, top: 1, bottom: -1, near: 0.1, far: 12 })
  scene.add(light, light.target)
  for (let i = 0; i < LIGHTS; i++) {
    const r = Math.sqrt((i + 0.5) / LIGHTS) * 1.75, a = i * 2.399963 // evenly over a disc
    light.position.set(-1.7 + r * Math.cos(a), 2.5 + r * Math.sin(a), 4.1)
    renderer.render(scene, cam)
    gl.readPixels(0, 0, w, w, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    for (let k = 0; k < sum.length; k++) sum[k] += buf[k * 4] / 255 / LIGHTS
  }
  scene.remove(light, light.target)
  return sum
}

/** Halve the size (clean edges), flip to top-down. */
function down(src: Float32Array) {
  const w = PX * SS, out = new Float32Array(PX * PX)
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
    let n = 0
    for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) n += src[(w - 1 - (y * SS + j)) * w + x * SS + i]
    out[y * PX + x] = n / SS / SS
  }
  return out
}

/** Paper grain: fine tooth, a few longer fibres, and faint cloudiness from the pulp. */
function grain(seed: number) {
  let s = seed * 7919 + 1
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
  const out = new Float32Array(PX * PX)
  const layer = (cell: number, amp: number) => {
    const n = Math.ceil(PX / cell) + 2, g = Float32Array.from({ length: n * n }, () => rnd() - 0.5)
    for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
      const gx = x / cell, gy = y / cell, ix = gx | 0, iy = gy | 0, fx = smooth(0, 1, gx - ix), fy = smooth(0, 1, gy - iy)
      const a = g[iy * n + ix], b = g[iy * n + ix + 1], c = g[(iy + 1) * n + ix], d = g[(iy + 1) * n + ix + 1]
      out[y * PX + x] += amp * (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy)
    }
  }
  layer(1.4, 0.034); layer(3, 0.022); layer(9, 0.012); layer(60, 0.014)
  for (let f = 0; f < 420; f++) {
    let x = rnd() * PX, y = rnd() * PX, a = rnd() * 6.28; const amp = (rnd() - 0.62) * 0.05, len = 8 + rnd() * 26
    for (let k = 0; k < len; k++) { const i = (y | 0) * PX + (x | 0); if (x >= 0 && y >= 0 && x < PX && y < PX) out[i] += amp * Math.sin((k / len) * Math.PI); a += (rnd() - 0.5) * 0.5; x += Math.cos(a); y += Math.sin(a) }
  }
  return out
}

const toUrl = (f: (i: number) => [number, number]) => {
  const c = document.createElement('canvas'); c.width = c.height = PX
  const x = c.getContext('2d')!, d = x.createImageData(PX, PX)
  for (let i = 0; i < PX * PX; i++) { const [v, a] = f(i); d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = Math.round(255 * Math.min(1, Math.max(0, v))); d.data[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, a))) }
  x.putImageData(d, 0, 0)
  return c.toDataURL('image/webp', 0.86)
}
const srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)

export function renderNote(n: number) {
  const half = PX / NOTE / 2, dist = EYE
  const cam = new THREE.PerspectiveCamera((2 * Math.atan(half / dist) * 180) / Math.PI, 1, 0.1, 20)
  cam.position.set(0, 0, dist)
  const geo = sheet(CURLS[n]), white = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide })
  const paper = new THREE.Mesh(geo, white); paper.castShadow = true; paper.receiveShadow = true
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshLambertMaterial({ color: 0xffffff })); desk.receiveShadow = true

  const a = new THREE.Scene(); a.add(paper)
  const light = down(lit(a, cam))
  paper.material = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
  renderer.render(a, cam)
  const w = PX * SS, buf = new Uint8Array(w * w * 4), cover = new Float32Array(w * w), gl = renderer.getContext()
  gl.readPixels(0, 0, w, w, gl.RGBA, gl.UNSIGNED_BYTE, buf)
  for (let k = 0; k < cover.length; k++) cover[k] = buf[k * 4] / 255
  const alpha = down(cover)

  // The desk with the sheet's shadow on it, and the sheet itself left out of the picture.
  const b = new THREE.Scene(); b.add(desk)
  const ghost = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide })); ghost.castShadow = true; b.add(ghost)
  const ground = down(lit(b, cam)), open = ground[0]

  let top = 0
  const v = light.map((x, i) => (alpha[i] > 0.5 ? x / alpha[i] : 0)); v.forEach(x => { if (x > top) top = x })
  const g = grain(n + 1)
  return {
    paper: toUrl(i => [srgb(Math.pow((v[i] || top * 0.9) / top, 1.1)) * (1 + g[i]), alpha[i]]),
    shadow: toUrl(i => [0, Math.pow(Math.max(0, 1 - ground[i] / open), 0.9)]),
  }
}
;(window as unknown as { renderNote: typeof renderNote; notes: number }).renderNote = renderNote
;(window as unknown as { notes: number }).notes = CURLS.length
