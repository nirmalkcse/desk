/*
 * Draws live sheets. One transparent canvas over the page, used only while a note is moving.
 * At rest a note is an ordinary element with a rendered photo of paper; a live one starts from
 * that same photo and only adds what changed: how the light falls on the bend, the shadow as it
 * lifts, the back when it folds over. So switching between the two can't be seen.
 */
import { EYE, FRAME, GLUE, type Curl } from './shape'
import { Sheet, W } from './sheet'
import { inkOf } from './ink'

const M = W + 2 // the drawn mesh has one more ring, so the photo's soft edge isn't cut off
const VERT = `#version 300 es
in vec3 p; in vec3 n; in vec3 r; in vec2 a;
uniform vec2 view, mid; uniform float size, zoom;
out vec3 P, Nn, R; out vec2 at;
void main(){
  P=p; Nn=n; R=r; at=a;
  vec2 q=(p.xy-mid)*zoom; float w=${EYE.toFixed(1)}/(${EYE.toFixed(1)}-p.z*zoom);
  vec2 s=(mid+q*w)*size; // pixels, y up from the top-left corner
  gl_Position=vec4(s.x/view.x*2.-1., 1.+s.y/view.y*2., -clamp(p.z,-2.,2.)*.4, 1.);
}`
const LIGHT = 'const vec3 L=vec3(-.334,.491,.805); const vec2 SL=vec2(.4146,-.6098);'
/** The sheet seen from the light: how high it is above each spot on the desk. */
const HIGH_V = `#version 300 es
in vec3 p; in vec2 a; uniform vec2 mid; out float z; out vec2 at; ${LIGHT}
void main(){ z=p.z; at=a; vec2 s=(p.xy+SL*p.z-mid)/1.5; gl_Position=vec4(s,-clamp(p.z,-2.,2.)*.45,1.); }`
const HIGH_F = `#version 300 es
precision highp float; in float z; in vec2 at; uniform sampler2D paper; out vec4 o;
void main(){ if(texture(paper,at).a<.5) discard; o=vec4(z*.25+.5,0.,0.,1.); }`
/** A wide soft light: tight shadows where paper touches, loose ones where it lifts. */
const SHADE = `
uniform sampler2D high; uniform vec2 mid;
float hi(vec2 s){ vec2 t=(s-mid)/3.+.5; if(t.x<0.||t.y<0.||t.x>1.||t.y>1.) return -9.; float v=texture(high,t).r; return v<=.001?-9.:(v-.5)*4.; }
float shade(vec3 q,float bias){
  vec2 s=q.xy+SL*q.z; float g=6.2831*fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))), sum=0., cnt=0.;
  for(int i=0;i<12;i++){ float f=(float(i)+.5)/12., t=float(i)*2.4+g; float h=hi(s+vec2(cos(t),sin(t))*sqrt(f)*.2); if(h>q.z+bias){ sum+=h-q.z; cnt+=1.; } }
  if(cnt<1.) return 0.;
  float rad=clamp(sum/cnt*.43,.006,.34), k=0.;
  for(int i=0;i<30;i++){ float f=(float(i)+.5)/30., t=float(i)*2.4+g; float h=hi(s+vec2(cos(t),sin(t))*sqrt(f)*rad); k+=step(q.z+bias,h); }
  return k/30.;
}`
const PAPER = `#version 300 es
precision highp float; in vec3 P,Nn,R; in vec2 at; out vec4 o; ${LIGHT}
uniform sampler2D paper, ink; uniform vec3 tint; uniform vec2 turn; uniform float wake, fade, grey; ${SHADE}
float lit(vec3 n){ return (max(dot(n,L),-.2)+.32)/1.32; }
void main(){
  vec4 ph=texture(paper,at); float a=ph.a; if(a<.01) discard;
  vec3 n=normalize(Nn), r=normalize(R); r.xy=vec2(r.x*turn.x-r.y*turn.y, r.x*turn.y+r.y*turn.x);
  bool back=n.z<0.; vec3 f=back?-n:n;
  float e=pow(lit(f)/lit(r),.62);
  vec2 iv=(at-.5)*${FRAME.toFixed(6)}+.5; vec4 w=texture(ink,iv);
  vec3 c=tint*mix(vec3(1.),ph.rgb,a); // the same sum the browser does for the still note
  if(back){ // the back: plainer, a ghost of the writing, and the strip of glue catching light
    c=mix(c,vec3(dot(c,vec3(.33))),.12)*.97; c*=1.-.1*w.a;
    float gl=smoothstep(${(1 - GLUE).toFixed(2)}-.012,${(1 - GLUE).toFixed(2)}+.012,1.-iv.y);
    c*=1.-.035*gl; c+=gl*.16*pow(max(dot(f,normalize(L+vec3(0,0,1))),0.),26.);
  } else c=c*(1.-w.a)+w.rgb;
  c*=mix(1.,clamp(e,.45,1.28),1.);
  c+=tint*.05*wake*(1.-abs(f.z)); // light comes through thin paper at the fold
  if(wake>.01) c*=1.-.42*wake*shade(P,.035);
  float l=dot(c,vec3(.3,.59,.11)); c=mix(c,vec3(l),grey);
  a*=fade; o=vec4(min(c,1.)*a,a);
}`
const DESK_V = `#version 300 es
in vec2 c; uniform vec2 view, mid, turn; uniform float size, zoom, reach; out vec2 uvd, w;
void main(){ vec2 l=c*reach; w=mid+l; vec2 u=vec2(l.x*turn.x+l.y*turn.y,-l.x*turn.y+l.y*turn.x)/${FRAME.toFixed(6)}; uvd=vec2(.5+u.x,.5-u.y);
  vec2 s=(mid+l*zoom)*size; gl_Position=vec4(s.x/view.x*2.-1.,1.+s.y/view.y*2.,.95,1.); }`
const DESK_F = `#version 300 es
precision highp float; in vec2 uvd, w; out vec4 o; ${LIGHT} uniform sampler2D fall; uniform float wake, fade; ${SHADE}
void main(){ vec2 b=step(vec2(0.),uvd)*step(uvd,vec2(1.)); float still=texture(fall,uvd).a*b.x*b.y*.42;
  float s=wake>.01?shade(vec3(w,0.),.012)*.46:0.; o=vec4(0.,0.,0.,mix(still,s,wake)*fade); }`

export interface Live {
  id: string; el: HTMLElement; sheet: Sheet; size: number
  /** 0: exactly the photo. 1: fully lit by what it's doing. */
  wake: number
  /** Drawn size, and a nudge in pixels (it shrinks as you bring it to a calendar page). */
  zoom: number; dx: number; dy: number; fade: number
  /** On its way somewhere by itself, so not tied to where its note is. */
  free: boolean
  shown: boolean
}
interface Gear { vao: WebGLVertexArrayObject; buf: WebGLBuffer; ink: WebGLTexture; data: Float32Array<ArrayBuffer>; tint: number[]; curl: number; rest: Float32Array }

export class Stage {
  canvas = document.createElement('canvas')
  lives = new Map<string, Live>()
  ready = false
  private gl: WebGL2RenderingContext
  private gear = new Map<string, Gear>()
  private prog: Record<'paper' | 'high' | 'desk', { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }>
  private photos: WebGLTexture[] = []; private casts: WebGLTexture[] = []
  private mesh: WebGLBuffer; private quad: WebGLVertexArrayObject; private count: number
  private map: WebGLTexture; private fbo: WebGLFramebuffer

  /** Throws if this browser can't do it; notes then stay as they are. */
  constructor(private curls: Curl[], photo: (n: number) => [string, string]) {
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true })
    if (!gl) throw new Error('no webgl2')
    this.gl = gl
    this.canvas.className = 'paper-stage'; this.canvas.setAttribute('aria-hidden', 'true')
    const make = (v: string, f: string, at: string[]) => {
      const p = gl.createProgram()!
      for (const [t, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) { const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader'); gl.attachShader(p, s) }
      at.forEach((n, i) => gl.bindAttribLocation(p, i, n)); gl.linkProgram(p)
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link')
      const u: Record<string, WebGLUniformLocation | null> = {}
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i)!.name; u[n] = gl.getUniformLocation(p, n) }
      return { p, u }
    }
    this.prog = { paper: make(VERT, PAPER, ['p', 'n', 'r', 'a']), high: make(HIGH_V, HIGH_F, ['p', 'n', 'r', 'a']), desk: make(DESK_V, DESK_F, ['c']) }
    const ix: number[] = []
    for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) { const a = j * M + i; ix.push(a, a + 1, a + M, a + 1, a + M + 1, a + M) }
    this.count = ix.length
    this.mesh = gl.createBuffer()!; gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.mesh); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW)
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad)
    const q = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, q); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null)
    this.map = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, this.map); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 512, 512, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); this.soft(gl.NEAREST)
    this.fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.map, 0)
    const d = gl.createRenderbuffer()!; gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 512, 512); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d); gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.canvas.addEventListener('webglcontextlost', () => { this.ready = false; [...this.lives.keys()].forEach(id => this.rest(id)) })
    const load = async (url: string) => { const im = new Image(); im.src = url; await im.decode(); return this.texture(im, true) }
    void Promise.all(curls.map(async (_, i) => { const [a, b] = photo(i); [this.photos[i], this.casts[i]] = await Promise.all([load(a), load(b)]) })).then(() => { this.ready = !gl.isContextLost() }, () => {})
  }
  private soft(f: number) { const gl = this.gl; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE) }
  private texture(im: TexImageSource, straight: boolean) {
    const gl = this.gl, t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !straight); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im)
    this.soft(gl.LINEAR); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    return t
  }

  /** Bring a note to life where it lies. x, y: its middle on screen. */
  add(id: string, el: HTMLElement, curl: number, x: number, y: number, deg: number): Live {
    const old = this.lives.get(id)
    if (old) return old
    const gl = this.gl, size = parseFloat(getComputedStyle(el).width), sheet = new Sheet(this.curls[curl], x / size, -y / size, (-deg * Math.PI) / 180, curl * 2 + id.length)
    const live: Live = { id, el, sheet, size, wake: 0, zoom: 1, dx: 0, dy: 0, fade: 1, free: false, shown: false }
    const vao = gl.createVertexArray()!, buf = gl.createBuffer()!, data = new Float32Array(M * M * 11)
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
    ;[[3, 0], [3, 3], [3, 6], [2, 9]].forEach(([n, o], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 44, o * 4) })
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.mesh); gl.bindVertexArray(null)
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!; c.fillStyle = getComputedStyle(el, '::after').backgroundColor; c.fillRect(0, 0, 1, 1)
    const g: Gear = { vao, buf, data, curl, ink: this.texture(inkOf(el, Math.max(2, devicePixelRatio)), false), tint: [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255), rest: new Float32Array(sheet.n) }
    // The photo was taken of the untilted sheet, so that's where its light and its picture come from.
    const flat = new Sheet(this.curls[curl], 0, 0, 0); g.rest = new Float32Array(flat.n)
    this.ring((i, o) => { const k = i * 3, w = EYE / (EYE - sheet.rest[k + 2]); data[o + 6] = g.rest[k]; data[o + 7] = g.rest[k + 1]; data[o + 8] = g.rest[k + 2]; data[o + 9] = 0.5 + (sheet.rest[k] * w) / FRAME; data[o + 10] = 0.5 - (sheet.rest[k + 1] * w) / FRAME }, data, [9, 10], [6, 7, 8])
    this.gear.set(id, g); this.lives.set(id, live)
    return live
  }
  /** Fill the mesh from the sheet's points; the outer ring carries on a little past the edge. */
  private ring(fill: (i: number, o: number) => void, d: Float32Array, past: number[], same: number[]) {
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) fill(j * W + i, ((j + 1) * M + i + 1) * 11)
    const out = (o: number, e: number, k: number, all: number[]) => { for (const x of all) d[o + x] = d[e + x] + (d[e + x] - d[k + x]) * 0.22; for (const x of same) d[o + x] = d[e + x] }
    for (let i = 1; i <= W; i++) { out(i * 11, (M + i) * 11, (2 * M + i) * 11, past); out(((M - 1) * M + i) * 11, ((M - 2) * M + i) * 11, ((M - 3) * M + i) * 11, past) }
    for (let j = 0; j < M; j++) { out(j * M * 11, (j * M + 1) * 11, (j * M + 2) * 11, past); out((j * M + M - 1) * 11, (j * M + M - 2) * 11, (j * M + M - 3) * 11, past) }
  }

  /** Back to an ordinary note. */
  rest(id: string) {
    const l = this.lives.get(id), g = this.gear.get(id)
    if (l) delete l.el.dataset.live
    if (g) { this.gl.deleteTexture(g.ink); this.gl.deleteBuffer(g.buf); this.gl.deleteVertexArray(g.vao) }
    this.lives.delete(id); this.gear.delete(id)
  }

  draw() {
    const gl = this.gl, dpr = Math.min(2, devicePixelRatio), w = innerWidth, h = innerHeight
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) { this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr) }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    for (const l of this.lives.values()) {
      const g = this.gear.get(l.id)!, s = l.sheet, d = g.data, p = s.p, n = s.n
      const held = s.phase === 'held', want = held ? 1 : Math.min(1, Math.max(0, (s.off() - 0.004) / 0.05))
      l.wake += (want - l.wake) * 0.35
      this.ring((i, o) => { const k = i * 3; d[o] = p[k]; d[o + 1] = p[k + 1]; d[o + 2] = p[k + 2]; d[o + 3] = n[k]; d[o + 4] = n[k + 1]; d[o + 5] = n[k + 2] }, d, [0, 1, 2], [3, 4, 5])
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d)
      const [mx, my] = held ? s.middle() : [s.cx, s.cy], turn = [Math.cos(s.angle), Math.sin(s.angle)]
      const tex = (u: number, t: WebGLTexture) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t) }
      const use = (k: 'paper' | 'high' | 'desk') => {
        const { p: pr, u } = this.prog[k]; gl.useProgram(pr)
        gl.uniform2f(u.view, w, h); gl.uniform2f(u.mid, mx, my); gl.uniform1f(u.size, l.size); gl.uniform1f(u.zoom, l.zoom); gl.uniform2f(u.turn, turn[0], turn[1]); gl.uniform1f(u.wake, l.wake); gl.uniform1f(u.fade, l.fade)
        gl.uniform1i(u.paper, 0); gl.uniform1i(u.ink, 1); gl.uniform1i(u.high, 2); gl.uniform1i(u.fall, 3); return u
      }
      tex(0, this.photos[g.curl]); tex(1, g.ink); tex(3, this.casts[g.curl]); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, null)
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND)
      if (l.wake > 0.01) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, 512, 512); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        use('high'); gl.bindVertexArray(g.vao); gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      }
      tex(2, this.map)
      gl.viewport(l.dx * dpr, -l.dy * dpr, this.canvas.width, this.canvas.height)
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.disable(gl.DEPTH_TEST); const u = use('desk'); gl.uniform1f(u.reach, held || s.phase === 'landing' ? 1.45 : 1.15); gl.bindVertexArray(this.quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.enable(gl.DEPTH_TEST); const v = use('paper'); gl.uniform3f(v.tint, g.tint[0], g.tint[1], g.tint[2]); gl.uniform1f(v.grey, l.el.classList.contains('done') ? 0.55 : 0)
      gl.bindVertexArray(g.vao); gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0); gl.bindVertexArray(null)
      if (!l.shown) { l.shown = true; l.el.dataset.live = '' }
    }
  }
}
