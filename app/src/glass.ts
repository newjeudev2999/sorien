// The hero: a live chart behind ribbed glass. Where you point, the glass clears.
// Plain WebGL2, no library. Falls back to a still image if WebGL is missing.

export type Bar = { o: number; h: number; l: number; c: number }

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D chart; uniform vec2 res; uniform vec2 lens; uniform float radius, rib, bend, frost, pan, t, dpr;
out vec4 o;
void main(){
  vec2 px = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  float d = distance(px, lens);
  float clear = smoothstep(radius, radius * .35, d);
  float fw = rib * dpr, c = floor(px.x / fw) * fw + fw * .5, u = (px.x - c) / (fw * .5);
  float k = mix(bend, 1., clear);
  float sx = c + u * fw * .5 * k;
  float lod = mix(frost, 0., clear);
  vec2 uv = vec2(sx / res.x * .86 + .14 * pan, px.y / res.y);
  float edge = clear * (1. - clear) * 4.;
  vec2 ca = vec2(edge * 2.2 * dpr / res.x, 0.);
  vec3 col = vec3(textureLod(chart, uv + ca, lod).r, textureLod(chart, uv, lod).g, textureLod(chart, uv - ca, lod).b);
  float glass = 1. - clear;
  col *= 1. - .085 * pow(abs(u), 3.) * glass;
  col += exp(-pow((u + .52) / .13, 2.)) * .05 * glass;
  col -= exp(-pow((u - .9) / .07, 2.)) * .025 * glass;
  float n = fract(sin(dot(px + t, vec2(12.9898, 78.233))) * 43758.5453);
  col += (n - .5) * .018;
  o = vec4(col, 1.);
}`

export const PAPER = [240, 233, 236], INK = [26, 15, 20], PINK = [247, 141, 177]

/** Draws the chart to an image the shader reads. Text space on the left fades back into the glass. */
function paint(cv: HTMLCanvasElement, bars: Bar[], wide: boolean) {
  const W = cv.width, H = cv.height, g = cv.getContext('2d')!
  g.fillStyle = `rgb(${PAPER})`; g.fillRect(0, 0, W, H)
  if (!bars.length) return
  const lo = Math.min(...bars.map(b => b.l)), hi = Math.max(...bars.map(b => b.h)), span = hi - lo || 1
  const top = H * (wide ? .1 : .2), bot = H * (wide ? .5 : .52), y = (v: number) => bot - ((v - lo) / span) * (bot - top)
  const step = W / bars.length, w = step * .56
  bars.forEach((b, i) => {
    const x = i * step + step / 2, up = b.c >= b.o, a = Math.min(1, .18 + (i / bars.length) * 1.25)
    const [r, gg, bb] = up ? INK : PINK
    g.fillStyle = g.strokeStyle = `rgba(${r},${gg},${bb},${a})`
    g.lineWidth = Math.max(2, step * .07); g.beginPath(); g.moveTo(x, y(b.h)); g.lineTo(x, y(b.l)); g.stroke()
    const t = y(Math.max(b.o, b.c)), h = Math.max(H * .008, Math.abs(y(b.o) - y(b.c))); g.fillRect(x - w / 2, t, w, h)
  })
}

/** A believable chart for when live data can't load. Same every visit. */
export function fakeBars(n = 64, seed = 7): Bar[] {
  let s = seed, p = 100; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  return Array.from({ length: n }, (_, i) => {
    const drift = i > n * .3 ? 1.6 : -.5, c = Math.max(20, p + drift + (r() - .5) * 9), b = { o: p, c, h: Math.max(p, c) + r() * 4, l: Math.min(p, c) - r() * 4 }
    p = c; return b
  })
}

export function startGlass(canvas: HTMLCanvasElement, getBars: () => Bar[], opts: { still: boolean }) {
  const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false })
  if (!gl) return null
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s }
  const prog = gl.createProgram()!; gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const U = (n: string) => gl.getUniformLocation(prog, n)
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const art = document.createElement('canvas')
  let W = 0, H = 0, dpr = 1, raf = 0, last = ''
  const upload = (force = false) => {
    const bars = getBars(), key = bars.length + ':' + (bars.at(-1)?.c ?? 0)
    if (!force && key === last) return; last = key
    paint(art, bars, W > H); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art); gl.generateMipmap(gl.TEXTURE_2D)
  }
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1); const r = canvas.getBoundingClientRect()
    W = canvas.width = Math.max(1, Math.round(r.width * dpr)); H = canvas.height = Math.max(1, Math.round(r.height * dpr))
    art.width = Math.min(2048, Math.round(W * 1.0)); art.height = Math.min(1400, Math.round(H * 1.0)); gl.viewport(0, 0, W, H); upload(true)
  }
  // The lens drifts on its own, and follows a finger or a pointer when there is one.
  const aim = { x: .7, y: .45, live: 0 }, now = { x: .7, y: .45 }
  const move = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); aim.x = (e.clientX - r.left) / r.width; aim.y = (e.clientY - r.top) / r.height; aim.live = performance.now() }
  window.addEventListener('pointermove', move, { passive: true })
  const ro = new ResizeObserver(size); ro.observe(canvas); size()
  const t0 = performance.now() - (opts.still ? 5000 : 0); let tick = 0
  const frame = (ms: number) => {
    const t = (ms - t0) / 1000, idle = ms - aim.live > 2500
    const tx = idle ? .64 + Math.sin(t * .23) * .2 : aim.x, ty = idle ? .42 + Math.sin(t * .31 + 1) * .12 : aim.y
    now.x += (tx - now.x) * .06; now.y += (ty - now.y) * .06
    if (ms - tick > 1200) { tick = ms; upload() }
    // One entrance: the glass starts rough and settles.
    const e = Math.min(1, t / 1.8), ease = 1 - Math.pow(1 - e, 3)
    gl.uniform2f(U('res'), W, H); gl.uniform2f(U('lens'), now.x * W, now.y * H)
    gl.uniform1f(U('radius'), Math.min(W, H) * (W > H ? .27 : .34) * ease)
    gl.uniform1f(U('rib'), W > H ? 26 : 20); gl.uniform1f(U('dpr'), dpr)
    gl.uniform1f(U('bend'), 2.4 + (1 - ease) * 5); gl.uniform1f(U('frost'), 3.1 + (1 - ease) * 3)
    gl.uniform1f(U('pan'), now.x); gl.uniform1f(U('t'), opts.still ? 0 : t % 100)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (!opts.still || t < 1.9) raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
  const vis = () => { cancelAnimationFrame(raf); if (!document.hidden) raf = requestAnimationFrame(frame) }
  document.addEventListener('visibilitychange', vis)
  return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('pointermove', move); document.removeEventListener('visibilitychange', vis); gl.getExtension('WEBGL_lose_context')?.loseContext() }
}
