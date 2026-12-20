// The hero's moving rings. Same maths as the shader Eric picked, coloured in Sorien's ink, pink and lilac,
// and drawn with plain WebGL so the page doesn't pay for a 3D library.
const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`
const FRAG = `
precision highp float;
uniform vec2 res, drift, focus; uniform float time;
void main(){
  vec2 uv = (gl_FragCoord.xy * 2. - res) / min(res.x, res.y);
  uv -= focus + drift * .12;
  float t = time * .05, w = .002;
  vec3 c = vec3(0.);
  // Two waves half a cycle apart, so the panel is never empty.
  for (int k = 0; k < 2; k++) for (int j = 0; j < 3; j++) for (int i = 0; i < 5; i++)
    c[j] += (k == 0 ? 1. : .8) * w * float(i * i) / abs(fract(t + .5 * float(k) - .01 * float(j) + float(i) * .01) * 2.8 - length(uv) + mod(uv.x + uv.y, .2));
  c = c / (1. + c) * 1.15;
  vec3 ink = vec3(.102, .059, .078), pink = vec3(.969, .553, .694), lilac = vec3(.78, .66, 1.), milk = vec3(1., .94, .96);
  vec3 col = ink + c.r * pink * .9 + c.g * lilac * .42 + c.b * milk * .22;
  float v = smoothstep(1.6, .1, length(uv));
  col = mix(ink, col, .35 + .65 * v);
  float n = fract(sin(dot(gl_FragCoord.xy + time, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor = vec4(col + (n - .5) * .03, 1.);
}`

export function startRings(canvas: HTMLCanvasElement, still: boolean) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false })
  if (!gl) return null
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s }
  const prog = gl.createProgram()!; gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const U = (n: string) => gl.getUniformLocation(prog, n)
  // A phone has fewer pixels to spare, so it draws at most 1.5 times the screen.
  const size = () => { const d = Math.min(innerWidth < 700 ? 1.5 : 2, devicePixelRatio || 1), r = canvas.getBoundingClientRect(); canvas.width = Math.max(1, Math.round(r.width * d)); canvas.height = Math.max(1, Math.round(r.height * d)); gl.viewport(0, 0, canvas.width, canvas.height) }
  const ro = new ResizeObserver(size); ro.observe(canvas); size()
  // The centre leans a little towards the pointer.
  const aim = { x: 0, y: 0 }, now = { x: 0, y: 0 }
  const move = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); aim.x = ((e.clientX - r.left) / r.width - .5) * 2; aim.y = -((e.clientY - r.top) / r.height - .5) * 2 }
  addEventListener('pointermove', move, { passive: true })
  let raf = 0, shown = true; const t0 = performance.now()
  const frame = () => {
    const time = 30 + ((performance.now() - t0) / 1000) * 2.4; now.x += (aim.x - now.x) * .04; now.y += (aim.y - now.y) * .04
    gl.uniform2f(U('res'), canvas.width, canvas.height); gl.uniform1f(U('time'), still ? 46 : time); const wide = canvas.width > canvas.height; gl.uniform2f(U('focus'), wide ? .5 : .1, wide ? .2 : .38); gl.uniform2f(U('drift'), now.x, now.y)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (shown && !still) raf = requestAnimationFrame(frame)
  }
  const io = new IntersectionObserver(([e]) => { shown = e.isIntersecting; cancelAnimationFrame(raf); if (shown) raf = requestAnimationFrame(frame) }); io.observe(canvas)
  raf = requestAnimationFrame(frame)
  return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); removeEventListener('pointermove', move) }
}
