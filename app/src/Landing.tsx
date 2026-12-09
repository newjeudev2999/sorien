import { useEffect, useRef, useState } from 'react'
import { formatEther } from 'viem'
import { SEAL, Seal, WORD, Wordmark } from './brand'
import { INK, PINK, startGlass, type Painter } from './glass'
import { startRings } from './rings'
import { store, useStore } from './store'

const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
const hype = (x?: bigint) => (x == null ? '…' : (+formatEther(x)).toLocaleString(undefined, { maximumFractionDigits: 2 }))

function Hero({ enter }: { enter: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), s = useStore(), [gl, setGl] = useState(true)
  useEffect(() => { const stop = startRings(cv.current!, still); if (!stop) setGl(false); return stop ?? undefined }, [])
  const left = s.info ? Math.max(0, s.info.nextFerry - Date.now()) : 0
  return <section className="hero">
    <div className="stage">
      {gl ? <canvas ref={cv} className="rings" aria-hidden="true" /> : <div className="rings still" aria-hidden="true" />}
      <div className="stage-copy">
        <h1>Trade behind<br />the glass.</h1>
        <div className="lede"><p>A private trading vault on Elysium. You buy and sell Montra coins from inside it, and the chain only ever sees the vault.</p>
          <div className="cta"><button className="go" onClick={enter}>Open Sorien</button><a className="ghost" href="#how">How it works</a></div></div>
      </div>
      <ul className="strip" aria-label="Live from the vault">
        <li><b>{hype(s.info?.exposure)} of {hype(s.info?.cap)} HYPE</b><span>in the vault right now</span></li>
        <li><b>{s.info ? `${Math.floor(left / 60000)} min` : '…'}</b><span>until the next ferry</span></li>
        <li><b>Hash-based</b><span>proofs, no trusted setup</span></li>
        <li><b>Elysium</b><span>with coins from Montra</span></li>
      </ul>
    </div>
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
