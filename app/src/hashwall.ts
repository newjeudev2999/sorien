// A wall of hash digits that never stops changing. The digits that fall inside the words are lit, so the words are made of hashes.
const HEX = '0123456789abcdef'

export function startHashWall(cv: HTMLCanvasElement, words: string[], still: boolean) {
  const g = cv.getContext('2d'); if (!g) return null
  let cols = 0, rows = 0, cw = 0, ch = 0, fs = 0, dpr = 1, inside = new Uint8Array(0), raf = 0, shown = false, sweep = still ? 2 : 0, alive = true
  const paint = (i: number) => {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch, lit = inside[i] && (i % cols) / cols < sweep
    g.clearRect(x, y, cw, ch); g.fillStyle = lit ? '#f78db1' : 'rgba(240,233,236,.1)'; g.fillText(HEX[(Math.random() * 16) | 0], x + cw / 2, y + ch / 2)
  }
  function build() {
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height) return
    dpr = Math.min(1.5, devicePixelRatio || 1); cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr)
    fs = Math.max(5.5, Math.min(8, r.width / 190)) * dpr; cw = fs * .64; ch = fs * 1.08; cols = Math.floor(cv.width / cw); rows = Math.floor(cv.height / ch)
    // Draw the words once, off screen, and note which cells they cover.
    const m = document.createElement('canvas'); m.width = cv.width; m.height = cv.height; const k = m.getContext('2d')!
    const lines = words, family = "'Funnel Display Variable', system-ui, sans-serif"
    k.font = `700 100px ${family}`; const widest = Math.max(...lines.map(l => k.measureText(l).width))
    const size = Math.min((cv.width * .95 / widest) * 100, (cv.height * .98) / (lines.length * .86))
    k.font = `700 ${size}px ${family}`; k.textAlign = 'left'; k.textBaseline = 'alphabetic'; k.fillStyle = k.strokeStyle = '#fff'; k.lineWidth = size * .035; k.lineJoin = 'round'
    const top = (cv.height - lines.length * size * .86) / 2
    lines.forEach((l, i) => { const y = top + size * .74 + i * size * .86; k.fillText(l, size * .01, y); k.strokeText(l, size * .01, y) })
    const px = k.getImageData(0, 0, m.width, m.height).data; inside = new Uint8Array(cols * rows)
    for (let i = 0; i < inside.length; i++) { const x = Math.floor((i % cols + .5) * cw), y = Math.floor((Math.floor(i / cols) + .5) * ch); inside[i] = px[(y * m.width + x) * 4 + 3] > 110 ? 1 : 0 }
    g!.font = `600 ${fs}px 'Geist Mono Variable', ui-monospace, monospace`; g!.textAlign = 'center'; g!.textBaseline = 'middle'
    g!.clearRect(0, 0, cv.width, cv.height); for (let i = 0; i < inside.length; i++) paint(i)
  }
  let beat = 0
  function frame(ms = 0) {
    raf = 0; if (!shown || !alive) return
    if (ms - beat < 45) { raf = requestAnimationFrame(frame); return } beat = ms // about 20 changes a second reads the same and leaves the page free
    if (sweep < 1.05) { const from = Math.floor(sweep * cols); sweep += .03; const to = Math.min(cols, Math.ceil(sweep * cols)); for (let c = from; c < to; c++) for (let r = 0; r < rows; r++) paint(r * cols + c) }
    for (let n = Math.max(6, (cols * rows) >> 6); n--;) paint((Math.random() * cols * rows) | 0)
    if (!still) raf = requestAnimationFrame(frame)
  }
  const io = new IntersectionObserver(([e]) => { shown = e.isIntersecting; if (shown && !raf && !still) raf = requestAnimationFrame(frame) }, { rootMargin: '0px 0px -18% 0px' }); io.observe(cv)
  const ro = new ResizeObserver(() => build()); ro.observe(cv)
  void document.fonts.load("700 100px 'Funnel Display Variable'").then(() => document.fonts.ready).then(() => alive && build())
  return () => { alive = false; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect() }
}
