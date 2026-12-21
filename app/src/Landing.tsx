import { useEffect, useRef, useState } from 'react'
import { SEAL, Seal, WORD, Wordmark } from './brand'
import { INK, PINK, startGlass, type Painter } from './glass'
import { startRings } from './rings'
import { startMotion } from './motion'
import { startHashWall } from './hashwall'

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

/** The headline, laid out exactly as the stage lays it out, so copies of it line up to the pixel. */
const Line = ({ echo, enter }: { echo?: boolean; enter?: () => void }) => <div className={`stage-copy ${echo ? 'echo' : 'real'}`} aria-hidden={echo || undefined}>
  <h1><L><span className="w1">Trade</span> behind</L><L>the glass.</L></h1>
  <div className="lede"><p>The post-quantum private trading terminal on Robinhood Chain.</p>
    <div className="cta"><button className="go" tabIndex={echo ? -1 : undefined} onClick={enter}>Enter Sorien</button></div></div>
</div>

/** The hero says what it shows: a pane of ribbed glass stands over the headline, and the words behind it bend. Move, and the pane moves. */
function Hero({ enter }: { enter: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null), [gl, setGl] = useState(true)
  useEffect(() => { const stop = startRings(cv.current!, still); if (!stop) setGl(false); return stop ?? undefined }, [])
  useEffect(() => {
    const el = stage.current!, word = el.querySelector<HTMLElement>('.clear .w1')!
    let raf = 0, t = still ? 0 : el.offsetWidth, aim = 0, shown = true; const t0 = performance.now()
    const measure = () => { const s = el.getBoundingClientRect(), w = word.getBoundingClientRect(); el.style.setProperty('--sx', `${Math.round(w.right - s.left + w.height * .1)}px`) }
    const move = (e: PointerEvent) => { const r = el.getBoundingClientRect(); aim = ((e.clientX - r.left) / r.width - .5) * -Math.min(140, r.width * .1) }
    const frame = (now: number) => {
      raf = 0; if (!shown) return
      const k = Math.min(1, Math.max(0, (now - t0 - 1700) / 1500)), idle = Math.sin(now / 2600) * Math.min(18, el.offsetWidth * .02)
      // The pane arrives once, then follows the pointer or sways a little on its own.
      t = k < 1 ? el.offsetWidth * (1 - k) ** 3 : t + ((aim || idle) - t) * .06
      el.style.setProperty('--t', `${t.toFixed(1)}px`); raf = requestAnimationFrame(frame)
    }
    measure(); void document.fonts.ready.then(measure)
    const ro = new ResizeObserver(measure); ro.observe(el)
    const io = new IntersectionObserver(([e]) => { shown = e.isIntersecting; if (shown && !raf && !still) raf = requestAnimationFrame(frame) }); io.observe(el)
    if (still) el.style.setProperty('--t', '0px'); else { raf = requestAnimationFrame(frame); el.addEventListener('pointermove', move) }
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); el.removeEventListener('pointermove', move) }
  }, [])
  return <section className="hero">
    <div className="stage" ref={stage}>
      {gl ? <canvas ref={cv} className="rings" aria-hidden="true" /> : <div className="rings still" aria-hidden="true" />}
      <div className="clear"><Line echo /></div>
      <div className="slab" aria-hidden="true">{Array.from({ length: 72 }, (_, i) => <span key={i} className="rib" style={{ '--i': i } as React.CSSProperties}><span><Line echo /></span></span>)}</div>
      <Line enter={enter} />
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
      <button className="go" onClick={enter}>Enter Sorien</button>
    </div>
  </footer>
}

/** When the next ferry leaves, read from the relayer and counted down here. */
function useFerry() {
  const [at, set] = useState<number>(), [now, tick] = useState(Date.now())
  useEffect(() => { fetch('/api/info').then(r => r.json()).then(j => set(Number(j.nextFerry) || undefined)).catch(() => {}); const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t) }, [])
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
    <ul className="sw" aria-label="What the agent can do">
      <li className="on"><h3>Buy coins</h3><span className="tog"><i /></span><small>Allowed</small></li>
      <li className="on"><h3>Sell coins</h3><span className="tog"><i /></span><small>Allowed</small></li>
      {['Withdraw', 'Send to anyone'].map(n => <li key={n} className="off"><h3>{n}</h3><span className="tog"><i><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></i></span><small>Locked by the proof</small></li>)}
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
      <nav><a href="#how">How it works</a><a href="#faq">Questions</a><button className="go small" onClick={enter}>Enter Sorien</button></nav></header>
    <Hero enter={enter} />
    <div className="sheet"><How /><Quantum /><Agent /><Band /><Faq />
      <End enter={enter} /></div>
  </div>
}
