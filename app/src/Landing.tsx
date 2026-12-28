import { APP_URL, TOKEN, EXPLORER, TELEGRAM } from './site'
import { useEffect, useRef, useState } from 'react'
import { Seal, Wordmark } from './brand'
import { startMotion } from './motion'
import night from './art/night.webp'
import nightPhone from './art/night-phone.webp'
import men from './art/men.webp'
import term from './art/terminal.webp'
import termPhone from './art/terminal-phone.webp'
import inArt from './art/in.webp'
import insideArt from './art/inside.webp'
import outArt from './art/out.webp'
import endArt from './art/end.webp'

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

/** The hero: a painted night with the seal for a moon, the line, and two people standing on the terminal to look at it. */
function Hero() {
  return <section className="hero">
    <div className="stage night">
      <picture className="sky"><source media="(max-width:600px)" srcSet={nightPhone} /><img src={night} alt="" fetchPriority="high" /></picture>
      <div className="stage-copy">
        <h1><L>Trade behind</L><L>the glass.</L></h1>
        <p className="line">The post-quantum private trading terminal on Robinhood Chain. 0% platform fee.</p>
        <a className="go" href={APP_URL}>Trade alpha</a>
      </div>
      <div className="shot"><img className="men" src={men} alt="" width="380" height="409" />
        <picture><source media="(max-width:600px)" srcSet={termPhone} /><img src={term} width="2000" height="640" alt="The Sorien terminal, open on $SORI: its chart, the buy panel and a private balance. The other coins shown are made up." fetchPriority="high" /></picture></div>
    </div>
  </section>
}

function End() {
  return <footer className="end2"><img src={endArt} alt="" loading="lazy" decoding="async" />
    <div><h2><L>Nobody's watching.</L><L>That's the point.</L></h2><a className="go" href={APP_URL}>Trade alpha</a><Token /><nav className="foot" aria-label="More"><a href={TELEGRAM} target="_blank" rel="noreferrer">Telegram</a><a href="/docs">Docs</a><a href="/changelog">Changelog</a><a href="https://github.com/newjeudev2999/sorien" target="_blank" rel="noreferrer">GitHub</a><a href={`${EXPLORER}/token/${TOKEN.ca}`} target="_blank" rel="noreferrer">$SORI contract</a></nav></div></footer>
}

/** When the next ferry leaves, read from the relayer and counted down here. */
function useFerry() {
  const [at, set] = useState<number>(), [now, tick] = useState(Date.now())
  useEffect(() => { info().then(j => set(Number(j.nextFerry) || undefined)).catch(() => {}); const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t) }, [])
  if (!at || at < now) return ''
  const s = Math.max(0, Math.round((at - now) / 1000)) % 3600
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** The three moves, one painting each. The one you point at opens wider. */
function How() {
  const clock = useFerry()
  return <section id="how" className="pm">
    <h2><L>Three moves.</L><L>None of them point back to you.</L></h2>
    <div>
      <article className="pc pc-in"><img src={inArt} alt="A gloved hand dropping a coin into a vault slot" loading="lazy" decoding="async" /><h3>In</h3><p>One-time address. Fixed sizes.</p></article>
      <article className="pc pc-inside"><img src={insideArt} alt="A crowd of people who all look the same, in front of a vault" loading="lazy" decoding="async" /><h3>Inside</h3><p>The chain sees a vault. Never you.</p></article>
      <article className="pc pc-out"><img src={outArt} alt="Three people leaving together on one boat" loading="lazy" decoding="async" /><h3>Out</h3><p>Everyone leaves together.</p>{clock && <span className="boat-in">Next boat <b>{clock}</b></span>}</article>
    </div>
  </section>
}

const HASHES = Array.from({ length: 5200 }, (_, i) => ((i * 7919 + (i * i) % 8191) % 16).toString(16)).join('')
function Quantum() {
  return <section className="pq"><pre aria-hidden="true">{HASHES}</pre>
    <h2><L>Private by default.</L><L>Post-quantum</L><L>by design.</L></h2>
    <ul className="nones"><li><span>What our proofs use</span><b>Hashes only</b></li><li><span>BN254 in the proofs</span><b>None</b></li><li><span>Trusted setup</span><b>None</b></li></ul>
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
    <div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a(cap)}</p></details>)}<a className="more" href="/docs">Everything else is in the docs</a></div>
  </section>
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => startMotion(root.current!, still), [])
  return <div className="landing" ref={root}>
    <header className="top"><a href="#" className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href="#how">How it works</a><a href="/contest">Competition</a><a href="/sori">$SORI</a><a href="/docs">Docs</a><a className="go small" href={APP_URL}>Trade alpha</a></nav></header>
    <Hero />
    <div className="sheet"><How /><Quantum /><Faq />
      <End /></div>
  </div>
}
