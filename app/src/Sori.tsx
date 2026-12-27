import { useEffect, useRef, useState } from 'react'
import { Seal, Wordmark } from './brand'
import { APP_URL, EXPLORER, TOKEN, TOKEN_START } from './site'
import coinUrl from './sori-coin.webp'

const still = matchMedia('(prefers-reduced-motion: reduce)').matches
type Burn = { amount: string; from: string; at: number; tx: string }
type Info = { supply: string; dead: string; pool: string; vault?: string; holders?: number; burns: Burn[] | null; coin: { priceUsd: number; marketCapUsd: number; liquidityUsd: number; volume24hUsd: number } | null }
const units = (w: string) => Number(BigInt(w) / 10n ** 14n) / 1e4
const whole = (n: number) => Math.floor(n).toLocaleString('en-US')
/** A share of the launch supply. It is rounded down, so the page never claims more than was burned. */
const pct = (n: number) => { const p = (n / TOKEN_START) * 100; return p > 0 && p < .01 ? 'under 0.01%' : `${(Math.floor(p * 100 + 1e-6) / 100).toFixed(2).replace(/\.?0+$/, '')}%` }
const usd = (n: number) => '$' + n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: n < 100 ? 2 : 1 })
function Price({ n }: { n: number }) {
  if (n >= .01) return <>${n.toLocaleString('en-US', { maximumFractionDigits: 4 })}</>
  const s = n.toFixed(18).slice(2), z = s.search(/[1-9]/); if (z < 0) return <>$0</>
  return <span aria-label={`$${n.toFixed(z + 3)}`}>{z > 2 ? <>$0.0<sub>{z}</sub></> : `$0.${'0'.repeat(z)}`}{s.slice(z, z + 3)}</span>
}

/** Our coin with a slice burned out of it. The slice is exactly the share of the supply that is gone. */
function Coin({ gone }: { gone: number }) {
  const cv = useRef<HTMLCanvasElement>(null), at = useRef(0)
  useEffect(() => {
    const el = cv.current!, g = el.getContext('2d')!, S = el.width = el.height = 1600, R = 610, im = new Image(); let raf = 0, live = true, seen = true, begin = 0, from = at.current
    let sd = 5; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647, full = gone * Math.PI * 2, calm = Math.min(1, full / .4)
    const rough = (k: number) => { let o = 0; return Array.from({ length: 71 }, (_, i) => { const q = i / 70; o = (o + (rnd() - .5) * 15) * .86; return [q * (R + 40), (o + Math.sin(q * 19 + k) * 9 + Math.sin(q * 43 + k * 2) * 5) * Math.min(1, q * 5) * calm] }) }
    const E = [rough(1), rough(4)], sparks = Array.from({ length: 150 }, () => ({ p: rnd(), v: .035 + rnd() * .07, a: rnd(), z: .5 + rnd(), c: ['#ff7a5c', '#ffb27a', '#f78db1', '#ffe3c0'][Math.floor(rnd() * 4)] }))
    const turn = (e: number[][], a: number) => e.map(([x, y]) => [Math.cos(a) * x - Math.sin(a) * y, Math.sin(a) * x + Math.cos(a) * y])
    const draw = (w: number, t: number) => {
      const mid = -.62, a0 = mid - w / 2, a1 = mid + w / 2, e0 = turn(E[0], a0), e1 = turn(E[1], a1), body = new Path2D()
      if (w > .002) { e1.forEach((p, i) => (i ? body.lineTo(p[0], p[1]) : body.moveTo(p[0], p[1]))); body.arc(0, 0, R + 40, a1, a0 + Math.PI * 2); [...e0].reverse().forEach(p => body.lineTo(p[0], p[1])); body.closePath() } else body.arc(0, 0, R + 40, 0, 7)
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, S, S); g.translate(S / 2, S / 2 + 20)
      const disc = new Path2D(); disc.arc(0, 0, R, 0, 7)
      g.fillStyle = '#a3204a'; for (let i = 34; i > 0; i -= 2) { g.save(); g.translate(-i, i * .66); g.clip(body); g.fill(disc); g.restore() }
      g.save(); g.clip(body); g.clip(disc); g.drawImage(im, -R, -R, R * 2, R * 2); g.lineWidth = 60; g.strokeStyle = '#ffd3df'; g.stroke(disc); g.restore()
      if (w > .002) {
        g.save(); g.clip(disc); g.lineJoin = 'round'; const k = .35 + .65 * calm, hot = .82 + .18 * Math.sin(t * 3.1) * Math.sin(t * 1.7)
        const line = (lw: number, c: string, b = 0, bc = '') => { g.lineWidth = lw * k; g.strokeStyle = c; g.shadowBlur = b * hot; g.shadowColor = bc; for (const e of [e0, e1]) { g.beginPath(); e.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke() } }
        line(106, 'rgba(60,8,28,.28)'); line(70, 'rgba(40,6,18,.5)'); line(40, '#1a0f14'); line(17, '#ff4d6d', 54, '#ff3b6b'); line(8, '#ffb27a', 24, '#ff7a4d'); line(3, '#fff0d8', 8, '#ffd9a0'); g.restore()
        for (const s of sparks) { const q = (s.p + t * s.v) % 1, a = a0 + w * s.a + Math.sin(t * .7 + s.z * 9) * .05, d = 110 + q * 760; g.globalAlpha = Math.min(1, q * 8) * (1 - q) * Math.min(1, w / Math.max(full, .001)); g.fillStyle = s.c; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d - q * 130, ((1 - q) * 6.5 + 1.5) * s.z, 0, 7); g.fill() }
        g.globalAlpha = 1
      }
    }
    // The coin opens once. After that only the embers move, at half speed, and only while they can be seen.
    let odd = 0
    const loop = (now: number) => { if (!live) return; raf = requestAnimationFrame(loop); if (!seen || document.hidden) return; begin ||= now; const u = Math.min(1, Math.max(0, (now - begin - 350) / 1700)), k = 1 - (1 - u) ** 4; if (u === 1 && odd++ % 2) return; at.current = from + (full - from) * k; draw(at.current, now / 1000) }
    im.onload = () => { if (!live) return; if (still || !full) { at.current = full; draw(full, 1) } else raf = requestAnimationFrame(loop) }; im.src = coinUrl
    const io = new IntersectionObserver(e => { seen = e[0].isIntersecting }); io.observe(el)
    return () => { live = false; cancelAnimationFrame(raf); io.disconnect() }
  }, [gone])
  return <canvas ref={cv} className="burncoin" role="img" aria-label={gone > 0 ? `The Sorien coin with ${pct(gone * TOKEN_START)} of it burned away` : 'The Sorien coin'} />
}

/** Counts up to a new total, so a burn that lands while you watch can be seen happening. */
function Count({ n }: { n: number }) {
  const [v, set] = useState(n), was = useRef(n)
  useEffect(() => { const a = was.current; if (a === n || still) { was.current = n; set(n); return } let raf = 0; const t0 = performance.now(); const f = (t: number) => { const u = Math.min(1, (t - t0) / 1600), x = a + (n - a) * (1 - (1 - u) ** 4); was.current = x; set(u === 1 ? n : x); if (u < 1) raf = requestAnimationFrame(f); else was.current = n }; raf = requestAnimationFrame(f); return () => cancelAnimationFrame(raf) }, [n])
  return <>{whole(v)}</>
}

export default function Sori() {
  const [d, set] = useState<Info | null>(null), [bad, setBad] = useState(false), [ok, setOk] = useState(false), [all, setAll] = useState(false)
  useEffect(() => {
    document.title = '$SORI, the Sorien token'; let on = true
    const load = () => fetch(`/api/tokens/${TOKEN.ca}/burns`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : Promise.reject())).then((j: Info) => { if (on) { set(j); setBad(false) } }).catch(() => { if (on) setBad(true) })
    void load(); const t = setInterval(() => { if (!document.hidden) void load() }, 8_000), back = () => { if (!document.hidden) void load() }; document.addEventListener('visibilitychange', back); return () => { on = false; clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [])
  const burned = d ? Math.max(0, TOKEN_START - units(d.supply)) + units(d.dead) : null, pool = d ? units(d.pool) : 0, vault = d?.vault ? units(d.vault) : 0, rest = Math.max(0, TOKEN_START - (burned ?? 0) - pool - vault)
  // The proof: every transfer listed has to add up to exactly what the chain says is gone.
  const adds = !!d?.burns && d.burns.reduce((s, b) => s + BigInt(b.amount), 0n) === BigInt(TOKEN_START) * 10n ** 18n - BigInt(d.supply) + BigInt(d.dead)
  const list = (d?.burns ?? []).filter(b => units(b.amount) >= 1000), hidden = (d?.burns?.length ?? 0) - list.length, shown = all ? list : list.slice(0, 8), c = d?.coin
  const parts = [['Burned', burned ?? 0, '#1a0f14'], ['Trading pool', pool, '#f78db1'], ['Held privately in Sorien', vault, '#e0325e'], ['All other wallets', rest, '#f6d9e2']] as const
  const stats = [c?.priceUsd ? [<Price key="p" n={c.priceUsd} />, 'Price'] : null, c?.marketCapUsd ? [usd(c.marketCapUsd), 'Market cap'] : null, c?.liquidityUsd ? [usd(c.liquidityUsd), 'Liquidity'] : null, d?.holders ? [whole(d.holders), 'Holders'] : null, c?.volume24hUsd ? [usd(c.volume24hUsd), 'Traded in 24h'] : null].filter(Boolean) as [React.ReactNode, string][]
  return <div className="landing soripage">
    <header className="top"><a href="/" className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href="/#how">How it works</a><a href="/contest">Competition</a><a href="/sori" aria-current="page">$SORI</a><a href="/docs">Docs</a><a className="go small" href={APP_URL.startsWith('#') ? '/' + APP_URL : APP_URL}>Trade alpha</a></nav></header>
    <main>
      <section className="burnstage"><Coin gone={burned == null ? 0 : Math.min(1, burned / TOKEN_START)} />
        <div className="bs-top"><h1>$SORI</h1><p>{burned ? <>A piece of this coin is gone. <br />We burned it.</> : 'The Sorien token.'}</p></div>
        <div className="bs-low"><div aria-live="polite">{burned == null ? <p className="wait">{bad ? 'The chain isn’t answering right now. Trying again.' : 'Reading the chain'}</p> : burned > 0 ? <><b className="gone"><Count n={burned} /></b><p>burned so far, {pct(burned)} of the supply</p></> : <p className="wait">Nothing burned yet</p>}</div>
          <div className="bs-act"><a className="go" href={TOKEN.pons} target="_blank" rel="noreferrer">Buy on Pons</a>
            <button onClick={() => { void navigator.clipboard?.writeText(TOKEN.ca).then(() => { setOk(true); setTimeout(() => setOk(false), 1600) }) }} aria-label="Copy the $SORI contract address"><code><span className="wide">{TOKEN.ca}</span><span className="thin">{TOKEN.ca.slice(0, 6)}…{TOKEN.ca.slice(-4)}</span></code><b aria-live="polite">{ok ? 'Copied' : 'Copy'}</b></button></div></div>
      </section>
      {stats.length > 0 && <dl className="bstats">{stats.map(([v, k]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {d && <><section className="bsec"><h2>Every burn, with proof.</h2>
        <p>Burned coins sit at an address nobody has a key to. <a href={`${EXPLORER}/token/${TOKEN.ca}?tab=holders`} target="_blank" rel="noreferrer">Check it yourself</a></p>
        {d.burns == null ? <p className="none">The list isn’t loading right now. The total above still comes straight from the chain.</p> : list.length === 0 ? <p className="none">No burns yet.</p> :
          <><p className="adds" role="status">{bad ? 'The chain stopped answering. These are the last numbers we read.' : adds ? <><i />Live. These add up to exactly what’s gone.</> : 'A new burn just landed. Its details are on the way.'}</p><ul className="blog">{shown.map((b, i) => <li key={b.tx + i}><b>{Math.round(units(b.amount)).toLocaleString('en-US')}</b><span>{pct(units(b.amount))} of supply</span><time dateTime={new Date(b.at).toISOString()}>{new Date(b.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time><code>from {b.from.slice(0, 6)}…{b.from.slice(-4)}</code><a href={`${EXPLORER}/tx/${b.tx}`} target="_blank" rel="noreferrer">See it on chain</a></li>)}</ul></>}
        {!all && list.length > 8 && <button className="more" onClick={() => setAll(true)}>Show all {list.length}</button>}
        {hidden > 0 && <p className="none">Burns under 1,000 $SORI count in the total but aren’t listed.</p>}</section>
      <section className="bsec"><h2>Where the rest sits.</h2>
        <div className="bbar" aria-hidden="true">{parts.map(([k, n, col]) => n > 0 && <i key={k} style={{ flexGrow: n / TOKEN_START, background: col }} />)}</div>
        <dl className="bleg">{parts.map(([k, n, col], i) => (i !== 2 || vault > 0) && <div key={k}><dt><i style={{ background: col }} />{k}</dt><dd>{pct(n)}</dd></div>)}</dl></section></>}
    </main>
  </div>
}
