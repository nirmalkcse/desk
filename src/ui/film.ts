/*
 * A sheet of dark film, lifted by one corner. The maths is a real page curl: behind the line where
 * it still touches, the sheet rises around a soft bend and folds back over itself, corner and all.
 * From above you only ever see its back, so nothing on the page needs redrawing; this paints that
 * back (satin, with light sliding over the bend) and the shadows it drops, and leaves the rest clear.
 */
export interface Fold {
  /** Which way it's pulled: a unit vector, y down. */
  dx: number; dy: number
  /** How far along that way it has let go, from the bottom-left corner, in px. */
  s: number
  /** How tight the bend is, in px. */
  r: number
}

/** Pure: the fold at a moment, 0 to 1. The corner comes up steeply, then the pull evens out and the bend opens. */
export function foldAt(t: number, w: number, h: number): Fold {
  const a = ((64 - 24 * t) * Math.PI) / 180, dx = Math.cos(a), dy = -Math.sin(a), r = Math.min(w, h) * (0.07 + 0.12 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.5))
  return { dx, dy, r, s: -r * 0.2 + (w * dx - h * dy + r * 1.35) * t }
}
/**
 * Pure: the part of the page whose front you can still see, as a clip-path. Mostly that's the film
 * still lying flat; at the two ends of the fold it's also the sliver just starting up the bend, so
 * the edge there is a curve, not a straight cut.
 */
export const lyingOn = (f: Fold, w: number, h: number) => `polygon(${outline(f, w, h).join(',')})`
/** Pure: everywhere else. The outline is walked inside a frame bigger than the page, so it becomes a hole. */
export function bare(f: Fold, w: number, h: number) {
  const o = outline(f, w, h), b = 4 * (w + h), frame = [`${-b}px ${-b}px`, `${b}px ${-b}px`, `${b}px ${b}px`, `${-b}px ${b}px`, `${-b}px ${-b}px`]
  return `polygon(evenodd,${[...frame, ...o, o[0]].join(',')})`
}
function outline(f: Fold, w: number, h: number, n = 10): string[] {
  const { dx, dy, s, r } = f, far = 2 * (w + h), at = (u: number, v: number) => `${(dx * (s + u) - dy * v).toFixed(1)}px ${(h + dy * (s + u) + dx * v).toFixed(1)}px`
  // Where a line across the pull, `m` behind the fold, enters and leaves the sheet.
  const span = (m: number): [number, number] | null => {
    const X = dx * (s - m), Y = h + dy * (s - m); let a = -Infinity, b = Infinity
    for (const [o, d, hi] of [[X, -dy, w], [Y, dx, h]] as const) { const t0 = (0 - o) / d, t1 = (hi - o) / d; a = Math.max(a, Math.min(t0, t1)); b = Math.min(b, Math.max(t0, t1)) }
    return a < b ? [a, b] : null
  }
  const A: string[] = [], B: string[] = []; let last: [number, number] = span(0) ?? [0, 0], u = 0
  for (let i = 0; i <= n; i++) { const th = (i / n) * Math.PI / 2, q = span(r * th); if (q) { last = q; u = -r * Math.sin(th) } A.push(at(u, last[0])); B.push(at(u, last[1])) }
  return [at(0, -far), ...A, ...B.reverse(), at(0, far), at(far, far), at(far, -far)]
}

const VERT = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`
const FRAG = `#version 300 es
precision highp float;
uniform vec2 size,dir; uniform float s,r,px; out vec4 o;
const float PI=3.14159265;
// How far outside the sheet a point of it would be (negative: on it).
float off(vec2 q){ vec2 d=max(-q,q-size); return length(max(d,0.))+min(max(d.x,d.y),0.); }
float soft(float d,float w){ return 1.-smoothstep(0.,1.,clamp(d/w,0.,1.)); }
void main(){
  vec2 p=vec2(gl_FragCoord.x,size.y*px-gl_FragCoord.y)/px, o0=vec2(0.,size.y);
  float u=dot(p-o0,dir)-s, a=.75/px;
  vec3 c=vec3(0.); float A=0.;

  // ---- shadows first ----
  // On the bright page, beside the bend: close and soft, fading outwards.
  // Nothing at the very start, and gone again by the time the last corner has left.
  float far=dot(vec2(size.x,0.)-o0,dir), lift=smoothstep(0.,r*2.,s+r*.2)*(1.-smoothstep(far-r*1.6,far+r,s));
  vec2 b=p-dir*(u+r*PI*.5);                       // the bit of sheet standing highest there
  float by=soft(-r-u,r*2.1)*soft(off(b),r*1.3)*step(u,0.);
  A=max(A,by*by*.26*lift);
  // The sliver at each end that is only starting up the bend: you see its front, turning from the light.
  if(u>-r && u<=0.){ float t1=asin(clamp(-u/r,0.,1.)); vec2 f1=p-dir*(u+r*t1); float in1=smoothstep(a,-a,off(f1)); A=mix(A,.5*smoothstep(0.,1.4,t1),in1); }
  // On the film still lying, under the folded-over flap: the light comes from above left.
  vec2 q=p-vec2(r*.10,r*.20); float uq=dot(q-o0,dir)-s; vec2 m=q-dir*(2.*uq+PI*r);
  float under=soft(off(m),r*(.55+.5*clamp(uq/(r*6.),0.,1.)))*smoothstep(-r*.7,r*.35,uq);
  A=max(A,under*.55*lift*smoothstep(-r*.5,r*.5,u));

  // ---- the sheet's back ----
  float on=0., k=0.;                              // k: how far round the bend, 0 bottom .. 1 top
  if(u>-r && u<=0.){ float th=PI-asin(clamp(-u/r,0.,1.)); vec2 w=p-dir*(u+r*th); on=smoothstep(a,-a,off(w))*smoothstep(-r-a,-r+a,u); k=(th/PI-.5)*2.; }
  else if(u>0.){ vec2 w=p-dir*(2.*u+PI*r); on=smoothstep(a,-a,off(w)); k=1.+u/r; }
  if(on>0.){
    // Satin: dark where it turns away, a broad gleam just past the top of the bend, then calm.
    float gleam=exp(-pow((k-1.18)/.62,2.)), wide=exp(-pow((k-2.2)/2.6,2.));
    float turn=smoothstep(0.,.85,k);
    vec3 base=mix(vec3(.052,.050,.047),vec3(.112,.107,.101),turn);
    base+=vec3(.120,.115,.107)*gleam+vec3(.034,.032,.030)*wide;
    base+=vec3(.20,.165,.12)*pow(1.-min(k,1.),5.)*.55;       // the bright page below, caught on its underside
    vec2 w=p-dir*(2.*max(u,0.)+PI*r); base+=vec3(.05)*smoothstep(1.6,.2,abs(off(w)+.8))*step(0.,u); // the cut edge
    c=mix(c*A,base,on)/max(mix(A,1.,on),1e-4); A=mix(A,1.,on);
  }
  // A grain too fine to see, so the gradients never band.
  float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  c+=n/210.; o=vec4(clamp(c,0.,1.)*A,A);
}`

export interface Film { canvas: HTMLCanvasElement; draw(f: Fold): void }
let film: Film | null | undefined

/** Made once and kept. Null if this browser can't. */
export function getFilm(): Film | null {
  if (film !== undefined) return film
  film = null
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true })
  if (!gl) return null
  canvas.className = 'film'; canvas.setAttribute('aria-hidden', 'true')
  const p = gl.createProgram()!
  for (const [t, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) { const x = gl.createShader(t)!; gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) { console.info('film', gl.getShaderInfoLog(x)); return null } gl.attachShader(p, x) }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null
  gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray())
  const u = Object.fromEntries(['size', 'dir', 's', 'r', 'px'].map(n => [n, gl.getUniformLocation(p, n)]))
  canvas.addEventListener('webglcontextlost', () => { film = undefined })
  return film = {
    canvas,
    draw(f) {
      const w = innerWidth, h = innerHeight, d = Math.min(2, devicePixelRatio), W = Math.round(w * d), H = Math.round(h * d)
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
      gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(u.size, w, h); gl.uniform2f(u.dir, f.dx, f.dy); gl.uniform1f(u.s, f.s); gl.uniform1f(u.r, f.r); gl.uniform1f(u.px, d)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}
