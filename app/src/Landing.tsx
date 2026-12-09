import { useEffect, useRef, useState } from 'react'
import { formatEther } from 'viem'
import { SEAL, Seal, WORD, Wordmark } from './brand'
import { drawChart, fakeBars, INK, PAPER, PINK, startGlass, type Bar, type Painter } from './glass'
import { store, useStore } from './store'

const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
const hype = (x?: bigint) => (x == null ? '…' : (+formatEther(x)).toLocaleString(undefined, { maximumFractionDigits: 2 }))

// Wallets that would show on any other chart. Inside the lens, they all turn into the vault.
const WALLETS = ['0x7c41…e09b', '0x9f2d…41aa', '0x03be…77c2', '0xa915…0d3f', '0x5e60…b8a1', '0xd4c9…2f06', '0x18fa…c93e', '0xbb02…6a4d']
const SIZE = ['0.1', '0.5', '1.0', '0.5', '0.1', '1.0', '0.5']

function heroPainter(bars: { current: Bar[] }, coins: () => string[]): Painter {
  return (g, W, H, seen) => {
    const wide = W > H, ink = `rgb(${INK})`, soft = 'rgba(26,15,20,.5)'
    g.fillStyle = `rgb(${PAPER})`; g.fillRect(0, 0, W, H)
    drawChart(g, W, H, bars.current, H * (wide ? .08 : .1), H * (wide ? .38 : .26))
    // The tape: one row per trade, newest on top. It moves on every 2.2 seconds.
    const tick = Math.floor(Date.now() / 2200), x0 = wide ? W * .52 : W * .06, x1 = wide ? W * .955 : W * .94, y0 = H * (wide ? .45 : .31), rows = wide ? 8 : 7, rh = H * (wide ? .058 : .036)
    const fs = rh * .44, sym = coins(), cw = x1 - x0
    g.textBaseline = 'middle'
    for (let k = 0; k < rows; k++) {
      const n = tick - k, y = y0 + k * rh, buy = (n * 7) % 5 !== 0, fade = 1 - k / (rows + 1)
      g.globalAlpha = fade
      g.fillStyle = 'rgba(26,15,20,.07)'; g.fillRect(x0, y + rh * .48, cw, Math.max(1, H * .0012))
      g.font = `650 ${fs}px "Funnel Sans Variable"`; g.fillStyle = buy ? ink : `rgb(${PINK})`; g.fillText(buy ? 'Buy' : 'Sell', x0, y)
      g.fillStyle = ink; g.fillText(sym[Math.abs(n) % sym.length], x0 + cw * .13, y)
      g.font = `500 ${fs}px "Funnel Sans Variable"`; g.fillStyle = soft; const sz = `${SIZE[Math.abs(n) % SIZE.length]} HYPE`; g.fillText(sz, x1 - g.measureText(sz).width, y)
      const wx = x0 + cw * (wide ? .36 : .34)
      if (seen) {
        const t = 'Sorien vault'; g.font = `650 ${fs}px "Funnel Sans Variable"`; const tw = g.measureText(t).width, px = wx + fs * .7
        g.fillStyle = `rgb(${PINK})`; g.beginPath(); g.roundRect(px - fs * .7, y - fs * .85, tw + fs * 1.4, fs * 1.7, fs); g.fill(); g.fillStyle = ink; g.fillText(t, px, y)
      } else { g.font = `600 ${fs}px ui-monospace, Menlo, monospace`; g.fillStyle = ink; g.fillText(WALLETS[Math.abs(n * 3) % WALLETS.length], wx, y) }
    }
    g.globalAlpha = 1
  }
}

function Hero({ enter }: { enter: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), tag = useRef<HTMLSpanElement>(null), s = useStore(), bars = useRef<Bar[]>(fakeBars()), [gl, setGl] = useState(true)
  const syms = useRef<string[]>(['LONGCAT', 'UNSEEN', 'BLOB']); if (s.coins.length) syms.current = s.coins.slice(0, 8).map(c => c.symbol)
  useEffect(() => {
    const c = s.coin; if (!c) return; let live = true
    store.candles(c.address, '1h').then(k => { if (live && k.length > 20) bars.current = k.slice(-64).map(x => ({ o: +x.open, h: +x.high, l: +x.low, c: +x.close })) }).catch(() => {})
    return () => { live = false }
  }, [s.coin?.address])
  useEffect(() => {
    let stop: (() => void) | null | undefined
    void document.fonts.ready.then(() => {
      stop = startGlass(cv.current!, heroPainter(bars, () => syms.current), {
        still, key: () => `${Math.floor(Date.now() / 2200)}:${bars.current.length}:${bars.current.at(-1)?.c}`,
        idle: t => innerWidth > innerHeight ? [.7 + Math.sin(t * .21) * .08, .66 + Math.sin(t * .33 + 1) * .12] : [.5 + Math.sin(t * .3) * .3, .4 + Math.sin(t * .23) * .06],
        onLens: (x, y, r) => { const e = tag.current, box = e?.parentElement; if (!e || !box) return; const W = box.clientWidth, H = box.clientHeight, z = W / box.getBoundingClientRect().width; const tall = H > W; let px = x * W + r * z * (tall ? -.3 : .5), py = tall ? y * H - r * z * .7 - e.offsetHeight : y * H + r * z * .62; px = Math.max(12, px); py = Math.max(80, py); px = Math.min(px, W - e.offsetWidth - 12); py = Math.min(py, H - e.offsetHeight - 12); e.style.transform = `translate(${px}px, ${py}px)` },
      })
      if (!stop) setGl(false)
    })
    return () => stop?.()
  }, [])
  return <section className="hero">
    {gl ? <><canvas ref={cv} className="glass" aria-hidden="true" /><span ref={tag} className="seen" aria-hidden="true">What the chain sees</span></> : <div className="glass still" aria-hidden="true" />}
    <div className="hero-copy">
      <h1>Trade behind<br />the glass.</h1>
      <p>A private trading vault on Elysium. You buy and sell Montra coins from inside it, and the chain only ever sees the vault.</p>
      <div className="cta"><button className="go" onClick={enter}>Open Sorien</button><a className="ghost" href="#how">See how it works</a></div>
    </div>
    <p className="hint" aria-hidden="true">{matchMedia('(pointer: coarse)').matches ? 'Drag to look through' : 'Move to look through'}</p>
  </section>
}

function End({ enter }: { enter: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), s = useStore(), [gl, setGl] = useState(true)
  useEffect(() => {
    const word = new Path2D(WORD), seal = new Path2D(SEAL)
    const paint: Painter = (g, W, H) => {
      g.fillStyle = `rgb(${INK})`; g.fillRect(0, 0, W, H)
      // Phones get the square stamp, so the letters stay big enough to read through the ribs.
      const [p, w, h] = W > H ? [word, 816, 346] : [seal, 466, 466], k = Math.min((W * (W > H ? .94 : .76)) / w, (H * .5) / h)
      g.save(); g.translate((W - w * k) / 2, H - h * k - H * .06); g.scale(k, k); g.fillStyle = `rgb(${PINK})`; g.fill(p, 'evenodd'); g.restore()
    }
    const stop = startGlass(cv.current!, paint, { still, rib: innerWidth < 700 ? 22 : 34, radius: .5, key: () => 'w', idle: t => [.5 + Math.sin(t * .25) * .38, .72 + Math.sin(t * .4) * .06] })
    if (!stop) setGl(false); return stop ?? undefined
  }, [])
  const left = s.info ? Math.max(0, s.info.nextFerry - Date.now()) : 0
  return <footer className="end">
    {gl ? <canvas ref={cv} className="glass" aria-hidden="true" /> : <Wordmark className="huge" h={300} />}
    <div className="end-copy">
      <h2>Nobody's watching.<br />That's the point.</h2>
      <button className="go" onClick={enter}>Open Sorien</button>
      <dl><div><dt>In the vault</dt><dd>{hype(s.info?.exposure)} of {hype(s.info?.cap)} HYPE</dd></div><div><dt>Next ferry</dt><dd>{s.info ? `${Math.floor(left / 60000)} min` : '…'}</dd></div><div><dt>Built on</dt><dd>Elysium, with coins from Montra</dd></div></dl>
    </div>
  </footer>
}

/** A panel of ribbed glass that slides over its content when it scrolls into view. */
function Frosted({ children, label }: { children: React.ReactNode; label: string }) {
  const el = useRef<HTMLDivElement>(null), [on, set] = useState(still)
  useEffect(() => { const o = new IntersectionObserver(([e]) => e.isIntersecting && set(true), { threshold: .6 }); o.observe(el.current!); return () => o.disconnect() }, [])
  return <div ref={el} className={`frosted${on ? ' on' : ''}`}>{children}<div className="pane" aria-hidden="true" /><span className="tag">{label}</span></div>
}

function How() {
  return <section id="how" className="how">
    <h2>Three moves.<br />None of them point back to you.</h2>
    <div className="moves">
      <article><h3>In</h3><p>Every deposit gets an address that's used once. Sizes are fixed at 0.1, 0.5 or 1 HYPE, so yours looks like everyone else's.</p>
        <Frosted label="Used once"><p className="mono">0x7c41…e09b</p><p className="sub">1.0 HYPE received</p></Frosted></article>
      <article><h3>Inside</h3><p>Your browser makes a proof, and a relayer sends the trade. Gas comes out of the trade itself, so no wallet of yours ever signs.</p>
        <Frosted label="You"><p className="sub">Bought 2.4M LONGCAT</p><p className="mono">from 0x9f2d…41aa</p></Frosted></article>
      <article><h3>Out</h3><p>Withdrawals of the same size leave together on the ferry. On chain it's one boat, with every rider looking the same.</p>
        <div className="ferry" aria-label="A ferry with five riders">{Array.from({ length: 5 }, (_, i) => <i key={i} style={{ animationDelay: `${i * .18}s` }} />)}</div></article>
    </div>
  </section>
}

function Agent() {
  return <section className="agent">
    <div><h2>Give an agent the wheel.<br />Keep the keys.</h2>
      <p>Move some HYPE into a pocket and let an auto-trader work it. Its key can buy and sell. The proof itself stops it from withdrawing or sending your money anywhere.</p></div>
    <ul className="perm" aria-label="What the agent can do">
      <li>Buy coins<b>Yes</b></li><li>Sell coins<b>Yes</b></li><li className="no"><span>Withdraw</span><b>Never</b></li><li className="no"><span>Send to anyone</span><b>Never</b></li>
    </ul>
  </section>
}

function Honest() {
  const s = useStore()
  return <section id="risks" className="honest">
    <h2>Plain about the risks.</h2>
    <div className="facts">
      <p><b>Hash-based proofs.</b> No elliptic curve, no trusted setup, nothing from the BN254 warning.</p>
      <p><b>Written by us, unaudited.</b> No cryptographer has reviewed it yet. A bug could empty the vault.</p>
      <p><b>Capped on purpose.</b> The vault holds at most {hype(s.info?.cap)} HYPE today, and the hard limit can never be raised.</p>
      <p><b>Your exit stays open.</b> We can pause deposits and trades. We can't touch balances or block a withdrawal.</p>
    </div>
  </section>
}

export function Landing({ enter }: { enter: () => void }) {
  return <div className="landing">
    <header className="top"><a href="#" className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href="#how">How it works</a><a href="#risks">Risks</a><button className="go small" onClick={enter}>Open Sorien</button></nav></header>
    <Hero enter={enter} /><How /><Agent /><Honest />
    <End enter={enter} />
  </div>
}
