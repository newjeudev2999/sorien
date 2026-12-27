import { APP_URL, TOKEN } from './site'
import { useEffect, useRef, useState } from 'react'
import { SEAL, Seal, WORD, Wordmark } from './brand'
import { INK, PINK, startGlass, type Painter } from './glass'
import { startMotion } from './motion'
import { startHashWall } from './hashwall'

const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
const eth = (x?: bigint) => (x == null ? '…' : (Number(x) / 1e18).toLocaleString(undefined, { maximumFractionDigits: 2 }))
/** One read of the relayer, shared by everything on the page. */
let asked: Promise<{ cap: string; nextFerry: number }> | undefined
const info = () => (asked ??= fetch('/api/info').then(r => r.json()).catch(e => { asked = undefined; throw e }))
/** The vault limit, read straight from the relayer. The trading code isn't loaded on this page. */
function useCap() {
  const [cap, set] = useState<bigint>()
  useEffect(() => { info().then(j => set(BigInt(String(j.cap).replace(/n$/, '')))).catch(() => {}) }, [])
  return cap
}

/** One line of a headline, behind a mask it rises out of. */
const L = ({ children }: { children: React.ReactNode }) => <span className="ln"><i>{children}</i></span>

/** The one real contract, to copy, and the way to buy it. */
function Token() {
  const [ok, set] = useState(false)
  if (!TOKEN.ca || !TOKEN.pons) return null
  return <div className="sori"><b>$SORI</b>
    <button onClick={() => { void navigator.clipboard?.writeText(TOKEN.ca).then(() => { set(true); setTimeout(() => set(false), 1600) }) }} aria-label="Copy the $SORI contract address"><code><span className="wide">{TOKEN.ca}</span><span className="thin">{TOKEN.ca.slice(0, 6)}…{TOKEN.ca.slice(-4)}</span></code><span aria-live="polite">{ok ? 'Copied' : 'Copy'}</span></button>
    <a href={TOKEN.pons} target="_blank" rel="noreferrer">Buy on Pons</a><a href="/sori">See the burns</a></div>
}

/** The hero: the seal, huge and cropped in the corner, and the line. The seal turns a little as the page scrolls away. */
function Hero() {
  return <section className="hero">
    <div className="stage sealed shown">
      <svg className="bigseal" viewBox="-70 -70 606 606" aria-hidden="true"><circle cx="233" cy="233" r="303" /><path d={SEAL} fillRule="evenodd" /></svg>
      <div className="stage-copy">
        <div><h1><L>Trade behind</L><L>the glass.</L></h1>
          <p className="line">The post-quantum private trading terminal on Robinhood Chain. 0% platform fee.</p></div>
        <div className="cta soon"><p>Coming soon</p><a className="go" href={APP_URL}>Trade alpha</a></div>
        <Token />
      </div>
      <picture className="win"><source media="(max-width:900px)" srcSet="/terminal-phone.webp" /><img src="/terminal.webp" width="1600" height="960" alt="The Sorien terminal: a coin's chart, the buy panel and a private balance. The coins shown are made up." fetchPriority="high" /></picture>
    </div>
  </section>
}

function End() {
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
      <a className="go" href={APP_URL}>Trade alpha</a>
    </div>
  </footer>
}

/** When the next ferry leaves, read from the relayer and counted down here. */
function useFerry() {
  const [at, set] = useState<number>(), [now, tick] = useState(Date.now())
  useEffect(() => { info().then(j => set(Number(j.nextFerry) || undefined)).catch(() => {}); const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t) }, [])
  if (!at) return '00:00'
  const s = Math.max(0, Math.round((at - now) / 1000)) % 3600
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** The three moves, one full card each. They stack as you scroll. */
function How() {
  const clock = useFerry()
  return <section id="how" className="moves3">
    <h2><L>Three moves.</L><L>None of them point back to you.</L></h2>
    <article className="mv mv-in">
      <p className="say">One-time address.<br />Fixed sizes.</p>
      <div className="vis">
        <ul className="addrs"><li className="live"><span>0x7c41…e09b</span><b>Used once</b></li><li><span>0x19af…03c2</span><b>Retired</b></li><li><span>0xd3e0…77b1</span><b>Retired</b></li></ul>
        <ul className="sizes">{['0.005', '0.02', '0.05'].map(v => <li key={v}><i /><i /><div><b>{v}</b><small>ETH</small></div></li>)}</ul>
      </div>
      <strong className="word">In</strong>
    </article>
    <article className="mv mv-inside">
      <p className="say">The chain sees a vault.<br />Never you.</p>
      <div className="vis">
        <div className="ticket" aria-hidden="true"><span className="whose">What you see</span><div className="seg2"><span className="on">Buy</span><span>Sell</span></div><small>You pay</small><div className="pay">0.02<em>ETH</em></div>
          <div className="kv2"><span>You get about</span><b>2.4M LONGCAT</b></div><div className="cta2">Buy LONGCAT</div></div>
      </div>
      <div className="sheet2" aria-hidden="true"><span className="whose">What the chain sees</span>
        <ul className="log">{[['bought LONGCAT', '0.02'], ['sold UNSEEN', '0.05'], ['bought BLOB', '0.005']].map(([t, v]) => <li key={t}><b>Vault</b><span>{t}</span><em>{v}</em></li>)}</ul></div>
      <strong className="word">Inside</strong>
    </article>
    <article className="mv mv-out">
      <p className="say">Everyone leaves<br />together.</p>
      <div className="vis">
        <div className="board"><p><span>Next ferry</span><span>Same size, same boat</span></p><div className="clock">{clock}</div><div className="berths">{Array.from({ length: 5 }, (_, i) => <i key={i} style={{ animationDelay: `${i * .5}s` }} />)}</div></div>
        <ul className="lands">{Array.from({ length: 5 }, (_, i) => <li key={i}><b>0.05</b><small>fresh wallet</small></li>)}</ul>
      </div>
      <strong className="word">Out</strong>
    </article>
  </section>
}

function Quantum() {
  const cv = useRef<HTMLCanvasElement>(null)
  useEffect(() => startHashWall(cv.current!, ['Hashes', 'only.'], still) ?? undefined, [])
  return <section className="proofs">
    <h2><L>Private by default.</L><L>Post-quantum</L><L>by design.</L></h2>
    <canvas ref={cv} className="hashes" role="img" aria-label="Hashes only." />
    <ul className="nones" aria-label="What Sorien's proofs leave out"><li><span>Elliptic curves</span><b>None</b></li><li><span>BN254</span><b>None</b></li><li><span>Trusted setup</span><b>None</b></li></ul>
  </section>
}

function Agent() {
  return <section className="ag">
    <h2><L>Give an agent</L><L>the wheel.</L><L>Keep the keys.</L></h2>
    <p className="ag-soon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3" /><rect x="4.500" y="11" width="15" height="10" rx="3" /></svg>Locked while we rebuild it. Coming back soon.</p>
    <ul className="sw" aria-label="What the agent can do">
      <li className="on"><h3>Buy coins</h3><span className="tog"><i /></span><small>Allowed</small></li>
      <li className="on"><h3>Sell coins</h3><span className="tog"><i /></span><small>Allowed</small></li>
      {['Withdraw', 'Send to anyone'].map(n => <li key={n} className="off"><h3>{n}</h3><span className="tog"><i><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></i></span><small>Locked by the proof</small></li>)}
    </ul>
  </section>
}

const FAQ: [string, (cap?: bigint) => React.ReactNode][] = [
  ['Is it safe?', cap => <>The proofs use hashes only, with no elliptic curve and no trusted setup. But we wrote the proof system ourselves and nobody outside has audited it yet, so a bug could empty the vault. So the vault holds at most {cap ? <>{eth(cap)} ETH</> : 'a fixed amount'}, a limit nobody can raise, and only so much can leave in any hour. Only put in what you can afford to lose.</>],
  ['What does it cost?', () => <>The platform fee is 0%. Each trade pays its own network fee out of the trade itself, so you never need gas in a wallet. The coin's pool charges its own swap fee, the same as trading there directly.</>],
  ['What if I lose my phone?', () => <>Your account is a passkey. If it syncs through iCloud Keychain or Google Password Manager, any of your devices opens it. If the passkey itself is gone, so is the balance. Nobody can reset it, because nobody else ever has it.</>],
]
function Faq() {
  const cap = useCap()
  return <section id="faq" className="faq">
    <h2><L>Questions,</L><L>answered plainly.</L></h2>
    <div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a(cap)}</p></details>)}<a className="more" href="#docs">Everything else is in the docs</a></div>
  </section>
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => startMotion(root.current!, still), [])
  return <div className="landing" ref={root}>
    <header className="top"><a href="#" className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href="#how">How it works</a><a href="/sori">$SORI</a><a href="#docs">Docs</a><a className="go small" href={APP_URL}>Trade alpha</a></nav></header>
    <Hero />
    <div className="sheet"><How /><Quantum /><Agent /><Faq />
      <End /></div>
  </div>
}
