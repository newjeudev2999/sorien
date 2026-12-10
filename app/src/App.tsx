import { Seal, Wordmark } from './brand'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createChart, ColorType, CrosshairMode, LineStyle, LineType } from 'lightweight-charts'
import { formatEther, isAddress, parseEther, type Hex } from 'viem'
import { HYPE } from './zk/core'
import { SIZES, passkeysWork, same, store, trace, useStore, type Coin, type Holder, type Rules, type Sort, type Trade } from './store'

const usd = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(n < 1 ? 4 : 2)}`)
const num = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3))))
const fiat = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const amt = (b: bigint) => num(Number(formatEther(b)))
const SUB = '₀₁₂₃₄₅₆₇₈₉'
const price = (n: number) => { if (!(n > 0)) return '$0'; if (n >= 1) return `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`; if (n >= .01) return `$${n.toFixed(4)}`; const z = Math.floor(-Math.log10(n)), d = Math.round(n * 10 ** (z + 3)).toString().slice(0, 3); return `$0.0${String(z - 1).split('').map(x => SUB[+x]).join('')}${d}` }
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const toWei = (s: string) => { try { const n = parseEther(s.replace(',', '.')); return n > 0n ? n : 0n } catch { return 0n } }
const copy = (t: string) => navigator.clipboard?.writeText(t)

function useAction() {
  const [error, setError] = useState(''), [done, setDone] = useState('')
  const go = async (f: () => Promise<unknown>, ok: string) => { setError(''); setDone(''); try { await f(); setDone(ok) } catch (e) { const m = (e as { shortMessage?: string; message: string }); setError(m.shortMessage ?? m.message) } }
  return { go, say: <>{error && <p className="bad note" role="alert">{error}</p>}{done && <p className="good note" role="status">{done}</p>}</>, clear: () => { setError(''); setDone('') } }
}
function Copy({ text, children }: { text: string; children: ReactNode }) {
  const [ok, set] = useState(false)
  return <button className="quiet" onClick={() => { void copy(text); set(true); setTimeout(() => set(false), 1400) }}>{ok ? 'Copied' : children}</button>
}
const Pic = ({ c }: { c: Coin }) => { const [bad, set] = useState(false); return c.imageUrl && !bad ? <img className="pic" src={c.imageUrl} alt="" loading="lazy" onError={() => set(true)} /> : <span className="pic">{c.symbol.slice(0, 1)}</span> }
const Chg = ({ v }: { v: number | null }) => (v == null ? <span className="chg">new</span> : <span className={`chg ${v >= 0 ? 'up' : 'down'}`}>{v >= 0 ? '+' : ''}{v.toFixed(1)}%</span>)

const SORTS: [Sort, string][] = [['trending', 'Hot'], ['volume', 'Vol'], ['new', 'New'], ['gainers', 'Gainers'], ['losers', 'Losers'], ['mcap', 'Cap']]
function Coins({ pick }: { pick: () => void }) {
  const s = useStore(), [q, setQ] = useState(''), [found, setFound] = useState<Coin[] | null>(null)
  useEffect(() => { if (q.trim().length < 2) { setFound(null); return } let live = true; const t = setTimeout(async () => { const r = await store.loadCoins(q.trim()); if (live) setFound(r) }, 250); return () => { live = false; clearTimeout(t) } }, [q])
  const list = found ?? s.coins
  return <section className="coins" aria-label="Coins">
    <span className="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg><input type="search" placeholder="Search coins or paste an address" value={q} onChange={e => setQ(e.target.value)} aria-label="Search coins" /></span><div className="sorts" role="tablist" aria-label="Sort coins">{SORTS.map(([k, l]) => <button key={k} role="tab" aria-selected={!found && s.sort === k} onClick={() => { setQ(''); void store.sortBy(k) }}>{l}</button>)}</div>
    {s.coinsError && <p className="note bad">{s.coinsError}</p>}
    <ul onScroll={e => { const u = e.currentTarget; if (!found && u.scrollTop + u.clientHeight > u.scrollHeight - 400) void store.loadMore() }}>{list.map(c => <li key={c.address}><button className={s.coin && same(c.address, s.coin.address) ? 'row on' : 'row'} onClick={() => { store.coin = c; store.bump(); pick() }}>
      <Pic c={c} /><span className="sym"><b>{c.symbol}</b><small>{c.name}</small></span><span className="r"><b>{usd(c.marketCapUsd)}</b><Chg v={c.change24hPct} /></span></button></li>)}
      {!found && s.more && <li className="note more">Loading more coins</li>}
      {!found && !list.length && !s.coinsError && <li className="note more">Loading coins</li>}
      {found && !found.length && <li className="note">No coin paired with HYPE matches that.</li>}</ul>
  </section>
}

/** New trades, as they land, for anything on screen that wants them. */
const bus = new EventTarget()
type Fresh = { coin: string; trades: Trade[] }
const SECS: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 }

/** Dark or light inside the terminal. Starts from the device's setting until you pick one. */
type Mode = 'light' | 'dark' | 'midnight'
const MODES: Mode[] = ['light', 'dark', 'midnight']
/** Light, dark or midnight inside the terminal. Starts from the device's setting until you pick one. */
const theme = {
  get(): Mode { try { const v = localStorage.getItem('sorien.theme') as Mode | null; return v && MODES.includes(v) ? v : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } catch { return 'light' } },
  apply(m: Mode) { const c = document.documentElement.classList; c.toggle('dark', m !== 'light'); c.toggle('midnight', m === 'midnight') },
  set(m: Mode) { try { localStorage.setItem('sorien.theme', m) } catch { /* private mode */ } theme.apply(m); bus.dispatchEvent(new Event('theme')) },
}
function useMode() { const [m, set] = useState(theme.get); useEffect(() => { const f = () => set(theme.get()); bus.addEventListener('theme', f); return () => bus.removeEventListener('theme', f) }, []); return m }
const ICON: Record<Mode, React.ReactNode> = {
  light: <><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></>,
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
  midnight: <><path d="M18 15.5A7 7 0 0 1 8.5 6a7 7 0 1 0 9.5 9.5Z" /><path d="M17.5 3.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6zM21 9l.35.9.9.35-.9.35L21 11.5l-.35-.9-.9-.35.9-.35z" /></>,
}


const IVS = ['1m', '5m', '15m', '1h', '4h', '1d']
type Bar = { o: number; h: number; l: number; c: number; v: number }
function Chart({ coin }: { coin: Coin }) {
  const box = useRef<HTMLDivElement>(null), mode = useMode(), dk = mode !== 'light', mn = mode === 'midnight', [iv, setIv] = useState('1m'), first = useRef<number | null>(null), [msg, setMsg] = useState(''), [leg, setLeg] = useState<Bar | null>(null), last = useRef<Bar | null>(null)
  useEffect(() => {
    const el = box.current!; let live = true
    const INK = mn ? '#e8ecf6' : dk ? '#f0e9ec' : '#1a0f14', inkA = (a: number) => mn ? `rgba(232,236,246,${a})` : dk ? `rgba(240,233,236,${a})` : `rgba(26,15,20,${a})`, UPV = inkA(dk ? .18 : .13), DNV = dk ? 'rgba(247,141,177,.45)' : 'rgba(247,141,177,.35)'
    // One number of decimals for the whole axis, picked from the coin's price.
    const p0 = coin.priceUsd > 0 ? coin.priceUsd : 1, dp = p0 >= 1 ? 2 : Math.min(14, Math.floor(-Math.log10(p0)) + 3)
    const ch = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: mn ? '#7d879e' : dk ? '#8f7f87' : '#9a8a92', fontFamily: 'Funnel Sans Variable', fontSize: 11, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: inkA(.05) } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: inkA(.22), width: 1, style: LineStyle.Dashed, labelBackgroundColor: mn ? '#26304a' : dk ? '#3a2b32' : '#1a0f14' }, horzLine: { color: inkA(.22), width: 1, style: LineStyle.Dashed, labelBackgroundColor: mn ? '#26304a' : dk ? '#3a2b32' : '#1a0f14' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: .1, bottom: .24 } },
      timeScale: { borderVisible: false, timeVisible: true, barSpacing: 11, minBarSpacing: 4, rightOffset: 4 },
      handleScale: { axisPressedMouseMove: { time: true, price: false } },
    })
    // One ink line over a pink wash, like the brand's glass.
    const ser = ch.addAreaSeries({ lineColor: INK, lineWidth: 2, topColor: dk ? 'rgba(247,141,177,.32)' : 'rgba(247,141,177,.42)', bottomColor: 'rgba(247,141,177,0)', crosshairMarkerRadius: 4.5, crosshairMarkerBorderColor: mn ? '#0c1120' : dk ? '#1c1217' : '#fff', crosshairMarkerBackgroundColor: INK, lineType: LineType.Simple, priceLineColor: '#f27aa3', priceLineStyle: LineStyle.Dotted, priceFormat: { type: 'custom', formatter: (n: number) => n.toFixed(dp), minMove: 1e-14 } })
    const vol = ch.addHistogramSeries({ priceScaleId: 'v', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    ch.priceScale('v').applyOptions({ scaleMargins: { top: .82, bottom: 0 } })
    const bars = new Map<number, Bar>()
    let hover = false
    ch.subscribeCrosshairMove(p => { const b = p.time != null ? bars.get(p.time as number) : undefined; hover = !!b; setLeg(b ?? last.current) })
    // Each trade moves the line the moment it lands, between full reloads.
    const onFresh = (e: Event) => {
      const d = (e as CustomEvent<Fresh>).detail; if (d.coin !== coin.address.toLowerCase() || !bars.size) return
      const k = coin.quote.usd, step = SECS[iv]
      for (const t of [...d.trades].sort((a, b) => a.t - b.t)) {
        const time = Math.floor(t.t / 1000 / step) * step, p = +t.price * k, v = (Number(t.quoteAmount) / 1e18) * k, lastT = last.current ? Math.max(...bars.keys()) : 0
        if (!p || time < lastT) continue
        const b = bars.get(time) ?? { o: last.current?.c ?? p, h: p, l: p, c: p, v: 0 }
        b.h = Math.max(b.h, p); b.l = Math.min(b.l, p); b.c = p; b.v += v; bars.set(time, b); last.current = b
        ser.update({ time: time as never, value: p }); vol.update({ time: time as never, value: b.v, color: b.c >= b.o ? UPV : DNV })
      }
      if (!hover) setLeg({ ...last.current! })
    }
    bus.addEventListener('fresh', onFresh)
    const load = async (fit: boolean) => {
      try {
        const c = await store.candles(coin.address, iv); if (!live) return; const k = coin.quote.usd
        const rows = c.map(x => ({ time: Math.floor(x.t / 1000), o: +x.open * k, h: +x.high * k, l: +x.low * k, c: +x.close * k, v: (Number((x as { volumeQuote?: string }).volumeQuote ?? 0) / 1e18) * k })) // volume comes in HYPE's smallest unit
        bars.clear(); for (const r of rows) bars.set(r.time, r)
        ser.setData(rows.map(r => ({ time: r.time as never, value: r.c })))
        vol.setData(rows.map(r => ({ time: r.time as never, value: r.v, color: r.c >= r.o ? UPV : DNV })))
        first.current = rows[0]?.c ?? null; last.current = rows.at(-1) ?? null; setLeg(l => l ?? last.current)
        setMsg(c.length ? '' : 'No trades in this range yet'); if (fit) ch.timeScale().scrollToRealTime()
      } catch { if (live) setMsg('The chart is not loading. Retrying.') }
    }
    void load(true); const t = setInterval(() => void load(false), iv === '1m' ? 30_000 : 60_000)
    return () => { live = false; clearInterval(t); bus.removeEventListener('fresh', onFresh); ch.remove() }
  }, [coin.address, iv, mode])
  return <div className="chart">
    <div className="chart-top">
      <div className="seg ivs" role="group" aria-label="Candle size">{IVS.map(x => <button key={x} aria-pressed={x === iv} onClick={() => setIv(x)}>{x}</button>)}</div>
      {leg && <p className="ohlc"><span>Price <b>{price(leg.c)}</b></span>{first.current ? <span>This view <b className={leg.c >= first.current ? 'upc' : 'down'}>{leg.c >= first.current ? '+' : ''}{(((leg.c - first.current) / first.current) * 100).toFixed(2)}%</b></span> : null}<span>High <b>{price(leg.h)}</b></span><span>Low <b>{price(leg.l)}</b></span>{leg.v > 0 && <span>Vol <b>{usd(leg.v)}</b></span>}</p>}
      <a className="credit" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Chart by TradingView</a>
    </div>
    <div className="plot-wrap"><Wordmark className="mark" aria-hidden="true" /><div className="plot" ref={box} /></div>{msg && <p className="note over">{msg}</p>}
  </div>
}

function Trade({ coin }: { coin: Coin }) {
  const s = useStore(), [buy, setBuy] = useState(true), [v, setV] = useState(''), [slip, setSlip] = useState(5), [out, setOut] = useState<bigint | null>(null), [qe, setQe] = useState(''), a = useAction()
  const hype = s.balance(HYPE), held = s.balance(coin.address), raw = toWei(v), wei = buy ? raw : raw > held ? held : raw
  useEffect(() => { setV(''); a.clear() }, [coin.address, buy])
  useEffect(() => { setOut(null); setQe(''); if (!wei || !s.chain) return; let live = true; const t = setTimeout(() => store.quote(coin.address, buy, wei).then(q => live && setOut(q)).catch(() => live && setQe('Montra could not price this trade')), 250); return () => { live = false; clearTimeout(t) } }, [v, buy, coin.address, s.info?.exposure])
  const fees = s.info ? (buy ? s.fee(wei) : 0n) + s.info.fees.trade : 0n
  const short_ = buy ? wei + (s.info?.fees.trade ?? 0n) > hype : wei > held || wei === 0n
  return <div className="trade card">
    <div className="seg big" role="group" aria-label="Side"><button aria-pressed={buy} onClick={() => setBuy(true)}>Buy</button><button aria-pressed={!buy} onClick={() => setBuy(false)}>Sell</button></div>
    <label className="field"><span>{buy ? 'You pay' : 'You sell'}</span><span className="in"><input inputMode="decimal" placeholder="0" value={v} onChange={e => setV(e.target.value)} /><b>{buy ? 'HYPE' : coin.symbol}</b></span></label>
    <div className="chips">{buy ? ['0.05', '0.1', '0.25', '0.5'].map(x => <button key={x} onClick={() => setV(x)}>{x}</button>) : [25, 50, 75, 100].map(p => <button key={p} disabled={!held} onClick={() => setV(formatEther((held * BigInt(p)) / 100n))}>{p}%</button>)}</div>
    <dl><div><dt>You get about</dt><dd className="money">{qe || (out == null ? (wei ? '…' : '0') : `${amt(out)} ${buy ? coin.symbol : 'HYPE'}`)}</dd></div><div><dt>{buy && (s.info?.feeBps ?? 0n) > 0n ? 'Fees, including network' : buy ? 'Network fee' : 'Network fee, already taken off'}</dt><dd>{num(Number(formatEther(fees)))} HYPE</dd></div>
      <div><dt>Slippage</dt><dd className="seg">{[2, 5, 15].map(x => <button key={x} aria-pressed={x === slip} onClick={() => setSlip(x)}>{x}%</button>)}</dd></div></dl>
    <button className="go" disabled={!!s.step || !wei || short_ || !out || s.info?.paused} onClick={() => a.go(() => store.trade(coin, buy, wei, slip), buy ? `Bought ${coin.symbol}. It is in your shielded balance.` : `Sold ${coin.symbol}. The HYPE is in your shielded balance.`)}>{s.step || (wei && short_ ? (buy ? 'Not enough HYPE' : `No ${coin.symbol} to sell`) : `${buy ? 'Buy' : 'Sell'} ${coin.symbol}`)}</button>
    {a.say}
  </div>
}

/** Your money in one place: what it's worth, what it's made of, what's on its way out. */
function Wallet({ go }: { go: (t: (typeof TABS)[number]) => void }) {
  const s = useStore(), k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0
  const rows = useMemo(() => { const m = new Map<string, bigint>(); for (const x of s.notes) { const t = x.token.toLowerCase(); if (t !== HYPE.toLowerCase()) m.set(t, (m.get(t) ?? 0n) + x.amount) } return [...m].map(([t, b]) => { const c = s.coins.find(c => same(c.address, t)); return { t, b, c, v: c ? Number(formatEther(b)) * c.priceUsd : 0 } }).filter(r => r.b > 0n).sort((a, b) => b.v - a.v) }, [s.notes, s.coins, s.v])
  const cash = s.balance(HYPE), cashUsd = Number(formatEther(cash)) * k, coinsUsd = rows.reduce((a, r) => a + r.v, 0), total = cashUsd + coinsUsd
  const moved = rows.reduce((a, r) => a + (r.c?.change24hPct != null ? r.v - r.v / (1 + r.c.change24hPct / 100) : 0), 0)
  const leaving = s.tickets.filter(t => t.state === 'waiting').reduce((a, t) => a + Number(t.size), 0)
  const split = total > 0 ? cashUsd / total : 1
  return <div className="card ink wallet">
    <div className="w-top"><small>Shielded balance</small>{k > 0 && <span className="w-k">HYPE {usd(k)}</span>}</div>
    <p className="w-total money">{k ? fiat(total) : `${amt(cash)} HYPE`}</p>
    <p className="w-sub"><span className="money">{amt(cash)} HYPE free to trade</span>{coinsUsd > 0 && moved !== 0 && <span className={moved > 0 ? 'up' : 'down'}>{moved > 0 ? '+' : '−'}{fiat(Math.abs(moved))} today</span>}</p>
    {rows.length > 0 && <><div className="w-split" aria-label={`${Math.round(split * 100)}% in HYPE`}><i style={{ width: `${split * 100}%` }} /><i style={{ width: `${(1 - split) * 100}%` }} /></div>
      <div className="w-legend"><span><i className="a" />HYPE {Math.round(split * 100)}%</span><span><i className="b" />Coins {Math.round((1 - split) * 100)}%</span></div>
      <ul className="w-coins">{rows.slice(0, 4).map(r => <li key={r.t}><button onClick={() => { if (r.c) { store.coin = r.c; store.bump() } }}>{r.c ? <Pic c={r.c} /> : <span className="pic">?</span>}<b>{r.c?.symbol ?? short(r.t)}</b><span className="money">{amt(r.b)}</span><em className="money">{usd(r.v)}</em></button></li>)}</ul></>}
    {leaving > 0 && <button className="w-ferry" onClick={() => go('Withdraw')}><span className="dot" />{num(leaving)} HYPE waiting for the next ferry</button>}
    <div className="two"><button onClick={() => go('Deposit')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg>Deposit</button><button onClick={() => go('Withdraw')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>Withdraw</button></div>
  </div>
}

function Holdings({ notes, title }: { notes?: typeof store.notes; title?: string }) {
  const s = useStore(), n = notes ?? s.notes
  const rows = useMemo(() => { const m = new Map<string, bigint>(); for (const x of n) m.set(x.token.toLowerCase(), (m.get(x.token.toLowerCase()) ?? 0n) + x.amount); return [...m].filter(([t]) => t !== HYPE.toLowerCase()) }, [n, s.v])
  return <div className="hold"><p className="bal"><small>{title ?? 'Shielded balance'}</small><b className="money">{amt(s.balance(HYPE, n))} <i>HYPE</i></b></p>
    {rows.length > 0 && <ul>{rows.map(([t, b]) => { const c = s.coins.find(c => same(c.address, t)); return <li key={t}><button className="row" onClick={() => { if (c) { store.coin = c; store.bump() } }}>{c ? <Pic c={c} /> : <span className="pic">?</span>}<span className="sym"><b>{c?.symbol ?? short(t)}</b><small className="money">{amt(b)}</small></span><span className="r"><b className="money">{c ? usd(Number(formatEther(b)) * c.priceUsd) : ''}</b></span></button></li> })}</ul>}</div>
}

const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d` }
const big = (w?: string) => (w ? Number(BigInt(w) / 10n ** 12n) / 1e6 : 0)
/** The technical column: market numbers, who holds it, and every trade as it lands. */
function Market({ coin }: { coin: Coin }) {
  const s = useStore(), [trades, setTrades] = useState<Trade[] | null>(null), [holders, setHolders] = useState<Holder[] | null>(null), seen = useRef(new Set<number>()), [, tick] = useState(0)
  useEffect(() => {
    let live = true; seen.current = new Set(); setTrades(null); setHolders(null)
    let known: Set<number> | null = null
    const t1 = () => document.hidden ? undefined : store.trades(coin.address).then(x => {
      if (!live) return; setTrades(x)
      const add = known ? x.filter(t => !known!.has(t.id)) : []; known = new Set(x.map(t => t.id))
      if (add.length) {
        bus.dispatchEvent(new CustomEvent<Fresh>('fresh', { detail: { coin: coin.address.toLowerCase(), trades: add } }))
        const top = add.reduce((a, b) => (b.t > a.t ? b : a)); coin.price = top.price; coin.priceUsd = +top.price * coin.quote.usd; store.bump()
      }
    }).catch(() => live && setTrades(t => t ?? []))
    const t2 = () => store.holders(coin.address).then(x => { if (live) setHolders(x) }).catch(() => live && setHolders(h => h ?? []))
    void t1(); void t2(); const a = setInterval(t1, 2000), b = setInterval(t2, 30000), c = setInterval(() => tick(x => x + 1), 1000)
    return () => { live = false; clearInterval(a); clearInterval(b); clearInterval(c) }
  }, [coin.address])
  const k = coin.quote.usd, supply = big(coin.supply), burned = big(coin.burned), stage = coin.graduation, top = (holders ?? []).reduce((a, h) => a + h.pct, 0)
  const buys = (trades ?? []).filter(t => t.isBuy).length, flow = trades?.length ? buys / trades.length : .5, vault = s.vaultAddrs
  const fresh = (id: number) => { const n = !seen.current.has(id); seen.current.add(id); return n }
  return <section className="market" aria-label="Market">
    <div className="blk"><h4>Market</h4><dl className="kv">
      <div><dt>Market cap</dt><dd>{usd(coin.marketCapUsd)}</dd></div><div><dt>Volume 24h</dt><dd>{usd(coin.volume24hUsd)}</dd></div>
      <div><dt>Volume 1h</dt><dd>{coin.volume1hUsd != null ? usd(coin.volume1hUsd) : '…'}</dd></div><div><dt>Traders 1h</dt><dd>{coin.traders1h ?? '…'}</dd></div>
      <div><dt>Holders</dt><dd>{coin.holders.toLocaleString()}</dd></div><div><dt>Swaps</dt><dd>{coin.swaps != null ? num(coin.swaps) : '…'}</dd></div>
      <div><dt>Supply</dt><dd>{supply ? num(supply - burned) : '…'}</dd></div><div><dt>Burned</dt><dd>{supply ? `${((burned / supply) * 100).toFixed(1)}%` : '…'}</dd></div>
      <div><dt>Age</dt><dd>{coin.launchedAt ? ago(coin.launchedAt) : '…'}</dd></div><div><dt>Contract</dt><dd><Copy text={coin.address}>{short(coin.address)}</Copy></dd></div>
    </dl>
    {stage && <div className="stage-bar"><p><span>{stage.stage === 'graduated' ? 'Graduated' : 'Bonding curve'}</span><b>{(stage.progressBps / 100).toFixed(0)}%</b></p><i><em style={{ width: `${stage.progressBps / 100}%` }} /></i></div>}</div>
    <div className="blk"><h4>Order flow<small>last {trades?.length ?? 0} trades</small></h4><div className="flow"><i style={{ width: `${flow * 100}%` }} /></div><p className="flow-l"><span>{buys} buys</span><span>{(trades?.length ?? 0) - buys} sells</span></p></div>
    <div className="blk"><h4>Top holders<small>{holders?.length ? `top ${holders.length} own ${top.toFixed(1)}%` : ''}</small></h4>
      {holders?.length ? <><div className="hbar">{holders.map(h => <i key={h.address} style={{ flexGrow: h.pct }} title={`${h.pct.toFixed(2)}%`} />)}<b style={{ flexGrow: Math.max(0, 100 - top) }} /></div>
        <ul className="hl">{holders.slice(0, 5).map((h, i) => <li key={h.address}><span>{i + 1}</span><code>{short(h.address)}</code>{h.isCreator && <em>dev</em>}<b>{h.pct.toFixed(2)}%</b></li>)}</ul></> : <p className="empty">{holders ? 'No holder data.' : 'Loading'}</p>}</div>
    <div className="blk tape"><h4>Trades<small><i className="dot" />live</small></h4>
      {trades?.length ? <ul>{trades.slice(0, 24).map(t => { const ours = vault.includes(t.sender.toLowerCase()); return <li key={t.id} className={fresh(t.id) && seen.current.size > trades.length ? 'new' : ''}>
        <span className={t.isBuy ? 'buy' : 'sell'}>{t.isBuy ? 'Buy' : 'Sell'}</span><b>{usd(big(t.quoteAmount) * k)}</b><code>{ours ? <em>Sorien</em> : short(t.sender)}</code><time>{ago(t.t)}</time></li> })}</ul> : <p className="empty">{trades ? 'No trades yet.' : 'Loading'}</p>}</div>
  </section>
}

function Vault() {
  const s = useStore(), [, tick] = useState(0); useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  if (!s.info) return null
  const fill = s.info.cap ? Number((s.info.exposure * 10000n) / s.info.cap) / 100 : 0, left = Math.max(0, s.info.nextFerry - Date.now())
  return <div className="card vault"><h4>The vault<small>shared by everyone</small></h4>
    <div className="meter"><i style={{ width: `${Math.min(100, fill)}%` }} /></div>
    <dl className="kv"><div><dt>Inside</dt><dd>{amt(s.info.exposure)} HYPE</dd></div><div><dt>Limit</dt><dd>{amt(s.info.cap)} HYPE</dd></div><div><dt>Next ferry</dt><dd>{Math.floor(left / 60000)}:{String(Math.floor(left / 1000) % 60).padStart(2, '0')}</dd></div>{s.info.feeBps > 0n && <div><dt>Fee</dt><dd>{Number(s.info.feeBps) / 100}%</dd></div>}</dl></div>
}

function Positions({ go }: { go: (t: (typeof TABS)[number]) => void }) {
  const s = useStore(), [tabv, setTab] = useState<'pos' | 'act'>('pos')
  const rows = useMemo(() => { const m = new Map<string, bigint>(); for (const x of s.notes) m.set(x.token.toLowerCase(), (m.get(x.token.toLowerCase()) ?? 0n) + x.amount); return [...m].filter(([t]) => t !== HYPE.toLowerCase()) }, [s.notes, s.v])
  const acts = [...s.tickets.map(x => ({ at: 0, text: `${x.size} HYPE to ${short(x.to)}`, tag: x.state === 'waiting' ? 'On the ferry' : 'Withdrawn' })), ...s.log.slice(0, 12).map(l => ({ at: l.at, text: l.text, tag: new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))]
  return <div className="positions">
    <div className="tabs" role="tablist"><button role="tab" aria-selected={tabv === 'pos'} onClick={() => setTab('pos')}>Positions{rows.length ? <i>{rows.length}</i> : null}</button><button role="tab" aria-selected={tabv === 'act'} onClick={() => setTab('act')}>Activity{acts.length ? <i>{acts.length}</i> : null}</button><span className="only">Only you can see this</span></div>
    {tabv === 'pos' ? rows.length ? <table><thead><tr><th>Coin</th><th>Amount</th><th>Value</th><th>24h</th><th /></tr></thead><tbody>{rows.map(([t, b]) => { const c = s.coins.find(c => same(c.address, t)); return <tr key={t}>
        <td><span className="who">{c ? <Pic c={c} /> : <span className="pic">?</span>}<b>{c?.symbol ?? short(t)}</b></span></td><td className="money">{amt(b)}</td><td className="money">{c ? usd(Number(formatEther(b)) * c.priceUsd) : '…'}</td><td>{c && <Chg v={c.change24hPct} />}</td>
        <td><button className="mini" onClick={() => { if (c) { store.coin = c; store.bump(); go('Trade') } }}>Trade</button></td></tr> })}</tbody></table>
      : <p className="empty">{s.seed ? 'No coins yet. What you buy shows up here, and only here.' : 'Sign in to see your positions.'}</p>
      : acts.length ? <ul className="acts">{acts.map((x, k) => <li key={k}><span>{x.text}</span><small>{x.tag}</small></li>)}</ul> : <p className="empty">Nothing yet. Trades, withdrawals and agent moves show up here.</p>}
  </div>
}

function FerryLine() {
  const s = useStore(), [, tick] = useState(0); useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  if (!s.info) return null
  const min = Number(s.info.minRiders), [size, on] = Object.entries(s.info.waiting).sort((a, b) => b[1] - a[1])[0] ?? ['0', 0]
  const left = Math.max(0, s.info.nextFerry - Date.now()), mm = Math.floor(left / 60000), ss = Math.floor(left / 1000) % 60
  return <div className="ferryline"><span className="seats" aria-hidden="true">{Array.from({ length: Math.max(min, on) }, (_, i) => <i key={i} className={i < on ? 'in' : ''} />)}</span>
    <p><b>{on >= min ? `Leaves in ${mm}:${String(ss).padStart(2, '0')}` : on ? `${min - on} more needed` : 'Nobody on board yet'}</b><small>{on ? `${on} on board, ${formatEther(BigInt(size))} HYPE each` : `It leaves once ${min} people of the same size are on board`}</small></p></div>
}

function Deposit() {
  const s = useStore(), [size, setSize] = useState('0.5'), [box, setBox] = useState<Awaited<ReturnType<typeof store.box>> | null>(null), [tx, setTx] = useState(''), [back, setBack] = useState(''), [seen, setSeen] = useState(false), a = useAction()
  useEffect(() => { if (!seen || !s.synced) return; let live = true; const f = () => store.box().then(b => live && setBox(b)).catch(() => {}); void f(); const t = setInterval(f, 4000); return () => { live = false; clearInterval(t) } }, [seen, s.synced, s.boxIndex])
  if (!seen) return <div className="stack"><h2>Read this before you deposit</h2><p>Sorien is new and nobody outside has checked the code. We also wrote our own proof system, using only hashes, so it doesn't depend on the curve the Ethereum Foundation warned about in December 2026.</p><p>If we made a mistake in it, someone could empty the vault, and nobody could pay you back. That is why the vault is limited to {s.info ? formatEther(s.info.cap) : 25} HYPE in total. Only put in what you can lose.</p><button className="go" onClick={() => setSeen(true)}>I understand, continue</button></div>
  const w = toWei(size), fee = s.info?.fees.enter ?? 0n, pad = fee + fee / 4n, need = w + pad, room = s.info ? s.info.cap - s.info.exposure : 0n
  return <div className="stack"><h2>Deposit</h2><p>Pick a size. Everyone uses the same ones, so yours looks like the rest.</p>
    <div className="seg big" role="group" aria-label="Size">{SIZES.map(x => <button key={x} aria-pressed={x === size} onClick={() => setSize(x)}>{x} HYPE</button>)}</div>
    {room < w ? <p className="note bad">The vault has no room for this size right now. It opens up as people withdraw.</p> : !box ? <p className="note">Making your address</p> : <>
      <p>Send <b>{Number(formatEther(need)).toFixed(6)} HYPE</b> on Elysium to this address. The small extra covers gas.</p>
      <p className="addr">{box.address}</p><Copy text={box.address}>Copy address</Copy>
      <p className="note">This address is used once, for this deposit. People can see which wallet paid it, so don't send from a wallet you want kept apart.</p>
      {box.balance >= w + fee ? <><p className="good note">{amt(box.balance)} HYPE arrived.</p><label className="field"><span>Transaction hash, if asked for it</span><span className="in"><input value={tx} onChange={e => setTx(e.target.value.trim())} placeholder="0x…" /></span></label><button className="go" disabled={!!s.step} onClick={() => a.go(() => store.enter(box.i, w, tx || undefined), 'It is in your shielded balance.')}>{s.step || `Bring ${size} HYPE in`}</button></> : <p className="note">Waiting for your HYPE. This updates by itself.</p>}
      {a.say}
      {box.balance > 0n && <details><summary>Take it back instead</summary><label className="field"><span>Send it to</span><span className="in"><input value={back} onChange={e => setBack(e.target.value.trim())} placeholder="0x…" /></span></label><button disabled={!!s.step || !isAddress(back)} onClick={() => a.go(() => store.refund(box.i, back as Hex), 'Sent back.')}>Take back {amt(box.balance)} HYPE</button></details>}</>}
  </div>
}

function Withdraw() {
  const s = useStore(), [size, setSize] = useState('0.5'), [to, setTo] = useState(''), [ferry, setFerry] = useState(true), a = useAction()
  const all = !ferry && size === 'All', rest = s.balance(HYPE) - (s.info?.fees.trade ?? 0n), w = all ? (rest > 0n ? rest : 0n) : toWei(size), ok = isAddress(to), t = trace({ ferry, size: w, to, reused: s.tickets.some(x => same(x.to, to || '0x')) }), fee = ferry ? s.info?.fees.ride ?? 0n : s.info?.fees.trade ?? 0n
  return <div className="stack"><h2>Withdraw</h2>
    <div className="seg big" role="group" aria-label="Size">{[...SIZES, ...(ferry ? [] : ['All'])].map(x => <button key={x} aria-pressed={x === size} onClick={() => setSize(x)}>{x === 'All' ? x : `${x} HYPE`}</button>)}</div>
    <label className="field"><span>To a wallet</span><span className="in"><input value={to} onChange={e => setTo(e.target.value.trim())} placeholder="0x… a new one is best" /></span></label>
    <div className="seg big" role="group" aria-label="How"><button aria-pressed={ferry} onClick={() => { setFerry(true); if (size === 'All') setSize('0.5') }}>Take the ferry</button><button aria-pressed={!ferry} onClick={() => setFerry(false)}>Leave now</button></div>
    {ferry && <FerryLine />}<div className={`trace t${t.bad}`}><b>{t.level}</b><ul>{t.why.map(x => <li key={x.text} className={x.bad ? 'bad' : ''}>{x.text}</li>)}</ul></div>
    {s.info?.flowRoom != null && !ferry && w > s.info.flowRoom && <p className="note">Up to {amt(s.info.flowRoom)} HYPE can leave the vault right now. It refills over the hour. This limit is what stops anyone draining the vault in one go if something is ever wrong.</p>}
    <button className="go" disabled={!!s.step || !ok || w === 0n || w + fee > s.balance(HYPE) || (!ferry && s.info?.flowRoom != null && w > s.info.flowRoom)} onClick={() => a.go(() => all ? store.withdrawAll(to as Hex) : store.withdraw(w, to as Hex, ferry), ferry ? 'You are on board. It leaves with the next full ferry.' : 'Sent.')}>{s.step || (w === 0n || w + fee > s.balance(HYPE) ? 'Not enough HYPE' : all ? `Withdraw about ${amt(w)} HYPE now` : ferry ? `Board with ${size} HYPE` : `Withdraw ${size} HYPE now`)}</button>{a.say}
    {s.tickets.length > 0 && <ul className="tickets">{s.tickets.map(x => <li key={x.id}><span>{x.size} HYPE to {short(x.to)}</span><b>{x.state === 'waiting' ? 'On board' : 'Left'}</b></li>)}</ul>}
  </div>
}

function Agent() {
  const s = useStore(), a = useAction(), [m, setM] = useState('0.2'), w = toWei(m), r = s.rules, coin = s.coin
  const [f, setF] = useState({ dip: '15', spend: '0.05', times: '3', profit: '2', stop: '40' })
  const n = (k: keyof typeof f) => Number(f[k]), set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const valid = n('dip') > 0 && n('dip') < 95 && toWei(f.spend) >= 10n ** 16n && n('times') >= 1 && n('profit') > 1 && n('stop') > 0 && n('stop') < 100
  const start = async () => { if (!coin) return; const ref = await store.price(coin.address); store.setRules({ coin: coin.address, symbol: coin.symbol, dip: n('dip'), spend: f.spend, times: Math.floor(n('times')), profit: n('profit'), stop: n('stop'), ref, bought: 0, entries: [], on: true } as Rules) }
  return <div className="stack"><h2>Agent</h2><p>Your agent trades from its own pocket. It can buy and sell, but the vault won't let it withdraw or send.</p>
    <Holdings notes={s.pocket} title="in the pocket" />
    <label className="field"><span>Move HYPE</span><span className="in"><input inputMode="decimal" value={m} onChange={e => setM(e.target.value)} /><b>HYPE</b></span></label>
    <div className="two"><button disabled={!!s.step || !w} onClick={() => a.go(() => store.move(true, w), 'Moved into the pocket.')}>Into the pocket</button><button disabled={!!s.step || !w} onClick={() => a.go(() => store.move(false, w), 'Back in your balance.')}>Back to me</button></div>
    {r ? <div className="rules"><p><b>{r.on ? 'Watching' : 'Stopped on'} {r.symbol}.</b> Buys {r.spend} HYPE on each {r.dip}% dip, up to {r.times} times ({r.bought} so far). Sells at {r.profit}x, or if it falls {r.stop}%.</p><div className="two"><button onClick={() => store.setRules({ ...r, on: !r.on })}>{r.on ? 'Stop' : 'Start again'}</button><button onClick={() => store.setRules(null)}>Change the plan</button></div></div>
      : coin && <form onSubmit={e => { e.preventDefault(); void a.go(start, 'Your agent is watching.') }}><p className="plan">Watch <b>{coin.symbol}</b>. When it dips <input aria-label="Dip percent" inputMode="decimal" value={f.dip} onChange={set('dip')} />%, buy <input aria-label="HYPE per buy" inputMode="decimal" value={f.spend} onChange={set('spend')} /> HYPE, up to <input aria-label="Number of buys" inputMode="numeric" value={f.times} onChange={set('times')} /> times. Sell at <input aria-label="Profit multiple" inputMode="decimal" value={f.profit} onChange={set('profit')} />x, or if it falls <input aria-label="Stop percent" inputMode="decimal" value={f.stop} onChange={set('stop')} />%.</p><button className="go" disabled={!valid || !s.chain}>Start the agent</button></form>}
    <p className="note">It runs while this tab is open. It can still lose the pocket on bad trades.</p>{a.say}
    {s.log.length > 0 && <ul className="tickets">{s.log.slice(0, 8).map(l => <li key={l.at}><span>{l.text}</span><time>{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></li>)}</ul>}
  </div>
}

function Account() {
  const s = useStore(), [to, setTo] = useState(''), [v, setV] = useState('0.1'), [sure, setSure] = useState(false), a = useAction()
  return <div className="stack"><h2>Account</h2>
    <div className="key card ink"><span className="glyph" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="8" cy="12" r="4" /><path d="M12 12h9M18 12v3M21 12v2" /></svg></span><div><b>Your passkey is your account</b><p>It lives in your password manager and syncs to your devices. There's no email and no seed phrase. If you delete the passkey, the balance can't be recovered.</p></div></div>
    <h3>Send privately</h3><p className="note">Neither of you, nor the amount, shows on chain.</p>
    <label className="field"><span>Their Sorien address</span><span className="in"><input value={to} onChange={e => setTo(e.target.value)} placeholder="sorien2…" /></span></label>
    <label className="field"><span>Amount</span><span className="in"><input inputMode="decimal" value={v} onChange={e => setV(e.target.value)} /><b>HYPE</b></span></label>
    <button className="go" disabled={!!s.step || !toWei(v) || !to} onClick={() => a.go(() => store.sendTo(to, toWei(v)), 'Sent.')}>{s.step || 'Send'}</button>{a.say}
    <Copy text={s.sorienAddress}>Copy my Sorien address</Copy>
    <h3>This device</h3>
    <div className="two"><button onClick={() => store.lock()}>Lock now</button>{sure ? <button className="danger" onClick={() => store.forget()}>Yes, forget it here</button> : <button onClick={() => setSure(true)}>Forget this device</button>}</div>
    <p className="note">Locking closes the account in this tab. Forgetting also clears what this browser remembers. Neither deletes your passkey or your balance.</p>
  </div>
}

function Start() {
  const s = useStore(), [err, setErr] = useState(''), [busy, setBusy] = useState(''), back = s.hasPasskey
  const run = (kind: 'new' | 'in') => { setErr(''); setBusy(kind); (kind === 'new' ? store.createPasskey() : store.signIn()).then(() => tab('Trade')).catch(e => setErr((e as Error).message)).finally(() => setBusy('')) }
  return <div className="stack start">
    <span className="faceid" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M6 16V10a4 4 0 0 1 4-4h6M32 6h6a4 4 0 0 1 4 4v6M42 32v6a4 4 0 0 1-4 4h-6M16 42h-6a4 4 0 0 1-4-4v-6" /><path d="M17 19v3M31 19v3M24 19v8h-2M18 32c3.5 3 8.5 3 12 0" /></svg></span>
    <h2>{back ? 'Welcome back.' : 'Your account is a passkey.'}</h2>
    <p>{back ? 'Open your account with Face ID, your fingerprint or your device code.' : "No email, no seed phrase, no wallet to connect. Face ID or your fingerprint opens it, and your password manager keeps it on all your devices."}</p>
    {!passkeysWork() && <p className="note bad">This browser has no passkeys. Try an up-to-date Safari, Chrome or Edge.</p>}
    {back ? <><button className="go" disabled={!!busy} onClick={() => run('in')}>{busy === 'in' ? 'Waiting for your passkey' : 'Sign in with passkey'}</button><button className="quiet" disabled={!!busy} onClick={() => run('new')}>Make a new account instead</button></>
      : <><button className="go" disabled={!!busy || !s.chain} onClick={() => run('new')}>{busy === 'new' ? 'Waiting for your passkey' : 'Create with passkey'}</button><button className="quiet" disabled={!!busy} onClick={() => run('in')}>I already have one</button></>}
    {err && <p className="note bad" role="alert">{err}</p>}
    {!s.chain && <p className="note">Private trading isn't open yet. You can look around the coins.</p>}
  </div>
}

const TABS = ['Trade', 'Deposit', 'Withdraw', 'Agent', 'Account'] as const
let tab: (t: (typeof TABS)[number]) => void = () => {}
// Loaded only when someone opens the app, so the landing page stays light.
void store.start()
export default Terminal
function Terminal() {
  const s = useStore(), [t, setT] = useState<(typeof TABS)[number]>('Trade'), [list, setList] = useState(false); tab = setT
  const c = s.coin, mode = useMode()
  useEffect(() => { theme.apply(mode); return () => theme.apply('light') }, [mode])
  return <div className="app">
    <header><a className="brand" href="#home" aria-label="Sorien home"><Seal s={32} /><Wordmark h={17} /></a>
      <nav aria-label="Sections">{s.seed && TABS.map(x => <button key={x} aria-current={x === t ? 'page' : undefined} onClick={() => setT(x)}>{x}</button>)}</nav>
      <div className="modes" role="group" aria-label="Appearance">{MODES.map(m => <button key={m} aria-pressed={mode === m} aria-label={`${m[0].toUpperCase()}${m.slice(1)} mode`} title={`${m[0].toUpperCase()}${m.slice(1)}`} onClick={() => theme.set(m)}><svg viewBox="0 0 24 24" aria-hidden="true">{ICON[m]}</svg></button>)}</div>
    </header>
    {s.syncError && <p className="note bad banner">{s.syncError}</p>}
    <main className={list ? 'listing' : ''}>
      <Coins pick={() => { setList(false); setT('Trade') }} />
      <section className="mid">{c ? <>
        <div className="head"><button className="coin" onClick={() => setList(!list)}><Pic c={c} /><span><b>{c.symbol}</b><small>{c.name}</small></span><em>Change</em></button>
          <p className="px"><b key={c.priceUsd} className="tick">{price(c.priceUsd)}</b><Chg v={c.change24hPct} /></p>
</div>
        <Chart coin={c} /><Positions go={setT} /></> : <p className="note">{s.coinsError || 'Loading coins'}</p>}</section>
      {c && <Market coin={c} />}
      <section className="side">{!s.seed ? <Start /> : t === 'Trade' ? <>{c && <Trade coin={c} />}<Wallet go={setT} /><Vault /></> : t === 'Deposit' ? <Deposit /> : t === 'Withdraw' ? <Withdraw /> : t === 'Agent' ? <Agent /> : <Account />}</section>
    </main></div>
}
