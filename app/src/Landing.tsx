import { useEffect, useRef, useState } from 'react'
import { SEAL, Seal, WORD, Wordmark } from './brand'
import { INK, PINK, startGlass, type Painter } from './glass'
import { startRings } from './rings'
import { startMotion } from './motion'

const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
const eth = (x?: bigint) => (x == null ? '…' : (Number(x) / 1e18).toLocaleString(undefined, { maximumFractionDigits: 2 }))
/** The vault limit, read straight from the relayer. The trading code isn't loaded on this page. */
function useCap() {
  const [cap, set] = useState<bigint>()
  useEffect(() => { fetch('/api/info').then(r => r.json()).then(j => set(BigInt(String(j.cap).replace(/n$/, '')))).catch(() => {}) }, [])
  return cap
}

/** One line of a headline, behind a mask it rises out of. */
const L = ({ children }: { children: React.ReactNode }) => <span className="ln"><i>{children}</i></span>

function Hero({ enter }: { enter: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), [gl, setGl] = useState(true)
  useEffect(() => { const stop = startRings(cv.current!, still); if (!stop) setGl(false); return stop ?? undefined }, [])
  return <section className="hero">
    <div className="stage">
      {gl ? <canvas ref={cv} className="rings" aria-hidden="true" /> : <div className="rings still" aria-hidden="true" />}
      <div className="stage-copy">
        <h1><L>Trade behind</L><L>the glass.</L></h1>
        <div className="lede"><p>The post-quantum private trading terminal on Robinhood Chain. Trade, hold and send privately, with proofs built on hashes instead of BN254 elliptic curves.</p>
          <div className="cta"><button className="go" onClick={enter}>Open Sorien</button></div></div>
      </div>
    </div>
  </section>
}

function End({ enter }: { enter: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), [gl, setGl] = useState(true)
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
  return <footer className="end">
    {gl ? <canvas ref={cv} className="glass" aria-hidden="true" /> : <Wordmark className="huge" h={300} />}
    <div className="end-copy">
      <h2><L>Nobody's watching.</L><L>That's the point.</L></h2>
      <button className="go" onClick={enter}>Open Sorien</button>
    </div>
  </footer>
}

/** A panel of ribbed glass that slides over its content when it scrolls into view. Hold or hover to peek behind it. */
function Frosted({ children, label }: { children: React.ReactNode; label: string }) {
  const el = useRef<HTMLDivElement>(null), [on, set] = useState(still), [peek, setPeek] = useState(false)
  useEffect(() => { const o = new IntersectionObserver(([e]) => e.isIntersecting && set(true), { threshold: .6 }); o.observe(el.current!); return () => o.disconnect() }, [])
  return <div ref={el} className={`frosted${on ? ' on' : ''}${peek ? ' peek' : ''}`} onPointerEnter={() => setPeek(true)} onPointerLeave={() => setPeek(false)} onPointerDown={() => setPeek(true)} onPointerUp={e => e.pointerType !== 'mouse' && setPeek(false)} onPointerCancel={() => setPeek(false)}>
    {children}<div className="pane" aria-hidden="true" /><span className="tag">{peek ? 'Only you see this' : label}</span></div>
}

function How() {
  return <section id="how" className="how">
    <h2><L>Three moves.</L><L>None of them point back to you.</L></h2>
    <div className="moves"><i className="thread" aria-hidden="true" />
      <article><h3>In</h3><p>Every deposit gets an address that's used once. Sizes are fixed at 0.005, 0.02 or 0.05 ETH, so yours looks like everyone else's.</p>
        <Frosted label="Used once"><p className="mono">0x7c41…e09b</p><p className="sub">1.0 ETH received</p></Frosted></article>
      <article><h3>Inside</h3><p>Your browser makes a proof, and a relayer sends the trade. Gas comes out of the trade itself, so no wallet of yours ever signs.</p>
        <Frosted label="You"><p className="sub">Bought 2.4M LONGCAT</p><p className="mono">from 0x9f2d…41aa</p></Frosted></article>
      <article><h3>Out</h3><p>Withdrawals of the same size leave together on the ferry. On chain it's one boat, with every rider looking the same.</p>
        <div className="ferry" aria-label="A ferry with five riders">{Array.from({ length: 5 }, (_, i) => <i key={i} style={{ animationDelay: `${i * .18}s` }} />)}<s /></div></article>
    </div>
  </section>
}

function Quantum() {
  return <section className="agent quantum">
    <div><h2><L>Private by default.</L><L>Post-quantum</L><L>by design.</L></h2>
      <p>Most crypto privacy runs on BN254, a curve the Ethereum Foundation now calls insecure. Sorien never used it. Every proof here is made from hashes alone, right on your phone.</p></div>
    <ul className="perm" aria-label="What Sorien's proofs rest on">
      <li className="no"><span>Elliptic curves</span><b>None</b></li><li className="no"><span>BN254</span><b>None</b></li><li className="no"><span>Trusted setup</span><b>None</b></li><li>Hashes<b>Only</b></li>
    </ul>
  </section>
}

function Agent() {
  return <section className="agent">
    <div><h2><L>Give an agent the wheel.</L><L>Keep the keys.</L></h2>
      <p>Move some ETH into a pocket and let an auto-trader work it. Its key can buy and sell. The proof itself stops it from withdrawing or sending your money anywhere.</p></div>
    <ul className="perm" aria-label="What the agent can do">
      <li>Buy coins<b>Yes</b></li><li>Sell coins<b>Yes</b></li><li className="no"><span>Withdraw</span><b>Never</b></li><li className="no"><span>Send to anyone</span><b>Never</b></li>
    </ul>
  </section>
}

const FAQ: [string, (cap?: bigint) => React.ReactNode][] = [
  ['What does the chain actually see?', () => <>ETH going into the vault in fixed sizes, the vault buying and selling coins, and withdrawals leaving together on the ferry. It doesn't see which deposit, trade or withdrawal is yours.</>],
  ['What does it cost?', () => <>There's no platform fee. Each trade pays its own network fee out of the trade itself, so you never need gas in a wallet. No sign-up, no subscription.</>],
  ['What if I lose my phone?', () => <>Your account is a passkey. If it syncs through iCloud Keychain or Google Password Manager, any of your devices opens it. If the passkey itself is gone, so is the balance. Nobody can reset it, not even us, because nobody else ever has it.</>],
  ['Can you freeze or take my money?', () => <>No. We can pause new deposits and trades if something looks wrong, but we can't touch a balance or block a withdrawal.</>],
  ['What if Sorien disappears?', () => <>The vault keeps running on Robinhood Chain without us. The code is open, so anyone can run the site and its relayer, and your passkey still opens your balance.</>],
  ['Why only fixed sizes?', () => <>If everyone deposits the same sizes, a deposit can't be matched to a withdrawal by its amount. Odd amounts would give you away.</>],
  ['Is it safe?', cap => <>The proofs use hashes only, with no elliptic curve and no trusted setup. But we wrote the proof system ourselves and nobody outside has audited it yet, so a bug could empty the vault. So the vault holds at most {cap ? <>{eth(cap)} ETH</> : 'a fixed amount'}, a limit set when it was deployed that nobody can raise, and only so much can leave in any hour. Only put in what you can afford to lose.</>],
  ['Is Sorien post-quantum?', () => <>Its privacy is. The proofs use hashes only, and notes you send to someone else need both X25519 and ML-KEM, NIST's post-quantum standard, to open. The wallets on Robinhood Chain itself still use ECDSA, like every EVM chain, and that part is the chain's to upgrade.</>],
  ['Is the agent an AI?', () => <>Not yet. Today it's an auto-trader that follows the rules you set, like buying a dip, and it runs while the tab is open. It can never withdraw or send your money.</>],
]
function Faq() {
  const cap = useCap()
  return <section id="faq" className="faq">
    <h2><L>Questions,</L><L>answered plainly.</L></h2>
    <div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a(cap)}</p></details>)}</div>
  </section>
}

/** The page's own line, passing behind two panes of ribbed glass. It only reads clearly in the gap between them. */
function Band() {
  return <div className="band" aria-hidden="true"><div className="band-track">{Array.from({ length: 6 }, (_, i) => <span key={i}>Trade behind the glass.</span>)}</div><i className="l" /><i className="r" /></div>
}

export function Landing({ enter }: { enter: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => startMotion(root.current!, still), [])
  return <div className="landing" ref={root}>
    <div className="veil" aria-hidden="true"><Seal s={84} /></div>
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true"><filter id="reed" x="-6%" y="-12%" width="112%" height="124%" colorInterpolationFilters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="0.05 0.0006" numOctaves="1" seed="11" result="n" /><feDisplacementMap in="SourceGraphic" in2="n" scale="0" xChannelSelector="R" yChannelSelector="G" /></filter></svg>
    <header className="top"><a href="#" className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href="#how">How it works</a><a href="#faq">Questions</a><button className="go small" onClick={enter}>Open Sorien</button></nav></header>
    <Hero enter={enter} />
    <div className="sheet"><How /><Quantum /><Agent /><Band /><Faq />
      <End enter={enter} /></div>
  </div>
}
