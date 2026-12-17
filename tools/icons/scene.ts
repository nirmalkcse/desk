/*
 * Offline renderer for Desk's icons. Each object is modelled in three.js with physically based
 * materials (clear-coated glaze, leather, brushed aluminium, chrome, gold, glass), lit by a studio
 * environment plus a soft key light, and rendered with a contact shadow on a transparent ground.
 * Two poses per object: rest, and a hover pose with one real gesture. Run by tools/icons/render.cjs.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

const S = 176
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
renderer.setPixelRatio(1)
renderer.setSize(S, S)
renderer.toneMapping = THREE.NeutralToneMapping
renderer.toneMappingExposure = 0.95
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.VSMShadowMap
renderer.setClearColor(0x000000, 0)
document.body.appendChild(renderer.domElement)
const pmrem = new THREE.PMREMGenerator(renderer)
const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture

// ---------- materials ----------
const C = (hex: string) => new THREE.Color(hex)
const glaze = (hex: string) => new THREE.MeshPhysicalMaterial({ color: C(hex), roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12 })
const leather = (hex: string) => new THREE.MeshPhysicalMaterial({ color: C(hex), roughness: 0.55, sheen: 0.4, sheenRoughness: 0.6, sheenColor: C('#ffffff'), clearcoat: 0.25, clearcoatRoughness: 0.5 })
const fabric = (hex: string) => new THREE.MeshPhysicalMaterial({ color: C(hex), roughness: 0.9, sheen: 1, sheenRoughness: 0.8, sheenColor: C(hex).lerp(C('#ffffff'), 0.4) })
const anod = (hex: string) => new THREE.MeshPhysicalMaterial({ color: C(hex), metalness: 0.85, roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.25 })
const paper = () => new THREE.MeshPhysicalMaterial({ color: C('#f4f0e7'), roughness: 0.85 })
const porcelain = () => new THREE.MeshPhysicalMaterial({ color: C('#f5f3ee'), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 })
const chrome = () => new THREE.MeshPhysicalMaterial({ color: C('#e3e6ea'), metalness: 1, roughness: 0.1 })
const alu = () => new THREE.MeshPhysicalMaterial({ color: C('#cfd2d6'), metalness: 1, roughness: 0.3 })
const gold = () => new THREE.MeshPhysicalMaterial({ color: C('#e6b75e'), metalness: 1, roughness: 0.2 })
const frosted = () => new THREE.MeshPhysicalMaterial({ color: C('#f7f6f2'), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, transparent: true, opacity: 0.88, sheen: 0.5, sheenColor: C('#ffffff') })
const dark = () => new THREE.MeshPhysicalMaterial({ color: C('#2a2724'), roughness: 0.7 })
const glass = () => new THREE.MeshPhysicalMaterial({ color: C('#eef3f6'), metalness: 0, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.42, envMapIntensity: 1.6, depthWrite: false })

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, p: [number, number, number] = [0, 0, 0], r: [number, number, number] = [0, 0, 0]) => {
  const o = new THREE.Mesh(g, m); o.position.set(...p); o.rotation.set(...r); o.castShadow = true; o.receiveShadow = true; return o
}
const rbox = (w: number, h: number, d: number, r = 0.04) => new RoundedBoxGeometry(w, h, d, 6, Math.min(r, w / 2.01, h / 2.01, d / 2.01))
const lathe = (pts: [number, number][], seg = 96) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg)
const roundedShape = (w: number, h: number, r: number) => {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s
}
const extrude = (s: THREE.Shape, depth: number, bevel = 0.03) => new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 6, curveSegments: 32 })

type Build = (col: string, hover: boolean) => THREE.Object3D

/** A round glow that fades to nothing. */
const soft = () => {
  const c = document.createElement('canvas'); c.width = c.height = 256
  const x = c.getContext('2d')!, g = x.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (let i = 0; i <= 10; i++) g.addColorStop(i / 10, `rgba(255,255,255,${(Math.pow(1 - i / 10, 2.1)).toFixed(3)})`)
  x.fillStyle = g; x.fillRect(0, 0, 256, 256); return new THREE.CanvasTexture(c)
}
/** A desk lamp: enamel shade, brass arm, weighted base. Lit, it throws a warm pool on the desk. */
const lamp = (lit: boolean): Build => (col, h) => {
  const g = new THREE.Group(), brass = new THREE.MeshPhysicalMaterial({ color: C('#c79a4e'), metalness: 1, roughness: 0.26, clearcoat: 0.4 })
  g.add(mesh(lathe([[0, 0], [0.43, 0], [0.45, 0.02], [0.44, 0.06], [0.36, 0.095], [0.08, 0.11], [0, 0.11]]), glaze(col), [-0.18, 0, 0]))
  const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number) => { const d = b.clone().sub(a), m = mesh(new THREE.CylinderGeometry(r, r, d.length(), 24), brass); m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m }
  const foot = new THREE.Vector3(-0.18, 0.1, 0), elbow = new THREE.Vector3(-0.46, 0.78, 0), neck = new THREE.Vector3(0.14, 1.26 + (h ? 0.03 : 0), 0)
  g.add(rod(foot, elbow, 0.032), rod(elbow, neck, 0.032))
  for (const p of [foot, elbow, neck]) g.add(mesh(new THREE.SphereGeometry(0.06, 32, 24), brass, [p.x, p.y, p.z]))
  const head = new THREE.Group(); head.position.copy(neck); head.rotation.z = h ? 0.3 : 0.42
  const shade = [[0.07, 0.08], [0.12, 0.06], [0.16, -0.02], [0.24, -0.14], [0.35, -0.27], [0.43, -0.38], [0.435, -0.4], [0.42, -0.4], [0.33, -0.28], [0.22, -0.15], [0.13, -0.05], [0, -0.03]] as [number, number][]
  const enamel = new THREE.MeshPhysicalMaterial({ color: C(col), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1, side: THREE.DoubleSide })
  if (lit) { enamel.emissive = C('#ffb95e'); enamel.emissiveIntensity = 0.1 }
  head.add(mesh(lathe(shade), enamel), mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.1, 32), brass, [0, 0.11, 0]))
  const bulb = mesh(new THREE.SphereGeometry(0.145, 48, 32), lit ? new THREE.MeshBasicMaterial({ color: 0xfff1cf }) : frosted(), [0, -0.27, 0]); bulb.castShadow = false
  head.add(bulb)
  if (lit) {
    const l = new THREE.PointLight(0xffc268, 5, 4); l.position.set(0, -0.36, 0); head.add(l)
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft(), color: 0xffd385, transparent: true, opacity: 0.75, depthWrite: false })); halo.scale.setScalar(1.05); halo.position.y = -0.36; head.add(halo)
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.25), new THREE.MeshBasicMaterial({ map: soft(), color: 0xffcb74, transparent: true, opacity: 0.8, depthWrite: false })); pool.rotation.x = -Math.PI / 2; pool.position.set(0.34, 0.006, 0.06); g.add(pool)
  }
  g.add(head); g.rotation.y = -0.28
  return g
}

const B: Record<string, Build> = {
  lampoff: lamp(false),
  lampon: lamp(true),
  desk: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(lathe([[0, 0], [0.74, 0], [0.8, 0.045], [0.78, 0.07], [0.52, 0.045], [0, 0.045]]), porcelain()))
    const body = lathe([[0, 0.05], [0.4, 0.05], [0.44, 0.09], [0.46, 0.66], [0.47, 0.7], [0.43, 0.7], [0.41, 0.12], [0, 0.12]])
    g.add(mesh(body, glaze(col)))
    g.add(mesh(new THREE.CircleGeometry(0.42, 64), new THREE.MeshPhysicalMaterial({ color: C('#3b2418'), roughness: 0.12, clearcoat: 1 }), [0, 0.6, 0], [-Math.PI / 2, 0, 0]))
    g.add(mesh(new THREE.TorusGeometry(0.17, 0.045, 24, 64, Math.PI), glaze(col), [0.46, 0.38, 0], [0, 0, -Math.PI / 2]))
    if (h) { const steam = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }); [-0.12, 0.12].forEach(x => g.add(mesh(new THREE.TorusGeometry(0.1, 0.012, 8, 32, Math.PI), steam, [x, 0.82, 0], [0, 0, Math.PI / 2]))) }
    g.rotation.y = h ? -0.35 : -0.75
    return g
  },
  logbook: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(rbox(0.9, 1.24, 0.16, 0.03), paper(), [0.03, 0, -0.02]))
    g.add(mesh(rbox(0.94, 1.3, 0.045, 0.03), leather(col), [0, 0, -0.11]))
    const cover = new THREE.Group(); cover.position.set(-0.47, 0, 0.08)
    cover.add(mesh(rbox(0.94, 1.3, 0.045, 0.03), leather(col), [0.47, 0, 0]))
    cover.add(mesh(rbox(0.03, 1.31, 0.06, 0.012), dark(), [0.75, 0, 0.01]))
    cover.rotation.y = h ? -0.5 : 0
    g.add(cover)
    g.add(mesh(rbox(0.06, 0.26, 0.01, 0.005), fabric(col), [-0.2, -0.75, 0.02]))
    g.rotation.y = h ? 0.25 : -0.45; g.rotation.x = -0.08
    g.position.y = 0.68
    return g
  },
  inbox: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(rbox(1.36, 0.88, 0.05, 0.04), paper()))
    g.add(mesh(rbox(1.12, 0.7, 0.012, 0.01), new THREE.MeshPhysicalMaterial({ color: C('#fbf9f4'), roughness: 0.8 }), [0, h ? 0.34 : 0.14, 0.035]))
    const flap = new THREE.Shape(); flap.moveTo(-0.66, 0.42); flap.lineTo(0.66, 0.42); flap.lineTo(0.66, -0.4); flap.lineTo(-0.66, -0.4); flap.lineTo(-0.66, 0.42)
    const front = new THREE.Shape(); front.moveTo(-0.68, 0.18); front.lineTo(0, -0.18); front.lineTo(0.68, 0.18); front.lineTo(0.68, -0.44); front.lineTo(-0.68, -0.44); front.lineTo(-0.68, 0.18)
    g.add(mesh(extrude(front, 0.01, 0.008), new THREE.MeshPhysicalMaterial({ color: C('#f6f2ea'), roughness: 0.85 }), [0, 0, 0.045]))
    g.add(mesh(new THREE.CylinderGeometry(0.13, 0.135, 0.05, 48), glaze(col), [0, -0.16, 0.085], [Math.PI / 2, 0, 0]))
    g.rotation.y = h ? -0.15 : -0.45; g.rotation.x = -0.15; g.position.y = 0.5
    return g
  },
  drawer: (col, h) => {
    const g = new THREE.Group()
    const wood = new THREE.MeshPhysicalMaterial({ color: C(col), roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.3 })
    g.add(mesh(rbox(1.2, 0.9, 0.9, 0.06), wood, [0, 0.45, 0]))
    const d = new THREE.Group(); d.position.set(0, 0.45, h ? 0.62 : 0.46)
    d.add(mesh(rbox(1.04, 0.72, 0.1, 0.03), new THREE.MeshPhysicalMaterial({ color: C(col).lerp(C('#ffffff'), 0.08), roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.25 })))
    if (h) d.add(mesh(rbox(0.96, 0.62, 0.3, 0.02), new THREE.MeshPhysicalMaterial({ color: C(col).multiplyScalar(0.7), roughness: 0.6 }), [0, -0.02, -0.18]))
    d.add(mesh(rbox(0.36, 0.16, 0.02, 0.01), alu(), [0, 0.16, 0.06]))
    d.add(mesh(rbox(0.3, 0.1, 0.01, 0.004), paper(), [0, 0.16, 0.07]))
    d.add(mesh(new THREE.TorusGeometry(0.12, 0.022, 16, 48, Math.PI), chrome(), [0, -0.1, 0.06], [Math.PI / 2, 0, Math.PI]))
    g.add(d)
    g.rotation.y = -0.6
    return g
  },
  rooms: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(new THREE.TorusGeometry(0.58, 0.045, 24, 96, Math.PI), alu(), [0, 0.5, 0]))
    g.add(mesh(new THREE.TorusGeometry(0.5, 0.07, 24, 96, Math.PI), fabric(col), [0, 0.5, 0]))
    ;[-1, 1].forEach(s => {
      g.add(mesh(rbox(0.36, 0.54, 0.3, 0.13), anod(col), [s * 0.6, 0.27, 0]))
      g.add(mesh(rbox(0.1, 0.48, 0.26, 0.05), fabric('#3a3733'), [s * 0.4, 0.27, 0]))
      g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.18, 16), alu(), [s * 0.6, 0.6, 0]))
    })
    g.rotation.y = h ? -0.2 : -0.6
    return g
  },
  general: (col, h) => {
    const g = new THREE.Group()
    ;[0, 1, 2].forEach(i => {
      const c = new THREE.Group(); c.position.y = i * 0.035; c.rotation.y = (i - 1) * (h ? 0.22 : 0.1)
      c.add(mesh(rbox(1.3, 0.025, 0.86, 0.012), new THREE.MeshPhysicalMaterial({ color: C(i === 2 ? '#fbf9f4' : '#ece6da'), roughness: 0.85 })))
      if (i === 2) { c.add(mesh(rbox(1.3, 0.004, 0.12, 0.002), leather(col), [0, 0.014, -0.37])); [0, 1, 2].forEach(k => c.add(mesh(new THREE.BoxGeometry([0.9, 0.7, 0.8][k], 0.002, 0.025), new THREE.MeshBasicMaterial({ color: 0xd8d2c6 }), [-0.13 + [0, -0.1, -0.05][k], 0.0135, -0.15 + k * 0.17]))) }
      g.add(c)
    })
    g.rotation.set(0.55, -0.35, 0)
    return g
  },
  course: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.34, 64), fabric(col), [0, 0.17, 0]))
    g.add(mesh(rbox(1.15, 0.05, 1.15, 0.02), fabric(col), [0, 0.37, 0], [0, Math.PI / 4, 0]))
    g.add(mesh(new THREE.SphereGeometry(0.05, 24, 16), gold(), [0, 0.42, 0]))
    const t = new THREE.Group(); t.position.set(0, 0.42, 0); t.rotation.y = h ? 0.9 : 0.3
    t.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.6, 8), gold(), [0.3, 0, 0], [0, 0, Math.PI / 2]))
    t.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.32, 8), gold(), [0.6, -0.16, 0]))
    t.add(mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.14, 16), gold(), [0.6, -0.36, 0]))
    g.add(t)
    g.rotation.y = -0.2; g.rotation.x = 0.08
    return g
  },
  project: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(rbox(0.9, 0.9, 0.9, 0.1), glaze(col), [0, 0.45 + (h ? 0.05 : 0), 0]))
    g.rotation.y = h ? -0.25 : -0.65
    return g
  },
  career: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(rbox(1.36, 0.88, 0.36, 0.08), leather(col), [0, 0.44, 0]))
    g.add(mesh(rbox(1.37, 0.02, 0.37, 0.01), new THREE.MeshPhysicalMaterial({ color: C(col).multiplyScalar(0.7), roughness: 0.6 }), [0, 0.6, 0]))
    g.add(mesh(new THREE.TorusGeometry(0.17, 0.04, 20, 48, Math.PI), leather(col), [0, 0.88 + (h ? 0.06 : 0), 0]))
    ;[-0.36, 0.36].forEach(x => g.add(mesh(rbox(0.12, 0.13, 0.03, 0.015), chrome(), [x, 0.57, 0.18])))
    g.rotation.y = h ? -0.25 : -0.55
    return g
  },
  research: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(new THREE.TorusGeometry(0.4, 0.05, 32, 96), chrome()))
    g.add(mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.03, 96), glass(), [0, 0, 0], [Math.PI / 2, 0, 0]))
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 32), chrome(), [0, -0.5, 0]))
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.62, 32), leather(col), [0, -0.86, 0]))
    g.rotation.z = 0.75; g.rotation.y = h ? -0.1 : -0.5; g.rotation.x = -0.25
    g.position.y = 0.95
    return g
  },
  team: (col, h) => {
    const g = new THREE.Group()
    const bubble = (w: number, hh: number, tail: 1 | -1) => {
      const s = roundedShape(w, hh, 0.2)
      const t = new THREE.Shape(); t.moveTo(tail * (w / 2 - 0.3), -hh / 2 + 0.05); t.lineTo(tail * (w / 2 - 0.1), -hh / 2 - 0.2); t.lineTo(tail * (w / 2 - 0.12), -hh / 2 + 0.05)
      return [extrude(s, 0.08, 0.04), extrude(t, 0.08, 0.04)]
    }
    const [b1, t1] = bubble(1.0, 0.62, -1), [b2, t2] = bubble(0.9, 0.56, 1)
    const back = new THREE.Group(); back.add(mesh(b1, glaze(col)), mesh(t1, glaze(col))); back.position.set(-0.2, 0.95, -0.1)
    const front = new THREE.Group(); front.add(mesh(b2, porcelain()), mesh(t2, porcelain())); front.position.set(0.25, 0.48, 0.15)
    ;[-0.22, 0, 0.22].forEach((x, i) => front.add(mesh(new THREE.SphereGeometry(0.055, 24, 16), glaze(col), [x, h && i === 1 ? 0.04 : 0, 0.13])))
    g.add(back, front)
    g.rotation.y = h ? -0.1 : -0.35
    return g
  },
  personal: (col, h) => {
    const g = new THREE.Group()
    const prof = new THREE.Shape(); prof.moveTo(-0.5, 0); prof.lineTo(0.5, 0); prof.lineTo(0.5, 0.55); prof.lineTo(0, 0.95); prof.lineTo(-0.5, 0.55); prof.lineTo(-0.5, 0)
    g.add(mesh(extrude(prof, 0.7, 0.02), porcelain(), [0, 0, -0.35]))
    const roofL = rbox(0.74, 0.06, 0.86, 0.02), roofM = glaze(col)
    g.add(mesh(roofL, roofM, [-0.27, 0.78, 0], [0, 0, 0.68]), mesh(roofL, roofM, [0.27, 0.78, 0], [0, 0, -0.68]))
    g.add(mesh(rbox(0.22, 0.38, 0.03, 0.02), glaze(col), [-0.18, 0.19, 0.39]))
    g.add(mesh(rbox(0.22, 0.2, 0.02, 0.01), new THREE.MeshPhysicalMaterial({ color: C('#ffd98a'), emissive: C('#ffc860'), emissiveIntensity: h ? 1.1 : 0.25, roughness: 0.3 }), [0.2, 0.32, 0.385]))
    g.add(mesh(rbox(0.14, 0.32, 0.14, 0.02), glaze(col), [0.26, 0.92, -0.12]))
    g.rotation.y = h ? -0.25 : -0.6
    return g
  },
  finance: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(rbox(1.3, 0.02, 0.7, 0.01), leather(col), [-0.1, 0.01, -0.05], [0, 0.35, 0]))
    const coin = new THREE.CylinderGeometry(0.34, 0.34, 0.07, 96)
    ;[0, 1, 2, 3, 4].forEach(i => g.add(mesh(coin, gold(), [0.22 + (i % 2) * 0.025, 0.06 + i * 0.075 + (h && i === 4 ? 0.14 : 0), 0.12], [h && i === 4 ? -0.3 : 0, 0, 0])))
    g.rotation.set(0.35, -0.3, 0)
    return g
  },
  event: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(rbox(1.04, 1.0, 0.1, 0.06), porcelain(), [0, 0.5, 0]))
    g.add(mesh(rbox(1.04, 0.28, 0.105, 0.05), glaze(col), [0, 0.86, 0]))
    ;[-0.26, 0.26].forEach(x => g.add(mesh(new THREE.TorusGeometry(0.07, 0.02, 16, 32), chrome(), [x, 1.02, 0], [0, Math.PI / 2, 0])))
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) if (!(r === 2 && c > 2)) g.add(mesh(rbox(0.1, 0.08, 0.01, 0.01), new THREE.MeshPhysicalMaterial({ color: C(r === 1 && c === 2 ? col : '#d8d2c6'), roughness: 0.6 }), [-0.36 + c * 0.18, 0.56 - r * 0.15, 0.055]))
    g.rotation.y = h ? -0.15 : -0.5; g.rotation.x = -0.06
    return g
  },
  ideas: (col, h) => {
    const g = new THREE.Group()
    g.add(mesh(lathe([[0, 0], [0.2, 0], [0.22, 0.03], [0.22, 0.3], [0, 0.3]]), alu()))
    for (let i = 0; i < 4; i++) g.add(mesh(new THREE.TorusGeometry(0.222, 0.012, 8, 48), alu(), [0, 0.06 + i * 0.065, 0], [Math.PI / 2, 0, 0]))
    const bulb = lathe([[0, 1.18], [0.16, 1.16], [0.32, 1.08], [0.42, 0.92], [0.43, 0.76], [0.36, 0.58], [0.26, 0.44], [0.22, 0.32], [0, 0.32]])
    g.add(mesh(bulb, frosted()))
    g.add(mesh(new THREE.TorusGeometry(0.07, 0.01, 8, 32, Math.PI), new THREE.MeshPhysicalMaterial({ color: C('#d79a3c'), emissive: C('#ffb347'), emissiveIntensity: h ? 4 : 0.6 }), [0, 0.68, 0], [0, 0, Math.PI]))
    if (h) g.add(mesh(new THREE.SphereGeometry(0.3, 32, 24), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.35 }), [0, 0.8, 0]))
    if (h) { const l = new THREE.PointLight(0xffc870, 2.5, 3); l.position.set(0, 0.7, 0); g.add(l) }
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.04, 32), glaze(col)); base.position.y = -0.02; g.add(base)
    g.rotation.y = -0.4
    return g
  },
}

export function render(kind: string, col: string, hover: boolean): string {
  const scene = new THREE.Scene()
  scene.environment = env
  const key = new THREE.DirectionalLight(0xffffff, 1.9)
  key.position.set(-1.6, 6, 2.4); key.castShadow = true
  key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 14; key.shadow.blurSamples = 24
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.5, far: 15 })
  key.shadow.bias = -0.0005
  scene.add(key, new THREE.AmbientLight(0xffffff, 0.25))
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.ShadowMaterial({ opacity: 0.2 }))
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true
  scene.add(ground)
  const obj = B[kind](col, hover)
  // sit it on the ground and fit it to the frame
  const wrap = new THREE.Group(); wrap.add(obj); scene.add(wrap)
  // Lit or not, the lamp is the same size: light doesn't count.
  const box = new THREE.Box3().setFromObject(kind === 'lampon' ? B.lampoff(col, hover) : obj), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
  const ZOOM: Record<string, number> = { desk: 1.32, course: 1.2, general: 1.12, finance: 1.18, inbox: 1.08, rooms: 1.06, logbook: 1.04 }
  const k = (1.35 * (ZOOM[kind] ?? 1)) / Math.max(size.x, size.y, size.z)
  wrap.scale.setScalar(k)
  wrap.position.set(-mid.x * k, -box.min.y * k + (hover ? 0.05 : 0), -mid.z * k)
  const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 50)
  cam.position.set(0, 1.35, 3.8); cam.lookAt(0, (size.y * k) / 2 + 0.02, 0)
  renderer.render(scene, cam)
  const url = renderer.domElement.toDataURL('image/png')
  scene.traverse(o => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose() })
  return url
}
;(window as unknown as { render: typeof render }).render = render
