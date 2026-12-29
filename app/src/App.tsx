import { HOME_URL } from './site'
import { Board, left, useNow } from './Board'
import { Seal, Wordmark } from './brand'
import { Door } from './Door'
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import { createChart, ColorType, CrosshairMode, LineStyle, LineType, type ISeriesApi } from 'lightweight-charts'
import { formatEther, isAddress, parseEther, type Hex } from 'viem'
import { ETH } from './zk/core'
import { FlexCard, type Flex } from './flex'
import { FAKE, isFake, isOurs, worse } from './guard'
import { APP_URL } from './site'
import type { Quiet } from './quiet'
import { nextLeg, stopAt, type Exit } from './exits'
import hat from './art/hat.webp'
import coinPic from './art/gift-coin.webp'
import { type Gift, type Moved, SIZES, passkeysWork, same, store, trace, useStore, type Coin, type Holder, type Rules, type Sort, type Trade } from './store'

const usd = (n: number) => (n === 0 ? '$0' : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(n < 1 ? 4 : 2)}`)
const num = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3))))
const fiat = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const amt = (b: bigint) => num(Number(formatEther(b)))
const SUB = '₀₁₂₃₄₅₆₇₈₉'
/** Small prices the way traders read them: in $0.0₃306 the small number is how many zeros follow the point, so that is 0.000306. */
const price = (n: number) => { if (!(n > 0)) return '$0'; if (n >= 1) return `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`; if (n >= .01) return `$${n.toFixed(4)}`; const [m, e] = n.toExponential(2).split('e'), z = -Number(e) - 1; return z < 3 ? `$${n.toFixed(z + 3)}` : `$0.0${String(z).split('').map(x => SUB[+x]).join('')}${m.replace('.', '')}` }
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
/** The full-size picture behind a small one, for the few the resizing service cannot read. */
const fullPic = (u: string) => u.startsWith('https://wsrv.nl/') ? new URL(u).searchParams.get('url') ?? u : u.startsWith('/api/') ? `${u}${u.includes('?') ? '&' : '?'}full=1` : u
const Pic = ({ c }: { c: Coin }) => { const [f, setF] = useState({ u: '', n: 0 }), u = c.imageUrl, n = f.u === u ? f.n : 0; /* tries the small picture, then the full one, then a letter. Tracked per picture, so the next coin still gets its own. */ return u && n < 2 ? <img className="pic" src={n ? fullPic(u) : u} alt="" loading="lazy" decoding="async" onError={() => setF({ u, n: n + 1 })} /> : <span className="pic">{c.symbol.slice(0, 1)}</span> }
const Chg = ({ v }: { v: number | null }) => (v == null ? <span className="chg">new</span> : <span className={`chg ${v >= 0 ? 'up' : 'down'}`}>{v >= 0 ? '+' : ''}{v.toFixed(1)}%</span>)

const SORTS: [Sort, string][] = [['trending', 'Hot'], ['volume', 'Vol'], ['new', 'New'], ['gainers', 'Gainers'], ['losers', 'Losers'], ['mcap', 'Cap']]
/** Marks the one real $SORI, and anything pretending to be it. */
const Badge = ({ c }: { c: Coin }) => isFake(c) ? <mark className="tagged fake" title={FAKE}>Not us</mark> : store.closed(c) ? <mark className="tagged view" title="You can watch this coin here, but not trade it yet">{c.pair && c.pair !== 'ETH' ? `${c.pair} pair` : 'Older pool'}</mark> : null
type RowProps = { by: Sort; c: Coin; on: boolean; wide: boolean; share: number; quick: string; off: boolean; busy: boolean; open: () => void; buy: () => void }
/** One coin in the list. It is drawn again only when something it shows has changed, which most updates do not do. */
const vol = (n: number) => (n >= 1 && n < 1000 ? `$${Math.round(n)}` : n > 0 && n < 1 ? '<$1' : usd(n))
const Row = memo(function Row({ c, on, wide, by, share, quick, off, busy, open, buy }: RowProps) {
  return <li><button className={on ? 'row on' : 'row'} onClick={open}>
    <Pic c={c} /><span className="sym"><b>{c.symbol}<Badge c={c} /></b><small>{c.name}{wide && c.launchedAt ? ` · ${age(c.launchedAt)}` : ''}</small></span>{wide ? <><span className="wc">{price(c.priceUsd)}</span><span className="wc"><b>{usd(c.marketCapUsd)}</b></span><span className="wc wv">{usd(c.volume24hUsd)}<i><i style={{ width: `${Math.max(3, Math.min(100, share * 100))}%` }} /></i></span><span className="wc dim">{c.volume6hUsd != null ? vol(c.volume6hUsd) : ''}</span><span className="wc dim">{c.liquidityUsd ? usd(c.liquidityUsd) : ''}</span><span className="wc"><Chg v={c.change24hPct} /></span></> : <span className="r"><b>{by === 'trending' ? <>{vol(c.volume6hUsd ?? 0)}<i>6h</i></> : by === 'volume' ? <>{vol(c.volume24hUsd)}<i>24h</i></> : by === 'new' ? age(c.launchedAt) : usd(c.marketCapUsd)}</b><Chg v={c.change24hPct} /></span>}</button>
    {quick !== '' && !isFake(c) && !store.closed(c) && <button className="qb" disabled={off} aria-label={`Quick buy ${c.symbol} with ${quick} ETH`} onClick={buy}>{busy ? '…' : <><Bolt />{wide ? `Buy ${quick}` : quick}</>}</button>}</li>
}, (a, b) => a.c === b.c && a.on === b.on && a.wide === b.wide && a.by === b.by && a.quick === b.quick && a.off === b.off && a.busy === b.busy && Math.abs(a.share - b.share) < .005)

function Coins({ pick, wide, widen }: { pick: () => void; wide: boolean; widen: (w: boolean) => void }) {
  const s = useStore(), [q, setQ] = useShared('q', () => ''), [found, setFound] = useState<Coin[] | null>(null)
  useEffect(() => { if (q.trim().length < 2) { setFound(null); return } let live = true; const t = setTimeout(async () => { const r = await store.loadCoins(q.trim()); if (live) setFound(r) }, 250); return () => { live = false; clearTimeout(t) } }, [q])
  const watch = useWatch(), [starred, setStarred] = useState(false), [wl, setWl] = useState<Coin[]>([])
  useEffect(() => { if (!starred) return; let live = true; const f = () => store.byAddress(watch).then(x => live && setWl(watch.map(a => x.find(c => same(c.address, a))).filter(Boolean) as Coin[])); void f(); const t = setInterval(f, 15_000); return () => { live = false; clearInterval(t) } }, [starred, watch.join()])
  const list = found ? [...found].sort((a, b) => +isOurs(b) - +isOurs(a)) : starred ? wl : s.ours ? [s.ours, ...s.coins.filter(c => !isOurs(c))] : s.coins, [quick, setQuick] = useShared('quick', quickPref.get), qa = useAction(), [busy, setBusy] = useState('')
  const quickBuy = (c: Coin) => { const w = toWei(quick); if (!w || !s.seed || s.step) return; setBusy(c.address); void qa.go(() => store.quick(c, w).then(m => { bus.dispatchEvent(new CustomEvent<Win>('win', { detail: { buy: true, coin: c, ...m, pct: null } })) }), `Bought ${c.symbol} with ${quick} ETH.`).finally(() => setBusy('')) }
  // Three cards above the full list: ours, pinned, then the hottest coin and the biggest gainer.
  const [spots, setSpots] = useState<[string, Coin, string][]>([])
  useEffect(() => { if (!wide) return; let live = true
    const f = async () => { try { const hot = (await store.list('trending', 60)).filter(c => !isOurs(c) && !isFake(c) && !store.closed(c)); if (!live || !hot.length) return
      const a = hot[0], b = hot.filter(c => c !== a && c.change24hPct != null).sort((x, y) => (y.change24hPct ?? 0) - (x.change24hPct ?? 0))[0], traded = (c: Coin) => c.volume6hUsd ? `${vol(c.volume6hUsd)} in 6 hours` : `${vol(c.volume24hUsd)} traded today`
      setSpots([['Hottest right now', a, traded(a)], ...(b ? [['Biggest gainer', b, traded(b)] as [string, Coin, string]] : [])]) } catch { /* the list below still works */ } }
    void f(); const t = setInterval(() => { if (!document.hidden) void f() }, 60_000); return () => { live = false; clearInterval(t) } }, [wide])
  // Rows stay where they are while the cursor is on them, so a refresh can't slide another coin under a click. Figures keep updating.
  const held = useRef<string[]>([]), heldFor = `${s.sort}|${q}|${starred}`, heldAt = useRef(heldFor), [over, hold] = useState(false)
  if (heldAt.current !== heldFor || (over && !held.current.length)) { heldAt.current = heldFor; held.current = [] }
  const shown = over && held.current.length ? (() => { const m = new Map(list.map(c => [c.address, c])), kept = held.current.map(a => m.get(a as typeof list[number]['address'])).filter(Boolean) as Coin[], had = new Set(held.current); return [...kept, ...list.filter(c => !had.has(c.address))] })() : list
  const cards: [string, Coin, string][] = [...(s.ours ? [['Pinned', s.ours, `${vol(s.ours.volume24hUsd)} traded today`] as [string, Coin, string]] : []), ...spots]
  const top = Math.max(1, ...list.map(c => c.volume24hUsd || 0))
  const th = (label: string, k?: Sort, k2?: Sort) => k ? <button className={s.sort === k || s.sort === k2 ? 'on' : ''} onClick={() => { setQ(''); setStarred(false); void store.sortBy(k2 && s.sort === k ? k2 : k) }}>{label}{s.sort === k ? ' ↓' : k2 && s.sort === k2 ? ' ↑' : ''}</button> : <span>{label}</span>
  return <section className={wide ? 'coins widelist' : 'coins'} aria-label="Coins">
    <div className="lh"><h2>{found ? 'Results' : starred ? 'Watchlist' : 'Coins'}</h2>
      <label className="dd"><select aria-label="Sort coins" value={s.sort} onChange={e => { setQ(''); setStarred(false); void store.sortBy(e.target.value as Sort) }}>{SORTS.map(([k]) => <option key={k} value={k}>{SORT_NAMES[k]}</option>)}</select></label>
      <button className="st grow" aria-pressed={wide} aria-label={wide ? 'Back to the chart' : 'Open the full coin list'} title={wide ? 'Back to the chart' : 'Full list (Esc)'} onClick={() => widen(!wide)}><svg viewBox="0 0 24 24" aria-hidden="true">{wide ? <path d="M14 5v5h5M10 19v-5H5M14 10l6-6M10 14l-6 6" /> : <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />}</svg></button>
      <button className="st" aria-pressed={starred && !found} aria-label="Watchlist" title="Watchlist" onClick={() => { setQ(''); setStarred(!starred) }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg></button></div>
    <span className="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg><input type="search" placeholder="Search coins or paste an address" value={q} onChange={e => setQ(e.target.value)} aria-label="Search coins" /></span><div className="sorts" role="tablist" aria-label="Sort coins"><button role="tab" className="star" aria-selected={starred && !found} aria-label="Watchlist" title="Watchlist" onClick={() => { setQ(''); setStarred(true) }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg></button>{SORTS.map(([k, l]) => <button key={k} role="tab" aria-selected={!found && !starred && s.sort === k} onClick={() => { setQ(''); setStarred(false); void store.sortBy(k) }}>{l}</button>)}</div>
    {s.seed && <label className="quick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z" /></svg><span>Quick buy</span><input inputMode="decimal" value={quick} aria-label="Quick buy amount in ETH" onChange={e => { setQuick(e.target.value); if (toWei(e.target.value)) quickPref.set(e.target.value) }} /><b>ETH</b></label>}
    {qa.say}{s.coinsError && <p className="note bad">{s.coinsError}</p>}
    {wide && !found && !starred && cards.length > 0 && <div className="spots">{cards.map(([tag, c, foot]) => <button key={tag} className={isOurs(c) ? 'spot us' : 'spot'} onClick={() => { store.coin = c; store.bump(); pick() }}>
      <small>{isOurs(c) && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 4 4v2H6v-2l4-4-1-6ZM12 15v6" /></svg>}{tag}</small><span className="spot-b"><Pic c={c} /><span className="sym"><b>{c.symbol}</b><small>{c.name}</small></span><Chg v={c.change24hPct} /></span><span className="spot-f"><b>{price(c.priceUsd)}</b><span>{foot}</span></span></button>)}</div>}
    {wide && <div className="wth"><span>Coin</span>{th('Price')}{th('Market cap', 'mcap')}{th('Volume 24h', 'volume')}{th('Volume 6h', 'trending')}{th('Liquidity')}{th('24h', 'gainers', 'losers')}<span /></div>}
    {!wide && !found && !starred && ORDER_NOTE[s.sort] && <p className="order">{ORDER_NOTE[s.sort]}</p>}
    <ul onPointerEnter={e => { if (e.pointerType === 'mouse') { held.current = list.map(c => c.address); hold(true) } }} onPointerLeave={() => hold(false)} onScroll={e => { const u = e.currentTarget; if (!found && !starred && u.scrollTop + u.clientHeight > u.scrollHeight - 400) void store.loadMore() }}>{shown.map(c => <Row key={c.address} by={found || starred ? 'mcap' : s.sort} c={c} on={!!s.coin && same(c.address, s.coin.address)} wide={wide} share={c.volume24hUsd / top} quick={s.seed ? quick : ''} off={!!s.step || !toWei(quick)} busy={busy === c.address} open={() => { store.coin = c; store.bump(); pick() }} buy={() => quickBuy(c)} />)}
      {!found && !starred && s.more && <li className="note more">Loading more coins</li>}
      {starred && !found && !wl.length && <li className="note more">{watch.length ? 'Loading your watchlist' : 'Star a coin from its chart to keep it here. The list stays on this device.'}</li>}
      {!found && !starred && !list.length && !s.coinsError && <li className="note more">Loading coins</li>}
      {found && !found.length && <li className="note">Nothing on Pons matches that.</li>}</ul>
  </section>
}

/** New trades, as they land, for anything on screen that wants them. */
const bus = new EventTarget()
type Fresh = { coin: string; trades: Trade[] }
const SECS: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 }

/** Dark or light inside the terminal. Starts from the device's setting until you pick one. */
type Mode = 'light' | 'dark' | 'midnight'
const MODES: Mode[] = ['light', 'dark', 'midnight']
/** Light, dark or midnight inside the terminal. It opens light until you pick another. */
const theme = {
  get(): Mode { try { const v = localStorage.getItem('sorien.theme') as Mode | null; return v && MODES.includes(v) ? v : 'light' } catch { return 'light' } },
  apply(m: Mode) { const c = document.documentElement.classList; c.toggle('dark', m !== 'light'); c.toggle('midnight', m === 'midnight') },
  set(m: Mode) { try { localStorage.setItem('sorien.theme', m) } catch { /* private mode */ } theme.apply(m); bus.dispatchEvent(new Event('theme')) },
}
function useMedia(q: string) { const [m, set] = useState(() => matchMedia(q).matches); useEffect(() => { const l = matchMedia(q), f = () => set(l.matches); l.addEventListener('change', f); return () => l.removeEventListener('change', f) }, [q]); return m }
function useMode() { const [m, set] = useState(theme.get); useEffect(() => { const f = () => set(theme.get()); bus.addEventListener('theme', f); return () => bus.removeEventListener('theme', f) }, []); return m }
const ICON: Record<Mode, React.ReactNode> = {
  light: <><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></>,
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
  midnight: <><path d="M18 15.5A7 7 0 0 1 8.5 6a7 7 0 1 0 9.5 9.5Z" /><path d="M17.5 3.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6zM21 9l.35.9.9.35-.9.35L21 11.5l-.35-.9-.9-.35.9-.35z" /></>,
}


const big = (w?: string) => (w ? Number(BigInt(w) / 10n ** 12n) / 1e6 : 0)
type Unit = 'price' | 'mcap'; type Cur = 'usd' | 'eth'
const chartPref = { get(): { unit: Unit; cur: Cur } { try { return { unit: 'price', cur: 'usd', ...JSON.parse(localStorage.getItem('sorien.chart') ?? '{}') } } catch { return { unit: 'price', cur: 'usd' } } }, set(v: { unit: Unit; cur: Cur }) { try { localStorage.setItem('sorien.chart', JSON.stringify(v)) } catch { /* private mode */ } } }
const local = <T,>(k: string, d: T) => ({ get(): T { try { const v = localStorage.getItem('sorien.' + k); return v ? JSON.parse(v) : d } catch { return d } }, set(v: T) { try { localStorage.setItem('sorien.' + k, JSON.stringify(v)) } catch { /* private mode */ } } })
const presetsPref = local<string[]>('presets.eth', ['0.005', '0.01', '0.02', '0.05'])
const quickPref = local<string>('quick.eth', '0.01')
// A value shared by two places on the page, such as the search box in the top bar and the one in the coin column.
const sharedVals = new Map<string, unknown>(), sharedEv = new EventTarget()
function useShared<T>(key: string, init: () => T): [T, (v: T) => void] {
  if (!sharedVals.has(key)) sharedVals.set(key, init())
  const [v, set] = useState(sharedVals.get(key) as T)
  useEffect(() => { const f = () => set(sharedVals.get(key) as T); sharedEv.addEventListener(key, f); return () => sharedEv.removeEventListener(key, f) }, [key])
  return [v, (x: T) => { sharedVals.set(key, x); sharedEv.dispatchEvent(new Event(key)) }]
}
const SearchIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
const Bolt = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z" /></svg>
const ORDER_NOTE: Partial<Record<Sort, string>> = { trending: 'Most traded in the last 6 hours', volume: 'Most traded in 24 hours', new: 'Newest first', gainers: 'Biggest rise in 24 hours', losers: 'Biggest fall in 24 hours', mcap: 'Biggest market cap first' }
const SORT_NAMES: Record<string, string> = { trending: 'Hot', volume: 'Volume', new: 'New', gainers: 'Gainers', losers: 'Losers', mcap: 'Market cap' }
/** Search and quick buy, as they sit in the top bar on a wide screen. */
function TopSearch() {
  const [q, setQ] = useShared('q', () => ''), ref = useRef<HTMLInputElement>(null)
  useEffect(() => { const f = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(t.tagName) && ref.current?.offsetParent) { e.preventDefault(); ref.current.focus() } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [])
  return <label className="search tsearch"><SearchIcon /><input ref={ref} type="search" placeholder="Search or paste address" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setQ(''); e.currentTarget.blur() } }} aria-label="Search coins" /><kbd>/</kbd></label>
}
const watchPref = local<string[]>('watch', [])
type Alert = { id: number; coin: string; symbol: string; unit: 'price' | 'mcap'; above: boolean; at: number }
const alertsPref = local<Alert[]>('alerts', [])
function useWatch() { const [w, set] = useState(watchPref.get); useEffect(() => { const f = () => set(watchPref.get()); bus.addEventListener('watch', f); return () => bus.removeEventListener('watch', f) }, []); return w }
const toggleWatch = (a: string) => { const w = watchPref.get(), k = a.toLowerCase(); watchPref.set(w.includes(k) ? w.filter(x => x !== k) : [k, ...w]); bus.dispatchEvent(new Event('watch')) }
const IVS = ['1m', '5m', '15m', '1h', '4h', '1d']
type Bar = { o: number; h: number; l: number; c: number; v: number }
function Chart({ coin }: { coin: Coin }) {
  const s = useStore(), box = useRef<HTMLDivElement>(null), sr = useRef<ISeriesApi<'Area'> | null>(null), [pref, setPref] = useState(chartPref.get), { unit, cur } = pref, mode = useMode(), mn = mode === 'midnight', small = useMedia('(max-width:820px)'), dk = mn || (small && mode === 'dark') /* on a computer the chart sits on a white card in light and dark alike */, [iv, setIv] = useState('5m'), first = useRef<number | null>(null), [msg, setMsg] = useState(''), [leg, setLeg] = useState<Bar | null>(null), dot = useRef<HTMLElement>(null), last = useRef<Bar | null>(null)
  useEffect(() => {
    const el = box.current!; let live = true
    const sup = big(coin.supply) || 1, VK = cur === 'usd' ? coin.quote.usd : 1, M = VK * (unit === 'mcap' ? sup : 1)
    const INK = mn ? '#e8ecf6' : dk ? '#f0e9ec' : '#1a0f14', inkA = (a: number) => mn ? `rgba(232,236,246,${a})` : dk ? `rgba(240,233,236,${a})` : `rgba(26,15,20,${a})`, UPV = 'rgba(242,96,143,.26)', DNV = inkA(.1)
    // One number of decimals for the whole axis, picked from the coin's price.
    const p0 = +coin.price * M > 0 ? +coin.price * M : 1, dp = p0 >= 1 ? 2 : Math.min(14, Math.floor(-Math.log10(p0)) + 3)
    const ch = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: mn ? '#7d879e' : dk ? '#8f7f87' : '#9a8a92', fontFamily: "'Sorien Text','Geist Variable'", fontSize: 12, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: inkA(.22), width: 1, style: LineStyle.Dashed, labelBackgroundColor: mn ? '#26304a' : dk ? '#3a2b32' : '#1a0f14' }, horzLine: { color: inkA(.22), width: 1, style: LineStyle.Dashed, labelBackgroundColor: mn ? '#26304a' : dk ? '#3a2b32' : '#1a0f14' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: .12, bottom: .2 } },
      timeScale: { borderVisible: false, timeVisible: true, minBarSpacing: 1.5, rightOffset: 0, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true },
      handleScale: { axisPressedMouseMove: { time: true, price: false } },
    })
    // One soft pink line that runs edge to edge. The view can't be dragged past the first or the last trade.
    const ser = ch.addAreaSeries({ lineColor: '#f2608f', lineWidth: 3, topColor: dk ? 'rgba(247,141,177,.38)' : 'rgba(247,141,177,.5)', bottomColor: 'rgba(247,141,177,0)', crosshairMarkerRadius: 4.5, crosshairMarkerBorderColor: mn ? '#0c1120' : dk ? '#1c1217' : '#fff', crosshairMarkerBackgroundColor: INK, lineType: LineType.Curved, priceLineColor: '#f7a9c3', priceLineStyle: LineStyle.Dotted, priceFormat: { type: 'custom', formatter: (n: number) => (unit === 'mcap' ? num(n) : n.toFixed(dp)), minMove: unit === 'mcap' ? 0.01 : 1e-14 } })
    sr.current = ser
    const vol = ch.addHistogramSeries({ priceScaleId: 'v', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    ch.priceScale('v').applyOptions({ scaleMargins: { top: .88, bottom: 0 } })
    const bars = new Map<number, Bar>(), now = { t: 0 }
    // The live end of the line.
    const pulse = () => { const d = dot.current; if (!d || !live) return; const x = now.t ? ch.timeScale().timeToCoordinate(now.t as never) : null, y = last.current ? ser.priceToCoordinate(last.current.c) : null; d.style.display = x == null || y == null ? 'none' : ''; if (x != null && y != null) d.style.transform = `translate(${x}px,${y}px)` }
    ch.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(pulse)); const leave = () => { ch.clearCrosshairPosition(); setLeg(null) }; el.addEventListener('mouseleave', leave); const ro = new ResizeObserver(() => requestAnimationFrame(pulse)); ro.observe(el)
    let hover = false
    ch.subscribeCrosshairMove(p => { const b = p.time != null ? bars.get(p.time as number) : undefined; hover = !!b; setLeg(b ?? null) })
    // Each trade moves the line the moment it lands, between full reloads.
    const onFresh = (e: Event) => {
      const d = (e as CustomEvent<Fresh>).detail; if (d.coin !== coin.address.toLowerCase() || !bars.size) return
      const k = M, step = SECS[iv]
      for (const t of [...d.trades].sort((a, b) => a.t - b.t)) {
        const time = Math.floor(t.t / 1000 / step) * step, p = +t.price * k, v = (Number(t.quoteAmount) / 1e18) * VK, lastT = last.current ? Math.max(...bars.keys()) : 0
        if (!p || time < lastT) continue
        const b = bars.get(time) ?? { o: last.current?.c ?? p, h: p, l: p, c: p, v: 0 }
        b.h = Math.max(b.h, p); b.l = Math.min(b.l, p); b.c = p; b.v += v; bars.set(time, b); last.current = b
        ser.update({ time: time as never, value: p }); now.t = time; requestAnimationFrame(pulse); vol.update({ time: time as never, value: b.v, color: b.c >= b.o ? UPV : DNV })
      }
    }
    bus.addEventListener('fresh', onFresh)
    const load = async (fit: boolean) => {
      try {
        const c = await store.candles(coin.address, iv); if (!live) return; const k = M
        const real = c.filter(x => x.t > 1e12 && +x.close > 0).sort((a, b) => a.t - b.t).filter((x, i, a) => !i || x.t !== a[i - 1].t).map(x => ({ time: Math.floor(x.t / 1000), o: +x.open * k, h: +x.high * k, l: +x.low * k, c: +x.close * k, v: (Number((x as { volumeQuote?: string }).volumeQuote ?? 0) / 1e18) * VK })) // volume comes in ETH's smallest unit
        // A quiet coin only has a candle where someone traded. The price is carried across the gaps and up to now, so the line never shrinks to a dot.
        const step = SECS[iv], end = Math.floor(Date.now() / 1000 / step) * step, from = end - 1500 * step, rows: typeof real = []
        for (let i = 0; i < real.length; i++) {
          const r = real[i]; rows.push(r); const stop = i + 1 < real.length ? real[i + 1].time : end + step
          for (let t = Math.max(r.time + step, from); t < stop; t += step) rows.push({ time: t, o: r.c, h: r.c, l: r.c, c: r.c, v: 0 })
        }
        bars.clear(); for (const r of rows) bars.set(r.time, r)
        ser.setData(rows.map(r => ({ time: r.time as never, value: r.c })))
        vol.setData(rows.map(r => ({ time: r.time as never, value: r.v, color: r.c >= r.o ? UPV : DNV })))
        first.current = rows[0]?.c ?? null; last.current = rows.at(-1) ?? null; now.t = rows.at(-1)?.time ?? 0
        setMsg(c.length ? '' : 'No trades in this range yet'); if (fit) { if (rows.length <= 120) ch.timeScale().fitContent(); else ch.timeScale().setVisibleLogicalRange({ from: rows.length - 120, to: rows.length - 1 }) } requestAnimationFrame(() => requestAnimationFrame(pulse))
      } catch { if (live) setMsg('The chart is not loading. Retrying.') }
    }
    void load(true); const t = setInterval(() => void load(false), iv === '1m' ? 30_000 : 60_000)
    return () => { live = false; clearInterval(t); bus.removeEventListener('fresh', onFresh); sr.current = null; el.removeEventListener('mouseleave', leave); ro.disconnect(); ch.remove() }
  }, [coin.address, iv, mode, unit, cur, small])
  useEffect(() => { const f = (e: Event) => setIv((e as CustomEvent<string>).detail); bus.addEventListener('iv', f); return () => bus.removeEventListener('iv', f) }, [])
  const [stream] = useShared('stream', streamPref.get)
  // Your average entry as a dotted pink line, worked out on this device only.
  const entry = s.entry(coin.address), b = s.basis[coin.address.toLowerCase()], [flex, setFlex] = useState<Flex | null>(null)
  useEffect(() => {
    const ser = sr.current; if (!ser || entry == null || stream) return
    const sup = big(coin.supply) || 1, M = (cur === 'usd' ? coin.quote.usd : 1) * (unit === 'mcap' ? sup : 1)
    const line = ser.createPriceLine({ price: entry * M, color: '#f27aa3', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'Your entry' })
    return () => { if (sr.current !== ser) return; try { ser.removePriceLine(line) } catch { /* chart already gone */ } }
  }, [entry, coin.address, iv, mode, unit, cur, stream])
  const show = (v: number) => (unit === 'mcap' ? (cur === 'usd' ? usd(v) : `${num(v)} ETH`) : cur === 'usd' ? price(v) : `${price(v).slice(1)} ETH`)
  const vol = (v: number) => (cur === 'usd' ? usd(v) : `${num(v)} ETH`)
  const pick = (p: Partial<typeof pref>) => { const n = { ...pref, ...p }; setPref(n); chartPref.set(n) }
  const held = b && b.qty > 0n ? Number(b.qty) / 1e18 : 0, pnlH = entry != null && held ? held * (+coin.price - entry) : 0, pnlPct = entry ? (+coin.price / entry - 1) * 100 : 0
  return <div className="chart">
    <div className="chart-top">
      <div className="seg ivs" role="group" aria-label="Candle size">{IVS.map(x => <button key={x} aria-pressed={x === iv} onClick={() => setIv(x)}>{x}</button>)}</div>
      <div className="views"><div className="seg ivs" role="group" aria-label="Show">{(['price', 'mcap'] as Unit[]).map(x => <button key={x} aria-pressed={unit === x} onClick={() => pick({ unit: x })}>{x === 'price' ? 'Price' : 'Mcap'}</button>)}</div>
        <div className="seg ivs" role="group" aria-label="In">{(['usd', 'eth'] as Cur[]).map(x => <button key={x} aria-pressed={cur === x} onClick={() => pick({ cur: x })}>{x === 'usd' ? 'USD' : 'ETH'}</button>)}</div></div>
      {held > 0 && entry != null && <p className={`pnl money ${pnlH >= 0 ? 'up' : 'down'}`} title="Worked out on this device. Nobody else sees it.">Your P&L <b>{pnlH >= 0 ? '+' : '−'}{cur === 'usd' ? fiat(Math.abs(pnlH) * coin.quote.usd) : `${num(Math.abs(pnlH))} ETH`}</b> <i>{pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(1)}%</i><button className="flexit" onClick={() => setFlex({ symbol: coin.symbol, pct: pnlPct })}>Flex</button></p>}
      {flex && <FlexCard flex={flex} close={() => setFlex(null)} />}
    </div>
    <div className="plot-wrap"><div className="plot" ref={box} /><i className="live" ref={dot} style={{ display: 'none' }} />{leg && <p className="ohlc"><b>{show(leg.c)}</b>{first.current ? <span className={leg.c >= first.current ? 'upc' : 'down'}>{leg.c >= first.current ? '+' : ''}{(((leg.c - first.current) / first.current) * 100).toFixed(1)}%</span> : null}{leg.v > 0 && <span>{vol(leg.v)} traded</span>}</p>}</div>{msg && <p className="note over">{msg}</p>}<a className="credit" href="https://www.tradingview.com/" target="_blank" rel="noreferrer" title="Chart by TradingView">TradingView</a>
  </div>
}

const coinLink = (a: string) => `${new URL(APP_URL, location.href).origin}/?coin=${a}${APP_URL.startsWith('#') ? '#app' : ''}`
/** Star a coin, or set an alert on its price or market cap. Both stay on this device. */
function HeadTools({ coin }: { coin: Coin }) {
  const watch = useWatch(), on = watch.includes(coin.address.toLowerCase()), [open, setOpen] = useState(false), [unit, setUnit] = useState<'price' | 'mcap'>('mcap'), [val, setVal] = useState(''), [list, setList] = useState(alertsPref.get)
  useEffect(() => { const f = () => setList(alertsPref.get()); bus.addEventListener('alerts', f); return () => bus.removeEventListener('alerts', f) }, [])
  const now = unit === 'mcap' ? coin.marketCapUsd : coin.priceUsd, n = Number(val.replace(/[$,]/g, '').replace(/k$/i, 'e3').replace(/m$/i, 'e6')), mine = list.filter(x => same(x.coin, coin.address))
  const add = async () => { if (!(n > 0)) return; try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission() } catch { /* not supported */ }
    const nx = [...alertsPref.get(), { id: Date.now(), coin: coin.address.toLowerCase(), symbol: coin.symbol, unit, above: n > now, at: n }]; alertsPref.set(nx); bus.dispatchEvent(new Event('alerts')); setVal('') }
  const drop = (id: number) => { alertsPref.set(alertsPref.get().filter(x => x.id !== id)); bus.dispatchEvent(new Event('alerts')) }
  const [copied, setCopied] = useState(false), link = () => { void copy(coinLink(coin.address)); setCopied(true); setTimeout(() => setCopied(false), 1600) }
  return <div className="htools">
    <button className={copied ? 'ht on' : 'ht'} title={copied ? 'Link copied' : 'Copy a link to this coin'} aria-label={copied ? 'Link copied' : 'Copy a link to this coin'} onClick={link}><svg viewBox="0 0 24 24" aria-hidden="true">{copied ? <path d="m5 12.5 4.5 4.5L19 7.5" /> : <path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1" />}</svg></button>
    <button className={on ? 'ht on' : 'ht'} aria-pressed={on} title={on ? 'Remove from watchlist' : 'Add to watchlist'} onClick={() => toggleWatch(coin.address)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg></button>
    <button className={mine.length ? 'ht on' : 'ht'} aria-expanded={open} title="Alerts" onClick={() => setOpen(!open)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" /></svg>{mine.length ? <i>{mine.length}</i> : null}</button>
    {open && <div className="pop" role="dialog" aria-label={`Alerts for ${coin.symbol}`}>
      <p className="pop-h">Tell me when {coin.symbol}'s<span className="seg mini-seg">{(['mcap', 'price'] as const).map(x => <button key={x} aria-pressed={unit === x} onClick={() => setUnit(x)}>{x === 'mcap' ? 'mcap' : 'price'}</button>)}</span></p>
      <p className="pop-now">is now {unit === 'mcap' ? usd(now) : price(now)}. Reaches:</p>
      <form onSubmit={e => { e.preventDefault(); void add() }}><input autoFocus value={val} onChange={e => setVal(e.target.value)} placeholder={unit === 'mcap' ? '500K' : '0.0001'} aria-label="Alert level in dollars" /><button className="go small" disabled={!(n > 0)}>Add alert</button></form>
      {mine.length > 0 && <ul>{mine.map(x => <li key={x.id}><span>{x.above ? 'Above' : 'Below'} {x.unit === 'mcap' ? usd(x.at) : price(x.at)}</span><button className="quiet" onClick={() => drop(x.id)}>Remove</button></li>)}</ul>}
      <p className="pop-foot">Alerts work while Sorien is open in a tab, and stay on this device.</p></div>}
  </div>
}

/** Checks every alert against fresh prices and fires a browser notification once. */
function useAlerts() {
  const [msg, setMsg] = useState('')
  useEffect(() => {
    const f = async () => {
      const list = alertsPref.get(); if (!list.length || document.hidden && !('Notification' in window)) return
      const coins = await store.byAddress([...new Set(list.map(x => x.coin))]); const left: Alert[] = []
      for (const a of list) { const c = coins.find(x => same(x.address, a.coin)); if (!c) { left.push(a); continue }
        const v = a.unit === 'mcap' ? c.marketCapUsd : c.priceUsd, hit = a.above ? v >= a.at : v <= a.at
        if (!hit) { left.push(a); continue }
        const text = `${a.symbol} ${a.unit === 'mcap' ? 'market cap' : 'price'} is ${a.above ? 'above' : 'below'} ${a.unit === 'mcap' ? usd(a.at) : price(a.at)}`
        try { if ('Notification' in window && Notification.permission === 'granted') new Notification('Sorien', { body: text, icon: '/apple-touch-icon.png' }) } catch { /* not supported */ }
        setMsg(text) }
      if (left.length !== list.length) { alertsPref.set(left); bus.dispatchEvent(new Event('alerts')) }
    }
    const t = setInterval(() => void f().catch(() => {}), 15_000); return () => clearInterval(t)
  }, [])
  return msg ? <p className="toast" role="status" onClick={() => setMsg('')}>{msg}</p> : null
}

/** How the price moved over 5 minutes, an hour, six hours and a day, each with the line it drew. */
function Changes({ coin }: { coin: Coin }) {
  const [ln, set] = useState<number[][]>([])
  useEffect(() => {
    let live = true; set([])
    // A quiet coin has gaps between candles. The last price is carried across them, so every line covers its whole window.
    const window_ = (c: { t: number; open: string; close: string }[], step: number, secs: number) => { const xs = [...c].sort((a, b) => a.t - b.t), from = Date.now() - secs * 1000, out: number[] = []; let k = 0, last = +(xs[0]?.open ?? 0); while (k < xs.length && xs[k].t < from) last = +xs[k++].close
      out.push(last); for (let t = from + step * 1000; t <= Date.now() + 1; t += step * 1000) { while (k < xs.length && xs[k].t <= t) last = +xs[k++].close; out.push(last) } while (k < xs.length) last = +xs[k++].close; out[out.length - 1] = last; return out }
    const f = () => Promise.all([store.candles(coin.address, '1m'), store.candles(coin.address, '5m')]).then(([a, b]) => { if (live && b.length) set([window_(a.length ? a : b, 30, 300), window_(a.length ? a : b, 120, 3600), window_(b, 600, 21600), window_(b, 2400, 86400)]) }).catch(() => {})
    void f(); const t = setInterval(f, 30_000); return () => { live = false; clearInterval(t) }
  }, [coin.address])
  return <dl className="moves">{(['5m', '1h', '6h', '24h'] as const).map((l, i) => {
    const xs = ln[i] ?? [], v = i === 3 && coin.change24hPct != null ? coin.change24hPct : xs.length > 1 && xs[0] ? (xs[xs.length - 1] / xs[0] - 1) * 100 : null, lo = Math.min(...xs), hi = Math.max(...xs), flat = !(hi > lo), at = (x: number, k: number) => [(k / (xs.length - 1)) * 100, flat ? 16 : 28 - ((x - lo) / (hi - lo)) * 24], d = xs.length > 1 ? xs.map((x, k) => `${k ? 'L' : 'M'}${at(x, k).map(n => n.toFixed(1)).join(' ')}`).join('') : ''
    return <div key={l} className={v == null ? '' : v >= 0 ? 'up' : 'down'}><dt>{l}</dt><dd>{v == null ? '…' : `${v >= 0 ? '+' : ''}${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}%`}</dd>
      {d && <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><path className="f" d={`${d}L100 32L0 32Z`} /><path d={d} vectorEffect="non-scaling-stroke" /></svg>}</div> })}</dl>
}

const age = (t?: number) => (t ? ago(t) : '')
/** Three live columns: what just launched, what is heating up this hour, and what traded most today. */
type Beat = { id: string; a: string; buy: boolean; usd: number; t: number }
type Body = { x: number; y: number; vx: number; vy: number; r: number; ph: number }
const still = () => matchMedia('(prefers-reduced-motion:reduce)').matches
/** Coins floating in water. The more money a coin trades, the bigger it is. They push each other aside, and a trade nudges the coin it happened to. */
function Tank({ coins, span, hits, at, pick }: { coins: Coin[]; span: 6 | 24; hits: Beat[]; at?: string; pick: (c: Coin) => void }) {
  const box = useRef<HTMLDivElement>(null), els = useRef(new Map<string, HTMLElement>()), bodies = useRef(new Map<string, Body>()), [dim, setDim] = useState({ w: 0, h: 0 }), nudged = useRef(new Set<string>())
  useEffect(() => { const o = new ResizeObserver(([e]) => setDim({ w: e.contentRect.width, h: e.contentRect.height })); o.observe(box.current!); return () => o.disconnect() }, [])
  const shown = useMemo(() => {
    const v = (c: Coin) => (span === 6 ? c.volume6hUsd : c.volume24hUsd) || 0, all = coins.filter(c => !isFake(c) && c.pair == null).sort((x, y) => v(y) - v(x)), most = dim.w < 560 ? 9 : dim.w < 860 ? 13 : 17
    const top = all.slice(0, most), us = all.find(isOurs); if (us && !top.includes(us)) top[top.length - 1] = us
    return top.map(c => ({ c, v: v(c) }))
  }, [coins, span, dim.w])
  /** Sizes that together fill a bit under half of the water. */
  const size = useMemo(() => {
    const { w, h } = dim, raw = shown.map(x => Math.max(x.v, 1) ** .3), lo = w < 560 ? 30 : 37, hi = Math.min(w, h) * .25; let k = 1
    if (w && raw.length) for (let i = 0; i < 24; i++) { const area = raw.reduce((t, r) => t + Math.PI * Math.min(hi, Math.max(lo, r * k)) ** 2, 0); k *= Math.sqrt((w * h * .45) / area) ** .7 }
    return new Map(shown.map((x, i) => [x.c.address as string, Math.min(hi, Math.max(lo, raw[i] * k))]))
  }, [shown, dim])
  const now = useRef({ size, dim }); now.current = { size, dim }
  const step = (t: number, grow = .07) => {
    const { size, dim: { w, h } } = now.current, m = bodies.current, bs: [string, Body][] = []
    for (const a of m.keys()) if (!size.has(a)) m.delete(a)
    let i = 0; for (const [a, r] of size) { let b = m.get(a); if (!b) m.set(a, b = { x: w * (.5 + .36 * Math.cos(i * 2.4)), y: -r, vx: 0, vy: 0, r, ph: i * 1.7 }); b.r += (r - b.r) * grow; bs.push([a, b]); i++ }
    for (const [, b] of bs) {
      b.vx = (b.vx + (w / 2 - b.x) * .00016 + Math.sin(t * .0004 + b.ph) * .011) * .955; b.vy = (b.vy + (h / 2 - b.y) * .0007 + Math.cos(t * .0005 + b.ph * 1.3) * .011) * .955
      b.x += b.vx; b.y += b.vy
    }
    for (let q = 0; q < 2; q++) for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i][1], b = bs[j][1], dx = b.x - a.x || .01, dy = b.y - a.y, d = Math.hypot(dx, dy), over = a.r + b.r + 7 - d; if (over <= 0) continue
      const ma = a.r * a.r, mb = b.r * b.r, nx = dx / d, ny = dy / d, f = over * .32
      a.x -= nx * f * mb / (ma + mb); a.y -= ny * f * mb / (ma + mb); b.x += nx * f * ma / (ma + mb); b.y += ny * f * ma / (ma + mb)
    }
    for (const [, b] of bs) { b.x = Math.max(b.r + 8, Math.min(w - b.r - 8, b.x)); b.y = Math.min(h - b.r - 8, b.y); if (b.y < b.r + 6) b.y += (b.r + 6 - b.y) * .08 }
  }
  const spot = (b: Body) => `translate(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px) translate(-50%,-50%)`
  const sizes = () => { for (const [a, b] of bodies.current) { const e = els.current.get(a), r = b.r.toFixed(1); if (e && e.dataset.r !== r) { e.dataset.r = r; e.style.setProperty('--r', r + 'px') } } }
  const place = () => { sizes(); for (const [a, b] of bodies.current) { const e = els.current.get(a); if (e) e.style.transform = spot(b) } }
  const ready = dim.w > 0 && shown.length > 0
  // The next 0.6 seconds of floating are worked out in one go and handed to the graphics chip, so the page itself has nothing to do in between.
  useEffect(() => {
    if (!ready) return
    if (!bodies.current.size) for (let i = 0; i < 700; i++) step(i * 16, 1)
    place(); if (still()) return
    const LEN = 600, STEPS = 36; let id: ReturnType<typeof setTimeout>, next = 0, clock = 0
    const ahead = () => {
      const now = Number(document.timeline.currentTime ?? 0); if (next < now) next = now + 20
      const path = new Map<string, string[]>(); for (const [a, b] of bodies.current) path.set(a, [spot(b)])
      if (!document.hidden) { for (let i = 1; i <= STEPS; i++) { step(clock += 16.7); if (i % 6 === 0) for (const [a, b] of bodies.current) { const p = path.get(a); if (p) p.push(spot(b)); else path.set(a, [spot(b)]) } }
        sizes(); for (const [a, p] of path) { const e = els.current.get(a); if (!e || !bodies.current.has(a)) continue; e.style.transform = p[p.length - 1]; const an = e.animate({ transform: p }, { duration: LEN, fill: 'both' }); an.startTime = next } }
      next += LEN; id = setTimeout(ahead, Math.max(60, next - Number(document.timeline.currentTime ?? 0) - 120))
    }
    ahead(); return () => clearTimeout(id)
  }, [ready])
  useEffect(() => { if (ready && still()) { for (let i = 0; i < 400; i++) step(0, 1); place() } }, [size])
  useEffect(() => { for (const x of hits) { if (nudged.current.has(x.id)) continue; nudged.current.add(x.id); const b = bodies.current.get(x.a); if (b) b.vy += x.buy ? -1.5 : 1.5 } if (nudged.current.size > 500) nudged.current = new Set(hits.map(x => x.id)) }, [hits])
  return <div className="t-sea" ref={box}>{dim.w > 0 && shown.map(({ c, v }) => { const mine = hits.filter(x => x.a === c.address).slice(-2), up = (c.change24hPct ?? 0) >= 0
    return <button key={c.address} ref={e => { if (e) { els.current.set(c.address, e); if (!e.style.transform) e.style.transform = 'translate(-999px,0)' } else els.current.delete(c.address) }} className={`bub ${up ? 'up' : 'down'}${mine.length ? ' hot' : ''}`} aria-pressed={!!at && same(at, c.address)} title={`${c.name}: ${usd(v)} traded in ${span} hours`}
      aria-label={`${c.symbol}, ${usd(v)} traded in ${span} hours, ${(c.change24hPct ?? 0).toFixed(1)}% today`} style={{ '--f': Math.min(.25, 2.2 / Math.max(4, c.symbol.length)) } as React.CSSProperties} onClick={() => pick(c)}>
      {mine.map(x => <i key={x.id} className={x.buy ? 'rip b' : 'rip s'} />)}<Pic c={c} /><b>{c.symbol}</b>{c.change24hPct != null && <em>{c.change24hPct >= 0 ? '+' : ''}{Math.abs(c.change24hPct) >= 100 ? c.change24hPct.toFixed(0) : c.change24hPct.toFixed(1)}%</em>}
      {mine.map(x => <strong key={x.id} className={x.buy ? 'mp b' : 'mp s'}>{x.buy ? '+' : '−'}{cash(x.usd)}</strong>)}</button> })}</div>
}
const cash = (n: number) => (n >= 1e4 ? `$${(n / 1e3).toFixed(1)}K` : n >= 10 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`)

function Pulse({ pick, open }: { pick: (c: Coin) => void; open: () => void }) {
  const s = useStore(), [coins, setCoins] = useState<Coin[]>([]), [fresh, setFresh] = useState<Coin[]>([]), [span, setSpan] = useState<6 | 24>(6), [tape, setTape] = useState<Beat[]>([]), [hits, setHits] = useState<Beat[]>([]), [ok, setOk] = useState(true), [, tick] = useState(0)
  useEffect(() => {
    let live = true
    const f = async () => {
      if (document.hidden) return
      const [a, b, n] = await Promise.all([store.list('trending', 30), store.list('volume', 30), store.list('new', 30)].map(p => p.catch(() => null))); if (!live) return
      if (a || b) setCoins([...new Map([...(b ?? []), ...(a ?? []), ...(store.ours ? [store.ours] : [])].map(c => [c.address, c])).values()])
      if (n) setFresh([...n].sort((x, y) => (y.launchedAt ?? 0) - (x.launchedAt ?? 0)).slice(0, 5))
    }
    void f(); const t = setInterval(f, 10_000), u = setInterval(() => tick(x => x + 1), 1000); return () => { live = false; clearInterval(t); clearInterval(u) }
  }, [])
  // Every trade in the coins on screen, read from the chain itself every two seconds and let out one after another.
  const known = useMemo(() => new Map([...fresh, ...coins].filter(c => !isFake(c) && c.pair == null).map(c => [c.address.toLowerCase(), c])), [coins, fresh]), ref = useRef(known); ref.current = known
  const some = known.size > 0
  useEffect(() => {
    if (!some) return
    let live = true, next: bigint | undefined, first = true, misses = 0; const waits = new Set<ReturnType<typeof setTimeout>>(), seen = new Set<string>()
    const later = (f: () => void, ms: number) => { const t = setTimeout(() => { waits.delete(t); if (live) f() }, ms); waits.add(t) }
    const loop = async () => {
      if (!document.hidden) try {
        const r = await store.swapsOf([...ref.current.keys()] as Hex[], next); if (!live) return
        next = r.next; misses = 0; setOk(true)
        const got = r.list.filter(x => !seen.has(x.id)).map(x => { const c = ref.current.get(x.token); return { id: x.id, a: c?.address ?? x.token, buy: x.isBuy, usd: x.eth * (c?.quote?.usd ?? 0), t: x.t } }).filter(x => x.usd >= .01); for (const x of got) seen.add(x.id)
        const add = (xs: Beat[]) => setTape(o => [...xs, ...o].slice(0, 150))
        if (first || got.length > 40) add(got.reverse()); else got.forEach((x, i) => later(() => { add([x]); setHits(h => [...h, x]); later(() => setHits(h => h.filter(y => y.id !== x.id)), 2600) }, i * Math.min(500, 1900 / got.length)))
        first = false
      } catch { if (++misses > 3) setOk(false) }
      later(() => void loop(), 2000)
    }
    void loop(); return () => { live = false; waits.forEach(clearTimeout) }
  }, [some])
  const recent = tape.filter(x => x.t > Date.now() - 60_000).length, c = s.coin, by = (a: string) => known.get(a.toLowerCase())
  return <section className="pulse" aria-label="Pulse">
    <div className="tank"><div className="t-water" aria-hidden="true"><svg viewBox="0 0 1200 24" preserveAspectRatio="none"><path d="M0 12q50-14 100 0t100 0 100 0 100 0 100 0 100 0 100 0 100 0 100 0 100 0 100 0 100 0v14H0z" /></svg></div>
      <header><h2>Pulse</h2><p className={ok ? '' : 'off'}><i />{!ok ? 'Reconnecting' : recent ? `${recent} ${recent === 1 ? 'trade' : 'trades'} in the last minute` : tape[0] ? `Last trade ${ago(tape[0].t)} ago` : 'Listening for trades'}</p>
        <div className="t-span" role="group" aria-label="Bubble size"><span>Bigger bubble, more traded</span>{([6, 24] as const).map(h => <button key={h} aria-pressed={span === h} onClick={() => setSpan(h)}>{h}h</button>)}</div></header>
      <Tank coins={coins} span={span} hits={hits} at={c?.address} pick={pick} />
      {!coins.length && <p className="empty">Filling the tank</p>}
      {c && <div className="t-now"><Pic c={c} /><b>{c.symbol}</b><span>{price(c.priceUsd)}</span><button onClick={open}>Open chart</button></div>}</div>
    <aside className="t-tape"><h3>Live trades</h3>{tape.length ? <ul>{tape.slice(0, 40).map(x => { const k = by(x.a); return k && <li key={x.id} className={x.buy ? 'b' : 's'}><button onClick={() => pick(k)}><Pic c={k} /><span><b>{k.symbol}</b><small>{x.buy ? 'Bought' : 'Sold'}</small></span><em>{cash(x.usd)}</em><time>{Date.now() - x.t < 3000 ? 'now' : ago(x.t)}</time></button></li> })}</ul> : <p className="empty">Trades show up here as they happen</p>}</aside>
    <div className="t-new"><h3>Just launched</h3><ul>{fresh.map(x => <li key={x.address}><button onClick={() => pick(x)}><Pic c={x} /><span><b>{x.symbol}<Badge c={x} /></b><small>{usd(x.marketCapUsd)} cap</small></span><time>{age(x.launchedAt)}</time></button></li>)}</ul></div>
  </section>
}

const SPANS: [number, string][] = [[15, '15 min'], [60, '1 hour'], [240, '4 hours']]
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}h ${m}m` : `${m}:${String(s % 60).padStart(2, '0')}` }
/** The order at work: one bar per piece, as tall as the piece is big. */
function QuietCard({ q }: { q: Quiet }) {
  const s = useStore(), [now, setNow] = useState(Date.now()), on = q.state === 'on', max = q.pieces.reduce((a, b) => (a > b ? a : b), 1n), total = q.pieces.reduce((a, b) => a + b, 0n) + (q.buy ? 0n : q.spent - q.pieces.slice(0, q.done).reduce((a, b) => a + b, 0n))
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  useEffect(() => { if (!on) return; const f = (e: BeforeUnloadEvent) => { e.preventDefault() }; window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f) }, [on])
  const verb = q.buy ? 'buy' : 'sell', unit = (b: bigint, coin: boolean) => `${amt(b)} ${coin ? q.symbol : 'ETH'}`
  return <section className={`quietly ${q.state}`} aria-label="Quiet order">
    <header><b>{q.state === 'done' ? `Quietly ${q.buy ? 'bought' : 'sold'} ${q.symbol}` : `Quietly ${q.buy ? 'buying' : 'selling'} ${q.symbol}`}</b><span>{q.done} of {q.pieces.length}</span></header>
    <div className="bars" aria-hidden="true">{q.pieces.map((p, i) => <i key={i} className={i < q.done ? 'in' : i === q.done && on ? (q.flight ? 'now fly' : 'now') : ''} style={{ height: `${18 + 82 * Number((p * 1000n) / max) / 1000}%` }} />)}</div>
    <dl><div><dt>{q.buy ? 'Paid so far' : 'Sold so far'}</dt><dd className="money">{amt(q.spent)} of {unit(total, !q.buy)}</dd></div><div><dt>You got</dt><dd className="money">{unit(q.got, q.buy)}</dd></div></dl>
    <p role="status">{q.flight ? (s.step ? `Working on ${verb} ${q.done + 1}. ${s.step}.` : q.note ? `${q.note} It tries again in a few minutes.` : `Checking on ${verb} ${q.done + 1}`) : q.note ? q.note : q.state === 'done' ? 'All of it went through.' : on ? (q.next - now > 0 ? `Next ${verb} in ${clock(q.next - now)}` : `Next ${verb} is starting`) : 'Paused. Nothing more will trade until you carry on.'}</p>
    {q.state === 'done' ? <div className="two"><button onClick={store.dropQuiet}>Clear</button></div> : <><div className="two"><button onClick={on ? store.pauseQuiet : store.resumeQuiet}>{on ? 'Pause' : 'Carry on'}</button><button onClick={store.dropQuiet}>Stop here</button></div>{on && <p className="keep">Keep this tab open. If it closes, the order stops where it is and the rest stays in your balance.</p>}</>}
  </section>
}

const share = (n: number) => `${+n.toFixed(1)}%`
const times = (n: number) => `${n >= 10 ? n.toFixed(0) : (Math.floor(n * 100) / 100).toFixed(2).replace(/\.?0+$/, '')}x`
/** The plan at work. The line runs from the stop to the last target, and the dot is the price right now. */
function ExitCard({ p }: { p: Exit }) {
  const s = useStore(), on = p.state === 'on', now = (s.marks[p.id]?.mark || 0) / p.entry, stop = stopAt(p) / p.entry, i = nextLeg(p), top = Math.max(1.25, now, ...p.legs.map(l => l.x)) * 1.06, low = Math.min(.85, stop || .85, now || 1) * .94
  const at = (x: number) => `${Math.max(0, Math.min(100, (Math.log(x / low) / Math.log(top / low)) * 100))}%`
  useEffect(() => { if (!on) return; const f = (e: BeforeUnloadEvent) => { e.preventDefault() }; window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f) }, [on])
  return <section className={`quietly plan ${p.state}`} aria-label="Exit plan">
    <header><b>{p.state === 'done' ? `${p.symbol} plan finished` : `${p.symbol} exit plan`}</b>{now > 0 && p.state !== 'done' && <span>{times(now)}</span>}</header>
    {p.state !== 'done' && <div className="rail" aria-hidden="true">{stop > 0 && <i className="danger" style={{ width: at(stop) }} />}{now > 0 && <i className="run" style={{ left: at(Math.min(1, now)), width: `calc(${at(Math.max(1, now))} - ${at(Math.min(1, now))})` }} />}
      <u className="paid" style={{ left: at(1) }} />{stop > 0 && <u className="stop" style={{ left: at(stop) }} />}{p.legs.map((l, k) => <u key={k} className={l.done ? 'hit' : 'aim'} style={{ left: at(l.x) }} />)}{now > 0 && <em style={{ left: at(now) }} />}</div>}
    <ul>{p.legs.map((l, k) => <li key={k} className={l.done ? 'hit' : k === i ? 'next' : ''}><span>Sell {share(l.pct)} at {times(l.x)}</span><b className="money">{l.done ? `+${amt(l.got)} ETH` : p.flight?.leg === k ? 'Selling' : p.out || p.state === 'done' ? 'Not reached' : 'Waiting'}</b></li>)}
      {p.stop > 0 && <li className={p.out ? 'hit' : ''}><span>{p.follow ? 'Stop follows the price' : 'Stop loss'}</span><b>{p.out ? (p.flight ? 'Selling' : 'Went off') : `at ${times(stop)}`}</b></li>}</ul>
    <dl><div><dt>You’ve taken out</dt><dd className="money">{amt(p.got)} ETH</dd></div><div><dt>Still holding</dt><dd className="money">{amt(p.left)} {p.symbol}</dd></div></dl>
    <p role="status">{p.flight ? (s.step ? `Selling now. ${s.step}.` : p.note ? `${p.note} Trying again shortly.` : 'Checking that the sell landed') : p.note ? p.note : p.state === 'done' ? (p.out ? 'Your stop went off and the rest was sold.' : p.left > 0n ? 'Every target was hit. The rest is yours to keep.' : 'Every target was hit and it’s all sold.') : on ? (now ? 'Watching the price' : 'Getting the price') : 'Paused. Nothing will sell until you carry on.'}</p>
    {p.state === 'done' ? <div className="two"><button onClick={() => store.dropExit(p.id)}>Clear</button></div> : <><div className="two"><button onClick={() => (on ? store.pauseExit : store.resumeExit)(p.id)}>{on ? 'Pause' : 'Carry on'}</button><button onClick={() => store.dropExit(p.id)}>Remove plan</button></div>{on && <p className="keep">Keep this tab open. If it’s closed, nothing sells, and that includes your stop loss.</p>}</>}
  </section>
}

const PLANS: [string, [number, number][]][] = [['Half at 2x', [[2, 50]]], ['Ladder', [[2, 50], [5, 25], [10, 15]]], ['All at 2x', [[2, 100]]]]
function PlanForm({ coin }: { coin: Coin }) {
  const s = useStore(), a = useAction(), [legs, setLegs] = useState<{ x: string; pct: string }[]>([{ x: '2', pct: '50' }, { x: '5', pct: '25' }]), [stop, setStop] = useState(.3), [follow, setFollow] = useState(false)
  const held = s.balance(coin.address), paid = s.entry(coin.address), now = +coin.price, entry = paid ?? now, n = legs.map(l => ({ x: +l.x, pct: +l.pct })), sum = n.reduce((t, l) => t + (l.pct || 0), 0), bad = n.some(l => !(l.x > 0) || !(l.pct > 0)), over = sum > 100
  const get = bad ? 0 : n.reduce((t, l) => t + (Number(formatEther(held)) * l.pct / 100) * entry * l.x, 0), hot = !bad && now > 0 && n.some(l => l.x * entry <= now), has = s.exitFor(coin.address), busy = !!has && has.state !== 'done'
  const set = (i: number, k: 'x' | 'pct', v: string) => setLegs(legs.map((l, j) => (j === i ? { ...l, [k]: v.replace(',', '.').replace(/[^\d.]/g, '') } : l)))
  if (busy) return <div className="planform"><p>{coin.symbol} has a plan running. Remove it if you want to set a different one.</p></div>
  return <div className="planform"><p>{paid ? <>Targets count from what you paid. {now > 0 && <>You’re at {times(now / paid)} now.</>}</> : 'We didn’t see you buy this one, so targets count from today’s price.'}</p>
    <div className="chips">{PLANS.map(([l, v]) => <button key={l} onClick={() => setLegs(v.map(([x, p]) => ({ x: String(x), pct: String(p) })))}>{l}</button>)}</div>
    <ul>{legs.map((l, i) => <li key={i}><span>At</span><label><input inputMode="decimal" aria-label={`Target ${i + 1}, times what you paid`} value={l.x} onChange={e => set(i, 'x', e.target.value)} /><b>x</b></label><span>sell</span><label><input inputMode="decimal" aria-label={`Target ${i + 1}, percent to sell`} value={l.pct} onChange={e => set(i, 'pct', e.target.value)} /><b>%</b></label><button className="x" aria-label={`Remove target ${i + 1}`} onClick={() => setLegs(legs.filter((_, j) => j !== i))}>×</button></li>)}</ul>
    {legs.length < 4 && <button className="quiet edit" onClick={() => setLegs([...legs, { x: String((+legs[legs.length - 1]?.x || 1) * 2), pct: String(Math.max(5, Math.min(25, 100 - sum))) }])}>Add a target</button>}
    <div className="paces"><div><span>Stop loss</span><span className="seg">{[0, .2, .3, .5].map(x => <button key={x} aria-pressed={x === stop} onClick={() => setStop(x)}>{x ? `-${x * 100}%` : 'Off'}</button>)}</span></div>
      {stop > 0 && <div><span>Stop follows the price up</span><span className="seg"><button aria-pressed={!follow} onClick={() => setFollow(false)}>No</button><button aria-pressed={follow} onClick={() => setFollow(true)}>Yes</button></span></div>}</div>
    <dl>{!bad && !over && legs.length > 0 && <div><dt>If every target hits, you take out about</dt><dd className="money">{num(get)} ETH</dd></div>}{!over && <div><dt>{stop ? 'Kept until the stop' : 'Kept'}</dt><dd>{share(Math.max(0, 100 - sum))}</dd></div>}</dl>
    {over ? <p className="note bad" role="alert">That adds up to {share(sum)}. It can’t be more than 100%.</p> : hot && <p className="note bad" role="alert">The price is already past one of these, so it will sell straight away.</p>}
    <button className="go" disabled={!held || bad || over || (!legs.length && !stop) || s.info?.paused} onClick={() => a.go(() => store.startExit(coin, n, stop, follow), 'Your plan is on. Keep this tab open.')}>{!held ? `No ${coin.symbol} to sell` : 'Start exit plan'}</button>{a.say}
    {stop > 0 && <p className="fine">In a fast crash you can get less than your stop price.</p>}</div>
}

/** What a button shows while it works: one plain word and a bar that fills at the speed the last one took on this device. */
function Busy({ children, k }: { children: ReactNode; k: string }) {
  const bar = useRef<HTMLElement>(null)
  useEffect(() => {
    const key = `sorien.pace.${k}`, t0 = performance.now(); let raf = 0, usual = 9000; try { usual = Number(localStorage.getItem(key)) || 9000 } catch { /* private mode */ }
    const f = () => { const x = (performance.now() - t0) / usual, p = x < .8 ? x * 1.05 : 1 - .16 * Math.exp(-(x - .8) * 2.2); if (bar.current) bar.current.style.transform = `scaleX(${p})`; raf = requestAnimationFrame(f) }
    f(); return () => { cancelAnimationFrame(raf); try { const took = performance.now() - t0; if (took > 800) localStorage.setItem(key, String(Math.round(took))) } catch { /* private mode */ } }
  }, [k])
  return <span className="busy"><i ref={bar} aria-hidden="true" /><b>{children}</b></span>
}
type Win = { buy: boolean; coin: Coin; got: bigint; paid: bigint; pct: number | null }
/** The moment a trade lands. What you paid drops through the glass and comes out as what you bought. */
function Landed({ win, close, plan }: { win: Win; close: () => void; plan?: () => void }) {
  const { buy, coin, got, paid, pct } = win, goal = Number(formatEther(got)), [n, setN] = useState(0), [flex, setFlex] = useState(false), still = useMedia('(prefers-reduced-motion:reduce)')
  useEffect(() => { if (still) { setN(goal); return } let raf = 0; const t0 = performance.now() + 1050, f = () => { const x = Math.max(0, Math.min(1, (performance.now() - t0) / 900)); setN(goal * (1 - (1 - x) ** 4)); if (x < 1) raf = requestAnimationFrame(f) }; f(); return () => cancelAnimationFrame(raf) }, [goal, still])
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }; addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true) }, [])
  const E_ = <span className="eface"><EthMark /></span>, C_ = <Pic c={coin} />
  return <div className="win" role="status" aria-label={`${buy ? 'Bought' : 'Sold'} ${coin.symbol}`}>
    <div className="stagebox" aria-hidden="true"><div className="ribs" /><div className="pane" />{[0, 1, 2].map(i => <i key={i} className="ring" style={{ animationDelay: `${.62 + i * .13}s` }} />)}
      {Array.from({ length: 16 }, (_, i) => <i key={i} className={`bit b${i % 3}`} style={{ '--a': `${i * 22.5 + (i % 2) * 9}deg`, '--r': `${6.2 + (i * 7 % 5) * .95}rem`, '--s': `${.34 + (i * 5 % 4) * .13}rem` } as React.CSSProperties} />)}
      <div className="fall"><div className="spin"><span className="f1">{buy ? E_ : C_}</span><span className="f2">{buy ? C_ : E_}</span></div></div></div>
    <p className="got money">{goal > 0 ? num(n) : 'Done'}</p><p className="what">{buy ? coin.symbol : 'ETH'}{!buy && pct != null && <em className={pct >= 0 ? 'up' : 'down'}>{pct >= 0 ? '+' : ''}{pct.toFixed(1)}%</em>}</p>
    <p className="for">for <span className="money">{buy ? `${amt(paid)} ETH` : `${amt(paid)} ${coin.symbol}`}</span>. On chain, it was just the vault.</p>
    <div className="wbtns">{buy ? plan && <button onClick={plan}>Set an exit plan</button> : pct != null ? <button onClick={() => setFlex(true)}>Flex it</button> : null}<button className="done" onClick={close}>Done</button></div>
    {flex && pct != null && <FlexCard flex={{ symbol: coin.symbol, pct }} close={() => setFlex(false)} />}
  </div>
}
/** An amount short enough to read. Rounded down, or up when it means all of it, which the sell then trims to what you hold. */
const tidy = (n: bigint, dp: number, up = false) => { const big_ = n >= 10n ** 18n * 100n, u = 10n ** BigInt(18 - (big_ ? dp : 6)); return formatEther(((n + (up ? u - 1n : 0n)) / u) * u) }
/** On a phone it opens on the side that was tapped, and `done` puts the panel away. Quiet orders and exit plans are left out there: they need the page to stay open, and phones put pages to sleep. */
function Trade({ coin, start = true, done }: { coin: Coin; start?: boolean; done?: () => void }) {
  const s = useStore(), small = !!done, [buy, setBuy] = useState(start), [v, setV] = useState(''), [slip, setSlip] = useState(5), [out, setOut] = useState<bigint | null>(null), [qe, setQe] = useState(''), a = useAction()
  const [mode, setMode] = useState<'now' | 'soft' | 'plan'>('now'), soft = mode === 'soft', plan = !buy && mode === 'plan', [n, setN] = useState(8), [mins, setMins] = useState(60), [cap, setCap] = useState(.25), running = s.myQuiet && s.myQuiet.state !== 'done'
  const eth = s.balance(ETH), held = s.balance(coin.address), raw = toWei(v), wei = buy ? raw : raw > held ? held : raw, parts = soft ? BigInt(n) : 1n, each = wei / parts
  const [presets, setPresets] = useState(presetsPref.get), [editing, setEditing] = useState(false)
  // Sell initials: enough coins, at today's price, to get back what you paid. Null when that is all of it, or more.
  const bs = s.basis[coin.address.toLowerCase()], px = +coin.price, initials = bs && bs.qty > 0n && px > 0 ? (() => { const n = BigInt(Math.ceil(Number(bs.cost) / px)); return n > 0n && n < held ? n : null })() : null
  useEffect(() => { setV(''); a.clear() }, [coin.address, buy])
  const inp = useRef<HTMLInputElement>(null)
  useEffect(() => { const f = (e: Event) => { setBuy((e as CustomEvent<boolean>).detail); setTimeout(() => inp.current?.focus(), 0) }; bus.addEventListener('side', f); return () => bus.removeEventListener('side', f) }, [])
  useEffect(() => { setOut(null); setQe(''); if (!each || !s.chain) return; let live = true; const t = setTimeout(() => store.quote(coin.address, buy, each).then(q => live && setOut(q)).catch(() => live && setQe('This trade could not be priced')), 250); return () => { live = false; clearTimeout(t) } }, [v, buy, coin.address, s.info?.exposure, parts])
  const fees = s.info ? (buy ? s.fee(wei) : 0n) + s.info.fees.trade * parts : 0n
  const fake = buy && isFake(coin), bad = out && wei ? worse(buy, each, out, +coin.price) : null
  const short_ = buy ? wei + (s.info?.fees.trade ?? 0n) * parts > eth : wei > held || wei === 0n
  const k = coin.quote.usd, usdIn = buy ? Number(formatEther(wei)) * k : Number(formatEther(wei)) * coin.priceUsd, usdOut = out == null ? 0 : buy ? Number(formatEther(out * parts)) * coin.priceUsd : Number(formatEther(out * parts)) * k, free = eth - (s.info?.fees.trade ?? 0n) * parts
  const [listAmt, setListAmt] = useShared('quick', quickPref.get), [win, setWin] = useState<Win | null>(null), [doing, setDoing] = useState('')
  useEffect(() => { const f = (e: Event) => setWin((e as CustomEvent<Win>).detail); bus.addEventListener('win', f); return () => bus.removeEventListener('win', f) }, [])
  const act = (label: string, f: () => Promise<Moved>, side: boolean) => { const entry = s.entry(coin.address); setDoing(label); return a.go(() => f().then(m => { setV(''); setWin({ buy: side, coin, ...m, pct: !side && entry && m.paid > 0n ? (Number(m.got) / (Number(m.paid) * entry) - 1) * 100 : null }) }), '').finally(() => setDoing('')) }
  const oneTap = (x: string) => act(x, () => store.quick(coin, toWei(x)), true)
  const Eth = <span className="tok"><i className="e"><EthMark /></i>ETH</span>, Tok = <span className="tok"><Pic c={coin} /><u>{coin.symbol}</u></span>
  if (store.closed(coin) && !win) return <div className="trade swap card watch"><Pic c={coin} /><h2>Watch only, for now</h2><p>{coin.pair && coin.pair !== 'ETH' ? <>{coin.symbol} trades against {coin.pair}. Sorien trades coins paired with ETH today.</> : <>{coin.symbol} is in an older Pons pool. Sorien trades the current ones today.</>}</p><p className="note">Its price, chart and trades are live here.</p><a className="go" href={`https://ponsfamily.com/launchpad/${coin.address}`} target="_blank" rel="noreferrer">Open on Pons</a></div>
  if (win) return <div className="trade swap card won"><Landed win={win} close={() => { setWin(null); done?.() }} plan={small ? undefined : () => { if (!same(win.coin.address, coin.address)) { store.coin = win.coin; store.bump() } setWin(null); setBuy(false); setTimeout(() => setMode('plan'), 0) }} /></div>
  return <div className={buy ? 'trade swap card' : 'trade swap card selling'}>
    {s.bags.length > 1 && <div className="from" role="group" aria-label="Trade from">{s.bags.map(b => <button key={b.n} aria-pressed={b.n === s.bag} onClick={() => store.useBag(b.n)}><i data-n={b.n % 5} aria-hidden="true" />{b.name}</button>)}</div>}
    <div className="seg big" role="group" aria-label="Side"><button aria-pressed={buy} onClick={() => setBuy(true)}>Buy</button><button aria-pressed={!buy} onClick={() => setBuy(false)}>Sell</button></div>
    {!plan && <div className="tiles">
      <label className="tile t1"><small>{buy ? 'You pay' : 'You sell'}</small><span className="t-main"><input ref={inp} className={buy ? '' : 'money'} inputMode="decimal" placeholder="0" value={v} aria-label={buy ? 'ETH to pay' : `${coin.symbol} to sell`} style={{ fontSize: v.length > 11 ? '1.35rem' : v.length > 8 ? '1.75rem' : v.length > 6 ? '2.2rem' : undefined }} onChange={e => setV(e.target.value)} />{buy ? Eth : Tok}</span>
        <span className="t-foot"><span className={buy ? '' : 'money'}>{usdIn > 0 ? fiat(usdIn) : '$0.00'}</span><button type="button" disabled={!s.synced || (buy ? free <= 0n : !held)} onClick={() => setV(buy ? tidy(free, 6) : tidy(held, 2, true))}>Balance <span className="money">{s.synced ? amt(buy ? eth : held) : '…'}</span></button></span></label>
      <button className="flip" aria-label={buy ? 'Switch to selling' : 'Switch to buying'} onClick={() => setBuy(!buy)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4v15m0 0-4-4m4 4 4-4M16 20V5m0 0-4 4m4-4 4 4" /></svg></button>
      <div className="tile t2"><small>{soft ? 'You get about, at today’s price' : 'You get about'}</small><span className="t-main"><b className={buy ? '' : 'money'}>{out == null ? (wei && !qe ? '…' : '0') : amt(out * parts)}</b>{buy ? Tok : Eth}</span>
        <span className="t-foot">{qe ? <span className="warn">{qe}</span> : <><span className={buy ? '' : 'money'}>{usdOut > 0 ? fiat(usdOut) : '$0.00'}</span>{bad != null && <span className={bad > .1 ? 'warn' : ''}>{Math.abs(bad) < .0005 ? 'At market price' : `${((buy ? 1 / (1 - bad) - 1 : bad) * 100).toFixed(1)}% ${buy ? 'over' : 'under'} market`}</span>}</>}</span></div></div>}
    {plan ? null : buy ? <div className="quickbox"><p><Bolt /><b>Quick buy</b><button className="quiet" onClick={() => { if (editing) { const n = presets.map((x, i) => (toWei(x) > 0n ? x.trim() : presetsPref.get()[i])); setPresets(n); presetsPref.set(n) } setEditing(!editing) }}>{editing ? 'Save' : 'Edit'}</button></p>
      <div className="q4">{editing ? presets.map((x, i) => <input key={i} inputMode="decimal" aria-label={`Quick amount ${i + 1}`} value={x} onChange={e => { const n = [...presets]; n[i] = e.target.value; setPresets(n) }} />) : presets.map((x, i) => <button key={i} disabled={!!s.step || fake || s.info?.paused || toWei(x) + (s.info?.fees.trade ?? 0n) > eth} title={`Buys ${x} ETH of ${coin.symbol} straight away`} className={doing === x ? 'on' : ''} onClick={() => void oneTap(x)}>{doing === x ? <Busy k="trade">{x}</Busy> : x}</button>)}</div>
      {editing ? <label className="listamt">Buy buttons in the list use <input inputMode="decimal" value={listAmt} aria-label="Amount for the buy buttons in the coin list, in ETH" onChange={e => { setListAmt(e.target.value); if (toWei(e.target.value)) quickPref.set(e.target.value) }} /> ETH</label> : <small>One tap buys straight away, in ETH.</small>}</div>
      : <div className="q4 cuts">{[25, 50, 100].map(p => <button key={p} disabled={!held} onClick={() => setV(p === 100 ? tidy(held, 2, true) : tidy((held * BigInt(p)) / 100n, 2))}>{p}%</button>)}<button disabled={!initials} title="Sell just enough to get back what you put in. The rest rides." onClick={() => initials && setV(tidy(initials, 2, true))}>Initials</button></div>}
    <div className="pace"><div className="pacebar">{small ? <span className="pnow">Right now</span> : <div className="seg" role="group" aria-label="How to trade"><button aria-pressed={!soft && !plan} onClick={() => setMode('now')}>Right now</button><button aria-pressed={soft} onClick={() => setMode('soft')}>Quietly</button>{!buy && <button aria-pressed={plan} onClick={() => setMode('plan')}>Exit plan</button>}</div>}
      {!soft && !plan && <button className="slip" aria-label={`Slippage ${slip}%. Tap to change`} title="The most the price may move before the trade is called off" onClick={() => setSlip(slip === 2 ? 5 : slip === 5 ? 15 : 2)}>Slippage <b>{slip}%</b></button>}</div>
      {soft && <div className="paces"><p>Sorien cuts it into uneven pieces and {buy ? 'buys' : 'sells'} them at random times.</p>
        <div><span>Spread over</span><span className="seg">{SPANS.map(([m, l]) => <button key={m} aria-pressed={m === mins} onClick={() => setMins(m)}>{l}</button>)}</span></div>
        <div><span>Pieces</span><span className="seg">{[4, 8, 16].map(x => <button key={x} aria-pressed={x === n} onClick={() => setN(x)}>{x}</button>)}</span></div>
        <div><span>Wait if it {buy ? 'runs up' : 'falls'}</span><span className="seg">{[.1, .25, .5].map(x => <button key={x} aria-pressed={x === cap} onClick={() => setCap(x)}>{x * 100}%</button>)}</span></div></div>}</div>
    {plan ? <PlanForm key={coin.address} coin={coin} /> : <>
    {fake ? <p className="note bad" role="alert">{FAKE}</p> : bad != null && bad > .1 && <p className="note bad" role="alert">You’d {buy ? 'pay' : 'lose'} about {Math.round((buy ? 1 / (1 - bad) - 1 : bad) * 100)}% {buy ? 'over' : 'against'} the market price. This pool is thin, so try a smaller amount.</p>}
    {soft ? <button className="go" disabled={!wei || short_ || !out || fake || !!running || s.info?.paused} onClick={() => a.go(() => store.startQuiet(coin, buy, wei, n, mins, cap).then(() => setV('')), 'It has started. Keep this tab open.')}>{running ? 'A quiet order is running' : wei && short_ ? (buy ? 'Not enough ETH' : `No ${coin.symbol} to sell`) : `${buy ? 'Buy' : 'Sell'} ${coin.symbol} quietly`}</button> : <button className={doing === 'go' ? 'go working' : 'go'} disabled={!!s.step || !wei || short_ || !out || fake || s.info?.paused} onClick={() => void act('go', () => store.trade(coin, buy, wei, slip), buy)}>{doing === 'go' ? <Busy k="trade">{buy ? 'Buying' : 'Selling'} {coin.symbol}</Busy> : s.step && !doing ? 'One moment' : wei && short_ ? (buy ? 'Not enough ETH' : `No ${coin.symbol} to sell`) : `${buy ? 'Buy' : 'Sell'} ${coin.symbol}`}</button>}
    <p className="feeline">{soft ? `Network fees, ${n} trades` : buy && (s.info?.feeBps ?? 0n) > 0n ? 'Fees, including network' : 'Network fee'} {num(Number(formatEther(fees)))} ETH</p>{a.say}</>}
  </div>
}

/** Your money in one place: what it's worth, what it's made of, what's on its way out. */
function Wallet({ go, open }: { go: (t: (typeof TABS)[number]) => void; open?: () => void }) {
  const s = useStore(), k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0
  const rows = useMemo(() => { const m = new Map<string, bigint>(); for (const x of s.notes) { const t = x.token.toLowerCase(); if (t !== ETH.toLowerCase()) m.set(t, (m.get(t) ?? 0n) + x.amount) } return [...m].map(([t, b]) => { const c = s.find(t); return { t, b, c, v: c ? Number(formatEther(b)) * c.priceUsd : 0 } }).filter(r => r.b > 0n).sort((a, b) => b.v - a.v) }, [s.notes, s.coins, s.v])
  const cash = s.balance(ETH), cashUsd = Number(formatEther(cash)) * k, coinsUsd = rows.reduce((a, r) => a + r.v, 0), total = cashUsd + coinsUsd
  const moved = rows.reduce((a, r) => a + (r.c?.change24hPct != null ? r.v - r.v / (1 + r.c.change24hPct / 100) : 0), 0)
  const leaving = s.tickets.filter(t => t.state === 'waiting').reduce((a, t) => a + Number(t.size), 0)
  const split = total > 0 ? cashUsd / total : 1
  // Until the vault has been read, the balance isn't known. It must never look like zero.
  if (!s.synced) return <div className="card ink wallet reading" aria-busy="true"><div className="w-top"><small>Shielded balance</small></div><p className="w-total"><i /></p><p className="w-sub"><span>{s.syncError ? 'Can’t read it right now. Your money is safe.' : 'Reading your balance'}</span></p></div>
  const blind = rows.some(r => !r.c)
  return <div className="card ink wallet">
    <div className="w-top"><small>Shielded balance</small></div>
    <p className="w-total money">{k ? `${fiat(total)}${blind ? '+' : ''}` : `${amt(cash)} ETH`}</p>
    <p className="w-sub"><span className="money">{amt(cash)} ETH free to trade</span>{coinsUsd > 0 && moved !== 0 && <span className={moved > 0 ? 'up' : 'down'}>{moved > 0 ? '+' : '−'}{fiat(Math.abs(moved))} today</span>}</p>
    {rows.length > 0 && <><div className="w-split" aria-label={`${Math.round(split * 100)}% in ETH`}><i style={{ width: `${split * 100}%` }} /><i style={{ width: `${(1 - split) * 100}%` }} /></div>
      <div className="w-legend"><span><i className="a" />ETH {Math.round(split * 100)}%</span><span><i className="b" />Coins {Math.round((1 - split) * 100)}%</span></div>
      <ul className="w-coins">{rows.slice(0, open ? 50 : 4).map(r => <li key={r.t}><button onClick={() => { if (r.c) { store.coin = r.c; store.bump(); open?.() } }}>{r.c ? <Pic c={r.c} /> : <span className="pic">?</span>}<b>{r.c?.symbol ?? short(r.t)}</b><span className="money">{amt(r.b)}</span><em className="money">{r.c ? usd(r.v) : '…'}</em></button></li>)}</ul></>}
    {leaving > 0 && <button className="w-ferry" onClick={() => go('Withdraw')}><span className="dot" />{num(leaving)} ETH waiting for the next ferry</button>}
    {s.before === 'looking' ? <p className="w-old">Checking the previous vault for your money…</p>
      : s.before === 'found' ? <button className="w-old got" onClick={() => s.visit(true)}><span><b>{s.left > 0n ? `${num(Number(formatEther(s.left)))} ETH` : 'Your coins'}{s.left > 0n && s.leftCoins ? ' and some coins' : ''}</b> in the previous vault</span><em>Take it out</em></button>
      : s.before !== 'none' && total === 0 && <button className="w-old" onClick={() => s.visit(true)}>Had money here before today? Open the previous vault</button>}
    <div className="two">{!s.old && <button onClick={() => go('Deposit')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg>Deposit</button>}<button onClick={() => go('Withdraw')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>Withdraw</button></div>
  </div>
}

function Holdings({ notes, title }: { notes?: typeof store.notes; title?: string }) {
  const s = useStore(), n = notes ?? s.notes
  const rows = useMemo(() => { const m = new Map<string, bigint>(); for (const x of n) m.set(x.token.toLowerCase(), (m.get(x.token.toLowerCase()) ?? 0n) + x.amount); return [...m].filter(([t]) => t !== ETH.toLowerCase()) }, [n, s.v])
  return <div className="hold"><p className="bal"><small>{title ?? 'Shielded balance'}</small><b className="money">{amt(s.balance(ETH, n))} <i>ETH</i></b></p>
    {rows.length > 0 && <ul>{rows.map(([t, b]) => { const c = s.find(t); return <li key={t}><button className="row" onClick={() => { if (c) { store.coin = c; store.bump() } }}>{c ? <Pic c={c} /> : <span className="pic">?</span>}<span className="sym"><b>{c?.symbol ?? short(t)}</b><small className="money">{amt(b)}</small></span><span className="r"><b className="money">{c ? usd(Number(formatEther(b)) * c.priceUsd) : ''}</b></span></button></li> })}</ul>}</div>
}

const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d` }
/** The technical column: market numbers, who holds it, and every trade as it lands. */
type DockTab = 'pos' | 'trades' | 'holders' | 'act' | 'rec' | 'about'
/** Everything under the chart in one place: what you hold, who is trading it, who holds it, and the facts. */
/** `small` is the phone, where your own positions, activity and record live in the wallet instead. */
function Dock({ coin, go, small = false }: { coin: Coin; go: (t: (typeof TABS)[number]) => void; small?: boolean }) {
  const s = useStore(), [trades, setTrades] = useState<Trade[] | null>(null), [holders, setHolders] = useState<Holder[] | null>(null), seen = useRef(new Set<number>()), [, tick] = useState(0), [sel, setSel] = useState<DockTab | null>(null), [only, setOnly] = useState<'all' | 'big' | 'dev'>('all')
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
    void store.facts(coin.address)
    void t1(); void t2(); const a = setInterval(t1, 3000), b = setInterval(t2, 30000), c = setInterval(() => { if (!document.hidden) tick(x => x + 1) }, 5000)
    return () => { live = false; clearInterval(a); clearInterval(b); clearInterval(c) }
  }, [coin.address])
  const k = coin.quote.usd, supply = big(coin.supply), burned = big(coin.burned), stage = coin.graduation, top = (holders ?? []).reduce((a, h) => a + h.pct, 0)
  const vault = s.vaultAddrs, dev = coin.creator?.toLowerCase(), isDev = (t: Trade) => !!dev && t.sender.toLowerCase() === dev
  const usdOf = (t: Trade) => big(t.quoteAmount) * k
  const inWin = trades ?? []
  const bv = inWin.filter(t => t.isBuy).reduce((a, t) => a + usdOf(t), 0), sv = inWin.filter(t => !t.isBuy).reduce((a, t) => a + usdOf(t), 0), flow = bv + sv ? bv / (bv + sv) : .5
  // A trade counts as big when it is in the top tenth of recent sizes, and at least $50.
  const sizes = (trades ?? []).map(usdOf).sort((a, b) => b - a), bigAt = Math.max(50, sizes[Math.floor(sizes.length / 10)] ?? 50)
  const devHold = holders?.find(h => h.isCreator), devSells = (trades ?? []).filter(t => isDev(t) && !t.isBuy), devSold = devSells.reduce((a, t) => a + usdOf(t), 0)
  const shown = (trades ?? []).filter(t => only === 'all' || (only === 'big' ? usdOf(t) >= bigAt : isDev(t)))
  const fresh = (id: number) => { const n = !seen.current.has(id); seen.current.add(id); return n }
  const holds = s.notes.some(n => !same(n.token, ETH)), at: DockTab = sel ?? (holds && !small ? 'pos' : 'trades'), n = s.tickets.length + s.log.length
  const tabs: [DockTab, string, number?][] = [['pos', 'Positions', new Set(s.notes.filter(n => !same(n.token, ETH)).map(n => n.token.toLowerCase())).size], ['trades', 'Trades'], ['holders', 'Holders'], ['act', 'Activity', n], ['rec', 'Record'], ['about', 'About']], seen_ = small ? tabs.filter(([k]) => k === 'trades' || k === 'holders' || k === 'about') : tabs
  const glance = <dl className="kv"><div><dt>Market cap</dt><dd>{usd(coin.marketCapUsd)}</dd></div><div><dt>Volume 24h</dt><dd>{usd(coin.volume24hUsd)}</dd></div>
    <div><dt>Liquidity</dt><dd className={coin.liquidityUsd != null && coin.liquidityUsd < 2000 ? 'warn' : ''}>{coin.liquidityUsd != null ? usd(coin.liquidityUsd) : '…'}</dd></div><div><dt>Holders</dt><dd>{coin.holders != null ? coin.holders.toLocaleString() : '…'}</dd></div>
    <div><dt>Top 10 own</dt><dd className={top > 50 ? 'warn' : ''}>{holders?.length ? `${top.toFixed(1)}%` : '…'}</dd></div><div><dt>Dev holds</dt><dd>{holders ? devHold ? `${devHold.pct.toFixed(1)}%` : holders.length ? 'Not in top 10' : '…' : '…'}</dd></div>
    <div><dt>Dev sold</dt><dd className={devSold > 0 ? 'warn' : ''}>{trades ? devSold > 0 ? usd(devSold) : 'None seen' : '…'}</dd></div><div><dt>Burned</dt><dd>{supply ? `${((burned / supply) * 100).toFixed(1)}%` : '…'}</dd></div>
    <div><dt>Age</dt><dd>{coin.launchedAt ? ago(coin.launchedAt) : '…'}</dd></div><div><dt>Contract</dt><dd><Copy text={coin.address}>{short(coin.address)}</Copy></dd></div></dl>
  return <><section className="dock" aria-label="Details"><div className="dock-l"><div className="tabs" role="tablist">{seen_.map(([k, l, c]) => <button key={k} role="tab" className={k === 'about' ? 'narrow' : ''} aria-selected={at === k} onClick={() => setSel(k)}>{l}{c ? <i>{c}</i> : null}</button>)}
        {at === 'trades' && <span className="seg mini-seg" role="group" aria-label="Show trades">{(['all', 'big', 'dev'] as const).map(x => <button key={x} aria-pressed={only === x} onClick={() => setOnly(x)}>{x === 'all' ? 'All' : x === 'big' ? 'Big' : 'Dev'}</button>)}</span>}</div>
      <div className="dock-b" role="tabpanel">
        {at === 'trades' ? <div className="tape"><div className="flow" title={`${usd(bv)} bought, ${usd(sv)} sold in the last ${inWin.length} trades`}><i style={{ width: `${flow * 100}%` }} /></div><p className="flow-l"><span>{usd(bv)} bought</span><span>{usd(sv)} sold</span></p>
          {shown.length ? <ul>{shown.slice(0, 40).map(t => { const ours = vault.includes(t.sender.toLowerCase()), d = isDev(t), w = usdOf(t) >= bigAt; return <li key={t.id} className={[fresh(t.id) && seen.current.size > (trades?.length ?? 0) ? 'new' : '', w ? 'whale' : ''].join(' ')}>
            <span className={t.isBuy ? 'buy' : 'sell'}>{t.isBuy ? 'Buy' : 'Sell'}</span><b>{usd(usdOf(t))}</b><span className="tk">{num(big(t.tokenAmount))} {coin.symbol}</span><code>{ours ? <em>Sorien</em> : d ? <em className="dev">Dev</em> : short(t.sender)}</code><time>{ago(t.t)}</time></li> })}</ul> : <p className="empty">{trades ? only === 'dev' ? 'No dev trades in the last 100.' : only === 'big' ? 'No big trades lately.' : 'No trades yet.' : 'Loading'}</p>}</div>
        : at === 'holders' ? holders?.length ? <><div className="hbar">{holders.map(h => <i key={h.address} style={{ flexGrow: h.pct }} title={`${h.pct.toFixed(2)}%`} />)}<b style={{ flexGrow: Math.max(0, 100 - top) }} /></div>
          <ul className="hl two-up">{holders.slice(0, 10).map((h, i) => <li key={h.address}><span>{i + 1}</span><code>{short(h.address)}</code>{h.isCreator && <em>dev</em>}<b>{h.pct.toFixed(2)}%</b></li>)}</ul></> : <p className="empty">{holders ? 'No holder data.' : 'Loading'}</p>
        : at === 'about' ? glance : <Positions view={at} go={go} />}</div></div></section>
    <aside className="facts" aria-label={`About ${coin.symbol}`}>{stage && stage.stage !== 'graduated' && <div className="stage-bar"><p><span>Bonding curve</span><b>{(stage.progressBps / 100).toFixed(0)}%</b></p><i><em style={{ width: `${stage.progressBps / 100}%` }} /></i></div>}{glance}</aside></>
}

/** How your trading has gone, from what this device remembers. Nothing here is sent anywhere. */
function Record({ flex }: { flex: (f: Flex) => void }) {
  const s = useStore(), k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0
  const all = s.seed ? Object.entries(s.basis).map(([a, b]) => ({ a, b, c: s.find(a) ?? null })) : []
  const done = all.filter(x => (x.b.out ?? 0n) > 0n).map(x => ({ a: x.a, name: x.b.symbol ?? x.c?.symbol ?? short(x.a), eth: Number(x.b.realized) / 1e18, out: Number(x.b.out) / 1e18, pct: (Number(x.b.realized) / Number(x.b.out)) * 100 })).sort((x, y) => y.pct - x.pct)
  const open = all.filter(x => x.b.qty > 0n && x.c).reduce((t, x) => t + (Number(x.b.qty) * +x.c!.price - Number(x.b.cost)) / 1e18, 0)
  if (!done.length) return <p className="empty">{s.seed ? 'Your record starts with your first sell. It stays on this device.' : 'Sign in to see your record.'}</p>
  const made = done.reduce((t, x) => t + x.eth, 0), spent = done.reduce((t, x) => t + x.out, 0), pct = spent ? (made / spent) * 100 : 0, won = done.filter(x => x.eth > 0).length
  const cash = (n: number) => `${n >= 0 ? '+' : '−'}${k ? fiat(Math.abs(n) * k) : `${num(Math.abs(n))} ETH`}`, sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`
  return <div className="record">
    <dl><div className="rec-big"><dt>Made from selling</dt><dd className={`money ${made >= 0 ? 'upc' : 'down'}`}>{cash(made)}</dd></div>
      <div><dt>On what you put in</dt><dd className={pct >= 0 ? 'upc' : 'down'}>{sign(pct)}</dd></div>
      <div><dt>Coins sold in profit</dt><dd>{won} of {done.length}</dd></div>
      <div><dt>Still open</dt><dd className={`money ${open >= 0 ? 'upc' : 'down'}`}>{cash(open)}</dd></div></dl>
    <ul className="acts">{(done.length > 1 ? [['Best', done[0]], ['Worst', done[done.length - 1]]] as const : [['Only one so far', done[0]]] as const).map(([l, x]) => <li key={l}><span>{l}, {x.name} <b className={x.pct >= 0 ? 'upc' : 'down'}>{sign(x.pct)}</b></span></li>)}</ul>
    <div className="rec-foot"><button className="mini" onClick={() => flex({ symbol: 'All my trades', pct })}>Flex</button><p>Network costs are already taken off. This stays on this device, so another device starts its own.</p></div></div>
}

function Positions({ go, view: tabv }: { go: (t: (typeof TABS)[number]) => void; view: 'pos' | 'act' | 'rec' }) {
  const s = useStore(), [flex, setFlex] = useState<Flex | null>(null)
  const gain = (c: Coin) => { const e = s.entry(c.address); return e ? (+c.price / e - 1) * 100 : null }
  const sold = s.seed ? Object.entries(s.basis).filter(([, b]) => b.qty === 0n && (b.out ?? 0n) > 0n && b.symbol).slice(-3).map(([k, b]) => ({ k, symbol: b.symbol!, pct: (Number(b.realized) / Number(b.out)) * 100 })) : []
  const rows = useMemo(() => { const m = new Map<string, bigint>(); for (const x of s.notes) m.set(x.token.toLowerCase(), (m.get(x.token.toLowerCase()) ?? 0n) + x.amount); return [...m].filter(([t]) => t !== ETH.toLowerCase()) }, [s.notes, s.v])
  const acts = [...s.tickets.map(x => ({ at: 0, text: `${x.size} ETH to ${short(x.to)}`, tag: x.state === 'waiting' ? 'On the ferry' : 'Withdrawn' })), ...s.log.slice(0, 12).map(l => ({ at: l.at, text: l.text, tag: new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))]
  return <div className="positions">
    {tabv === 'rec' ? <Record flex={setFlex} /> : tabv === 'pos' ? rows.length ? <table><thead><tr><th>Coin</th><th>Amount</th><th>Value</th><th>24h</th><th /></tr></thead><tbody>{rows.map(([t, b]) => { const c = s.find(t); return <tr key={t}>
        <td><span className="who">{c ? <Pic c={c} /> : <span className="pic">?</span>}<b>{c?.symbol ?? short(t)}</b></span></td><td className="money">{amt(b)}</td><td className="money">{c ? usd(Number(formatEther(b)) * c.priceUsd) : '…'}</td><td>{c && <Chg v={c.change24hPct} />}</td>
        <td><button className="mini" onClick={() => { if (c) { store.coin = c; store.bump(); go('Trade') } }}>Trade</button>{c && gain(c) != null && <button className="mini" onClick={() => setFlex({ symbol: c.symbol, pct: gain(c)! })}>Flex</button>}</td></tr> })}</tbody></table>
      : <p className="empty">{s.seed && !s.synced ? 'Reading your balance' : s.seed ? 'No coins yet. What you buy shows up here.' : 'Sign in to see your positions.'}</p>
      : acts.length ? <ul className="acts">{acts.map((x, k) => <li key={k}><span>{x.text}</span><small>{x.tag}</small></li>)}</ul> : <p className="empty">Nothing yet. Trades, withdrawals and agent moves show up here.</p>}
    {tabv === 'pos' && sold.length > 0 && <ul className="acts">{sold.map(x => <li key={x.k}><span>Sold all {x.symbol}, {x.pct >= 0 ? 'up' : 'down'} {Math.abs(x.pct).toFixed(1)}%</span><button className="mini" onClick={() => setFlex({ symbol: x.symbol, pct: x.pct })}>Flex</button></li>)}</ul>}
    {flex && <FlexCard flex={flex} close={() => setFlex(null)} />}
  </div>
}

const EthMark = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2 5.500 12.300 12 16.100l6.500-3.800zM5.500 13.800 12 22l6.500-8.200L12 17.600z" /></svg>
/** The fixed amounts, as coins that grow with what they are worth. */
function Coins3({ sizes, at, pick }: { sizes: string[]; at: string; pick: (x: string) => void }) {
  const s = useStore(), k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0
  return <div className={sizes.length > 5 ? 'discs many' : 'discs'} role="group" aria-label="Amount">{sizes.map((x, i) => <button key={x} aria-pressed={x === at} onClick={() => pick(x)}><i style={{ '--d': `${2.5 + i * (sizes.length > 5 ? .22 : .75)}rem` } as React.CSSProperties} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2 5.500 12.300 12 16.100l6.500-3.800zM5.500 13.800 12 22l6.500-8.200L12 17.600z" /></svg></i><b>{x}</b><small>{x === 'All' ? 'everything' : k ? fiat(Number(x) * k) : 'ETH'}</small></button>)}</div>
}
/** The address as a picture a phone can scan: round dots, with our mark in the middle. */
function Qr({ text }: { text: string }) {
  const d = useMemo(() => { const q = qrcode(0, 'Q'); q.addData(text); q.make(); const n = q.getModuleCount(), out: string[] = [], eye = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7), mid = (r: number, c: number) => Math.hypot(r - (n - 1) / 2, c - (n - 1) / 2) < 3.6
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c) && !eye(r, c) && !mid(r, c)) out.push(`M${c + .5} ${r + .06}a.44 .44 0 1 1-.001 0`)
    return { n, dots: out.join('') } }, [text])
  const { n, dots } = d
  return <svg className="qr" viewBox={`-1 -1 ${n + 2} ${n + 2}`} role="img" aria-label="QR code of the deposit address"><path d={dots} />{[[0, 0], [n - 7, 0], [0, n - 7]].map(([x, y]) => <g key={`${x}${y}`}><rect x={x + .5} y={y + .5} width="6" height="6" rx="1.900" fill="none" stroke="currentColor" /><rect x={x + 2} y={y + 2} width="3" height="3" rx="1" /></g>)}<g transform={`translate(${n / 2 - 2.9} ${n / 2 - 2.9})`}><Seal s={5.8} /></g></svg>
}

/** Splits an amount into the fixed pieces the vault takes, biggest first. */
const pieces = (total: bigint) => { const out: string[] = []; let left = total; for (const x of [...SIZES].reverse()) while (left >= toWei(x) && toWei(x) > 0n && out.length < 200) { out.push(x); left -= toWei(x) } return out }
const listOf = (xs: string[]) => { const n = new Map<string, number>(); for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1); const w = [...n].map(([x, k]) => (k > 1 ? `${k} × ${x}` : x)); return w.length > 1 ? `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` : w[0] ?? '' }
const MOST = 10
function Deposit() {
  const s = useStore(), k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0, [unit, setUnit] = useState<'usd' | 'eth'>(k ? 'usd' : 'eth'), [v, setV] = useState(() => (k ? String(Math.round(Number(SIZES[1] ?? SIZES[0]) * k)) : SIZES[1] ?? SIZES[0])), [box, setBox] = useState(() => store.readyBox()), [tx, setTx] = useState(''), [back, setBack] = useState(''), [done, setDone] = useState(''), [held, hold] = useState(''), a = useAction(), going = useRef(false)
  useEffect(() => { if (!s.synced || done) return; let live = true; const f = () => { if (!going.current) void store.box().then(b => live && !going.current && setBox(b)).catch(() => {}) }; f(); const t = setInterval(f, 3000); return () => { live = false; clearInterval(t) } }, [s.synced, done])
  // The vault only takes steps of its smallest piece. The step is chosen when they type and then stays put, so a moving price can't change what they were told to send.
  const unitWei = toWei(SIZES[0]), read = (v: string, u: 'usd' | 'eth') => (u === 'usd' ? (k ? toWei((Number(v.replace(',', '.')) / k || 0).toFixed(8)) : 0n) : toWei(v)), near = (t: bigint) => (t > 0n ? ((t + unitWei / 2n) / unitWei || 1n) * unitWei : 0n)
  const [w, setW] = useState(() => near(read(v, unit))), typed = read(v, unit), low = (typed / unitWei) * unitWei, usdOf = (x: bigint) => Number(formatEther(x)) * k, off = typed > 0n && (unit === 'usd' ? Math.abs(usdOf(w) - Number(v.replace(',', '.'))) >= .5 : typed !== w)
  const type = (x: string) => { setV(x); setW(near(read(x, unit))) }, parts = pieces(w), many = parts.length > MOST, size = formatEther(w)
  const fee = s.info?.fees.enter ?? 0n, need = w + (fee + fee / 4n) * BigInt(parts.length), room = s.info ? s.info.cap - s.info.exposure : 0n, got = box?.balance ?? 0n
  const fits = useMemo(() => { const out: string[] = []; if (!s.info) return out; let left = got, sum = 0n; for (const x of [...SIZES].reverse()) while (left >= toWei(x) + fee && sum + toWei(x) <= room && out.length < 40) { out.push(x); left -= toWei(x) + fee; sum += toWei(x) } return out }, [got, fee, room]), fitSum = fits.reduce((t, x) => t + toWei(x), 0n), enough = fits.length > 0 && (!!box?.rest || (w > 0n && fitSum >= w)) // the rest of a payment that was cut short goes in without asking again
  const bring = async (xs: string[]) => { if (!box || going.current || !xs.length) return; going.current = true; hold(''); const sum = formatEther(xs.reduce((t, x) => t + toWei(x), 0n)); try { await store.enter(box.i, xs.map(toWei), tx || undefined); setDone(sum) } catch (e) { hold((e as Error).message) } finally { going.current = false } }
  // Once the ETH lands it goes straight in. If they sent more than they typed, all of it that fits goes in.
  useEffect(() => { if (enough && !held && !s.step && !done) void bring(fits) }, [enough, fits, held, s.step, done])
  if (done) return <div className="stack money-in"><div className="landed"><Seal s={120} /><h2>{done} ETH is in.</h2><p>It's in your private balance, ready to trade.</p></div><button className="go" onClick={() => tab('Trade')}>Start trading</button><button className="quiet" onClick={() => { setDone(''); setBox(null) }}>Deposit again</button></div>
  const step = s.step && enough ? 1 : 0, exact = Number(formatEther(need)).toFixed(6)
  const swapUnit = (u: 'usd' | 'eth') => { if (u === unit) return; setUnit(u); setV(w ? (u === 'usd' ? usdOf(w).toFixed(2) : size) : '') }
  return <div className="stack money-in"><div className="ptop-row"><Top>Deposit</Top>{k > 0 && <div className="seg unit" role="group" aria-label="Type in"><button aria-pressed={unit === 'usd'} onClick={() => swapUnit('usd')}>$</button><button aria-pressed={unit === 'eth'} onClick={() => swapUnit('eth')}>ETH</button></div>}</div>
    <label className="howmuch"><span>{unit === 'usd' && <small>$</small>}<input inputMode="decimal" value={v} placeholder="0" aria-label={unit === 'usd' ? 'Dollars to deposit' : 'ETH to deposit'} style={{ width: `${Math.max(1, v.length) * .61 + .12}em` }} onChange={e => type(e.target.value.replace(/[^\d.,]/g, '').slice(0, 9))} /></span>
      <em>{w === 0n ? 'Type how much' : off ? '' : unit === 'usd' ? `${size} ETH` : k ? fiat(usdOf(w)) : `${size} ETH`}</em></label>
    {off && w > 0n && !many && <div className="nearest"><p>The vault takes steps of {SIZES[0]} ETH. Closest to yours:</p><div role="group" aria-label="Closest amounts">{(low > 0n ? [low, low + unitWei] : [unitWei]).map(x => <button key={String(x)} aria-pressed={x === w} onClick={() => setW(x)}><b>{k ? fiat(usdOf(x)) : `${formatEther(x)} ETH`}</b>{k > 0 && <small>{formatEther(x)} ETH</small>}</button>)}</div></div>}
    {w > 0n && !many && <div className="pieces"><div aria-hidden="true">{parts.map((x, i) => <i key={i} style={{ '--d': `${2.3 + Math.max(0, SIZES.indexOf(x)) * (SIZES.length > 4 ? .3 : .85)}rem`, zIndex: 20 - i } as React.CSSProperties}><EthMark /></i>)}</div>
      <p>{parts.length > 1 ? `Goes in as ${listOf(parts)}, the same pieces everyone uses.` : 'One of the sizes everyone uses, so it blends in.'}</p></div>}
    {many ? <p className="note bad">That’s a lot for one go. The most is {formatEther(toWei(SIZES[SIZES.length - 1]) * BigInt(MOST))} ETH at a time.</p> : w === 0n && got === 0n ? null : s.info && room < w ? <p className="note bad">The vault has room for {amt(room > 0n ? room : 0n)} ETH right now. It opens up as people withdraw.</p> : <>
      <div className={box ? 'pass' : 'pass wait'}><div className="pass-top"><small>Send exactly</small><Tap text={exact} className="exact"><b>{exact}</b> ETH{k > 0 && <u>{fiat(Number(exact) * k)} with the network fee</u>}</Tap></div>
        <div className="pass-qr">{box ? <Qr text={box.address} /> : <i />}</div>
        {box ? <Tap text={box.address} className="pass-addr"><code>{box.address.slice(2).match(/.{1,4}/g)!.map((x, i, l) => <span key={i} className={i === 0 || i === l.length - 1 ? 'k' : ''}>{i === 0 ? '0x' : ''}{x}</span>)}</code></Tap> : <p className="pass-addr">Getting your address</p>}</div>
      <div className="rail3" data-at={step}><span>{got > 0n && !enough ? `${amt(got)} ETH arrived` : enough ? 'Arrived' : 'Waiting for your ETH'}</span><i /><span>{step ? s.step : 'Into the vault'}</span></div>
      {got > 0n && !enough && need > got && <p className="note">{num(Number(formatEther(need - got)))} ETH more and {size} goes in.{fits.length ? <> <button className="quiet" onClick={() => void bring(fits)}>Bring in {formatEther(fitSum)} instead</button></> : null}</p>}
      {held && <><p className="note bad" role="alert">{held}</p>{/hash/i.test(held) && <label className="field"><span>Transaction hash</span><span className="in"><input value={tx} onChange={e => setTx(e.target.value.trim())} placeholder="0x…" /></span></label>}<button className="go" disabled={!!s.step} onClick={() => void bring(fits)}>Try again</button></>}
      <p className="note fine">Robinhood Chain only. The address works once, and people can see which wallet paid it. Sorien is an unaudited alpha, so start small.{s.bags.length > 1 ? ' Fund your other accounts with Move ETH, so they stay apart.' : ''}</p>
      {got > 0n && !s.step && (!enough || held) && <details><summary>Take it back instead</summary><label className="field"><span>Send it to</span><span className="in"><input value={back} onChange={e => setBack(e.target.value.trim())} placeholder="0x…" /></span></label><button disabled={!isAddress(back)} onClick={() => a.go(() => store.refund(box!.i, back as Hex), 'Sent back.')}>Take back {amt(got)} ETH</button></details>}{a.say}</>}
  </div>
}
/** The name of a panel, with the way back to trading. */
const Top = ({ children }: { children: ReactNode }) => <div className="ptop"><button className="backto" aria-label="Back to trading" title="Back to trading" onClick={() => tab('Trade')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button><h2>{children}</h2></div>
/** Anything worth copying, copied by tapping it. */
function Tap({ text, className, children }: { text: string; className: string; children: ReactNode }) {
  const [ok, set] = useState(false)
  return <button className={`tap ${className}${ok ? ' ok' : ''}`} onClick={() => { void copy(text); set(true); setTimeout(() => set(false), 1400) }}><span>{children}</span><em>{ok ? 'Copied' : 'Copy'}</em></button>
}

function Withdraw() {
  // The previous vault is only for leaving, so any amount goes, and it goes at once.
  const s = useStore(), k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0, [size, setSize] = useState(store.old ? 'All' : SIZES[1] ?? SIZES[0]), [to, setTo] = useState(''), [ferry, setFerry] = useState(!store.old), a = useAction(), [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  const all = !ferry && size === 'All', rest = s.balance(ETH) - (s.info?.fees.trade ?? 0n), w = all ? (rest > 0n ? rest : 0n) : toWei(size || '0'), shown = all ? String(Math.floor(Number(formatEther(w)) * 1e6) / 1e6) : size, ok = isAddress(to), t = trace({ ferry, size: w, to, reused: s.tickets.some(x => same(x.to, to || '0x')) }), fee = ferry ? s.info?.fees.ride ?? 0n : s.info?.fees.trade ?? 0n
  const min = Number(s.info?.minRiders ?? 3n), on = s.info?.waiting[String(w)] ?? 0, left = Math.max(0, (s.info?.nextFerry ?? 0) - Date.now()), clock = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`, broke = w === 0n || w + fee > s.balance(ETH), slow = !ferry && s.info?.flowRoom != null && w > s.info.flowRoom
  return <div className="stack money-out"><Top>Withdraw</Top>{s.old ? <><label className="howmuch"><span><input inputMode="decimal" value={shown} placeholder="0" aria-label="ETH to withdraw" style={{ width: `${Math.max(1, shown.length) * .61 + .12}em` }} onChange={e => setSize(e.target.value.replace(',', '.').replace(/[^\d.]/g, '').slice(0, 12))} /></span><em>{k ? `ETH, about ${fiat(Number(shown || 0) * k)}` : 'ETH'}</em></label>
      <div className="anyw"><button aria-pressed={all} onClick={() => setSize('All')}>All of it</button><button aria-pressed={false} onClick={() => setSize(String(Math.floor(Number(formatEther(rest > 0n ? rest : 0n)) / 2 * 1e6) / 1e6))}>Half</button></div></>
      : <Coins3 sizes={ferry ? SIZES : [...SIZES, 'All']} at={size} pick={setSize} />}
    <label className="field"><span>To this wallet</span><span className="in"><input value={to} onChange={e => setTo(e.target.value.trim())} placeholder="0x… a new one is best" aria-invalid={!!to && !ok} /></span></label>
    {!s.old && <div className="ways" role="group" aria-label="How">
      <button aria-pressed={ferry} onClick={() => { setFerry(true); if (size === 'All') setSize(SIZES[1] ?? SIZES[0]) }}><b>With others</b><small>{on >= min ? `Leaves in ${clock}` : `Leaves when ${min} are on`}</small>
        <svg className="boat" viewBox="12 10 136 52" aria-hidden="true">{Array.from({ length: Math.max(min, Math.min(on, 6)) }, (_, i, n = Math.max(min, Math.min(on, 6))) => <circle key={i} cx={80 + (i - (n - 1) / 2) * 21} cy="25" r="8" className={i < on ? 'in' : ''} />)}<path className="hull" d="M28 33h104l-12 17a8 8 0 0 1-6.500 3.400H46.500A8 8 0 0 1 40 50z" /><path className="sea" d="M-20 54q10-6 20 0t20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0v12H-20z" /></svg></button>
      <button aria-pressed={!ferry} onClick={() => setFerry(false)}><b>Right now</b><small>Leaves alone</small>
        <svg className="boat" viewBox="12 10 136 52" aria-hidden="true"><circle cx="78" cy="25" r="8" className="in" /><path className="hull" d="M56 33h48l-8 14a8 8 0 0 1-7 4H71a8 8 0 0 1-7-4z" /><path className="wind" d="M14 24h26M22 34h20M8 44h30" /><path className="sea" d="M-20 54q10-6 20 0t20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0 20 0v12H-20z" /></svg></button></div>}
    <div className="hide3" data-l={Math.min(2, t.bad)}><span aria-hidden="true"><i /><i /><i /></span><p><b>{t.level}</b><small>{(t.why.find(x => x.bad) ?? t.why[0])?.text}</small></p></div>
    {slow && <p className="note">Up to {amt(s.info!.flowRoom!)} ETH can leave the vault right now. It refills over the hour.</p>}
    <button className="go" disabled={!!s.step || !ok || broke || slow} onClick={() => a.go(() => all ? store.withdrawAll(to as Hex) : store.withdraw(w, to as Hex, ferry), ferry ? 'You are on board. It leaves with the next full ferry.' : 'Sent.')}>{s.step ? <Busy k="send">{ferry ? 'Boarding' : 'Withdrawing'}</Busy> : (w === 0n && s.old ? (rest > 0n ? 'Type an amount' : 'Nothing left here') : broke ? 'Not enough, counting the network fee' : !ok ? 'Add a wallet address' : all ? `Withdraw about ${amt(w)} ETH` : `Withdraw ${size} ETH`)}</button>{a.say}
    {s.tickets.length > 0 && <ul className="tickets">{s.tickets.map(x => <li key={x.id}><span>{x.size} ETH to {short(x.to)}</span><b>{x.state === 'waiting' ? 'On board' : 'Left'}</b></li>)}</ul>}
  </div>
}

function Agent() {
  const s = useStore(), a = useAction(), [m, setM] = useState('0.2'), w = toWei(m), r = s.rules, coin = s.coin
  const [f, setF] = useState({ dip: '15', spend: '0.05', times: '3', profit: '2', stop: '40' })
  const n = (k: keyof typeof f) => Number(f[k]), set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const valid = n('dip') > 0 && n('dip') < 95 && toWei(f.spend) >= 10n ** 16n && n('times') >= 1 && n('profit') > 1 && n('stop') > 0 && n('stop') < 100
  const start = async () => { if (!coin) return; if (isFake(coin)) throw new Error(FAKE); const ref = await store.price(coin.address); store.setRules({ coin: coin.address, symbol: coin.symbol, dip: n('dip'), spend: f.spend, times: Math.floor(n('times')), profit: n('profit'), stop: n('stop'), ref, bought: 0, entries: [], on: true } as Rules) }
  // Locked while it is rebuilt. Anyone who already has something in the pocket can still see it, stop it and take it back.
  if (!s.pocket.length && !r) return <div className="stack locked"><Top>Agent</Top><div className="behind" aria-hidden="true"><svg viewBox="0 0 120 120"><circle cx="60" cy="13" r="6" /><path d="M57 18h6v11h-6z" /><rect x="22" y="28" width="76" height="60" rx="24" /><path className="legs" d="M36 92h48a16 16 0 0 1 16 16v12H20v-12a16 16 0 0 1 16-16z" /><circle className="eye" cx="45" cy="57" r="8" /><circle className="eye" cx="75" cy="57" r="8" /></svg><i /><span><svg viewBox="0 0 24 24"><path d="M7 11V8a5 5 0 0 1 10 0v3" /><rect x="4.500" y="11" width="15" height="10" rx="3" /></svg></span></div><h3>Locked for now</h3><p>We’re rebuilding the agent so it’s worth handing the wheel to. It comes back when it is.</p></div>
  return <div className="stack"><Top>Agent</Top><p>The agent is locked while we rebuild it. What you already have in it keeps working, and you can take it back any time.</p>
    <Holdings notes={s.pocket} title="in the pocket" />
    <label className="field"><span>Move ETH</span><span className="in"><input inputMode="decimal" value={m} onChange={e => setM(e.target.value)} /><b>ETH</b></span></label>
    <div className="two"><button disabled={!!s.step || !w} onClick={() => a.go(() => store.move(false, w), 'Back in your balance.')}>Back to me</button></div>
    {r ? <div className="rules"><p><b>{r.on ? 'Watching' : 'Stopped on'} {r.symbol}.</b> Buys {r.spend} ETH on each {r.dip}% dip, up to {r.times} times ({r.bought} so far). Sells at {r.profit}x, or if it falls {r.stop}%.</p><div className="two"><button onClick={() => store.setRules({ ...r, on: !r.on })}>{r.on ? 'Stop' : 'Start again'}</button><button onClick={() => store.setRules(null)}>Change the plan</button></div></div>
      : null}
    <p className="note">It runs while this tab is open. It can still lose the pocket on bad trades.</p>{a.say}
    {s.log.length > 0 && <ul className="tickets">{s.log.slice(0, 8).map(l => <li key={l.at}><span>{l.text}</span><time>{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></li>)}</ul>}
  </div>
}

/** Which of your accounts is open. Every one hangs off the same passkey, and only this device knows they belong together. */
function Switcher({ go }: { go: (t: (typeof TABS)[number]) => void }) {
  const s = useStore(), [open, setOpen] = useState(false), [name, setName] = useState<string | null>(null), a = useAction(), box = useRef<HTMLDivElement>(null)
  const k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0, show = (e: number) => (k ? fiat(e * k) : `${num(e)} ETH`), total = s.bags.reduce((t, b) => t + s.worth(b.n), 0)
  useEffect(() => {
    if (!open) return; setName(null); a.clear()
    const f = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) { e.stopPropagation(); setOpen(false) } }
    addEventListener('pointerdown', f); addEventListener('keydown', f, true); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f, true) }
  }, [open])
  const add = () => { void a.go(async () => { store.addBag(name ?? ''); setOpen(false) }, '') }
  return <div className="bags" ref={box}>
    <button className="bagnow" aria-expanded={open} aria-haspopup="true" aria-label={`Account: ${s.bagName(s.bag)}. Switch account`} onClick={() => setOpen(!open)}><i data-n={s.bag % 5} aria-hidden="true" /><b>{s.bagName(s.bag)}</b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>
    {open && <div className="baglist" role="group" aria-label="Your accounts">
      <ul>{s.bags.map(b => { const r = s.running(b.n), on = [r.plans > 0 && (r.plans > 1 ? `${r.plans} exit plans on` : 'Exit plan on'), r.quiet && 'Quiet order on', r.agent && 'Agent on'].filter(Boolean).join(', '); return <li key={b.n}><button aria-current={b.n === s.bag || undefined} onClick={() => { store.useBag(b.n); setOpen(false) }}><i data-n={b.n % 5} aria-hidden="true" /><span><b>{b.name}</b>{on && <small>{on}</small>}</span><em className="money">{s.synced ? show(s.worth(b.n)) : '…'}</em></button></li> })}</ul>
      {s.bags.length > 1 && <p className="bagsum"><span>All accounts</span><span className="money">{s.synced ? show(total) : '…'}</span></p>}
      {name === null ? <div className="bagdo"><button onClick={() => setName('')}>New account</button><button onClick={() => { setOpen(false); go('Account') }}>{s.bags.length > 1 ? 'Move ETH' : 'Manage'}</button></div>
        : <form className="bagnew" onSubmit={e => { e.preventDefault(); add() }}><input autoFocus maxLength={20} value={name} onChange={e => setName(e.target.value)} placeholder="Name it, like Long term" aria-label="Account name" /><button type="submit">Add</button></form>}{a.say}
    </div>}
  </div>
}
/** Names, moving ETH between your own accounts, and taking an empty one off the list. */
const DO: Record<string, ReactNode> = { move: <path d="M4 9h13l-4-4M20 15H7l4 4" />, send: <path d="M20 4 3 11l7 3 3 7z" />, gift: <path d="M4 10h16v10H4zM3 6.500h18V10H3zM12 6.500V20M12 6.500C9 6.500 7.500 5.500 7.500 4S11 2.500 12 6.500c1-4 4.500-4 4.500-2.500S15 6.500 12 6.500" />, recv: <path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" />, new: <path d="M12 5v14M5 12h14" /> }
/** One account as a glass card. The ribs come from the account's own key, so every account looks different and looks the same on every device. */
function Card({ n, name, bal, front, more, children }: { n: number; name: string; bal: string; front?: boolean; more?: ReactNode; children?: ReactNode }) {
  const s = useStore(), ribs = useMemo(() => store.face(n), [n, s.seed])
  const inner = <><span className="rb" aria-hidden="true">{ribs.map((x, i) => <i key={i} style={{ opacity: .1 + (x >> 4) / 20, flex: .5 + (x & 15) / 11 }} />)}</span><span className="ac-t"><Seal s={26} /><b>{name}</b>{more ?? <em className="money">{bal}</em>}</span>{children}</>
  return front ? <div className="ac front" data-n={n % 5}>{inner}</div> : <button className="ac" data-n={n % 5} aria-label={`Switch to ${name}`} onClick={() => store.useBag(n)}>{inner}</button>
}
/** Opens the account page straight on one of its tools. */
let first = ''
function Account() {
  const s = useStore(), a = useAction(), [act, setAct] = useState(() => { const x = first; first = ''; return x }), [sure, setSure] = useState(false), others = s.bags.filter(b => b.n !== s.bag), me = s.bagName(s.bag)
  const [name, setName] = useState(me), [fresh, setFresh] = useState(''), [to, setTo] = useState(''), [v, setV] = useState(''), [pickTo, setPickTo] = useState(others[0]?.n ?? 0), dest = others.some(b => b.n === pickTo) ? pickTo : others[0]?.n, [ok, setOk] = useState(false)
  const k = s.coins.find(c => c.quote?.usd)?.quote.usd ?? 0, show = (e: number) => (k ? fiat(e * k) : `${num(e)} ETH`), bal = (n: number) => (s.synced ? show(s.worth(n)) : '…'), w = toWei(v), fee = s.info?.fees.trade ?? 0n, short_ = w > s.balance(ETH) - fee, total = s.bags.reduce((t, b) => t + s.worth(b.n), 0), mine = bal(s.bag)
  const go = (x: string) => { a.clear(); setV(''); setAct(act === x ? '' : x) }
  const amount = (label: string) => <label className="field"><span>{label}, plus {num(Number(formatEther(fee)))} ETH network fee</span><span className="in"><input inputMode="decimal" value={v} placeholder="0.05" onChange={e => setV(e.target.value)} /><b>ETH</b></span></label>
  return <div className="stack az"><Top>Account</Top>
    <div className="wall">{others.map(b => <Card key={b.n} n={b.n} name={b.name} bal={bal(b.n)} />)}
      <Card n={s.bag} name={me} bal={mine} front more={<button aria-expanded={act === 'name'} onClick={() => { setName(me); go('name') }}>Rename</button>}>
        <p className="money" style={{ fontSize: `${Math.min(3.1, 27 / Math.max(mine.length, 5))}rem` }}>{mine}</p><button className="ac-a" onClick={() => { void copy(s.sorienAddress); setOk(true); setTimeout(() => setOk(false), 1400) }}>{ok ? 'Address copied' : `${s.sorienAddress.slice(0, 13)}…${s.sorienAddress.slice(-4)}`}</button></Card></div>
    <div className="tls">{([['move', 'Move'], ['send', 'Send'], ['gift', 'Gift'], ['recv', 'Receive'], ['new', 'New']] as const).map(([x, l]) => <button key={x} aria-expanded={act === x} onClick={() => go(x)}><i><svg viewBox="0 0 24 24" aria-hidden="true">{DO[x]}</svg></i>{l}</button>)}</div>
    {act && <div className="a-do" key={act}>
      {act === 'name' && <form onSubmit={e => { e.preventDefault(); store.nameBag(s.bag, name); setAct('') }}><label className="field"><span>Name, only on this device</span><span className="in"><input autoFocus maxLength={20} value={name} onChange={e => setName(e.target.value)} /></span></label><button className="go" type="submit" disabled={!name.trim() || name.trim() === me}>Save name</button>
        {s.bag > 0 && <button type="button" className="quiet" onClick={() => a.go(() => store.dropBag(s.bag), '')}>Take {me} off the list</button>}</form>}
      {act === 'move' && (others.length ? <><div className="chips picks" role="group" aria-label="Move to">{others.map(b => <button key={b.n} aria-pressed={b.n === dest} onClick={() => setPickTo(b.n)}><i data-n={b.n % 5} aria-hidden="true" />{b.name}</button>)}</div>{amount('Amount')}
        <button className="go" disabled={!!s.step || !w || short_ || dest == null} onClick={() => a.go(() => store.moveTo(dest!, w), `Moved to ${s.bagName(dest!)}.`)}>{s.step ? <Busy k="send">Moving</Busy> : w && short_ ? 'Not enough ETH' : `Move to ${s.bagName(dest!)}`}</button><p className="note">It travels as a private send, so the chain doesn't show that both accounts are yours.</p></>
        : <><p className="note">You need a second account to move ETH into.</p><button className="go" onClick={() => go('new')}>Add an account</button></>)}
      {act === 'send' && <><label className="field"><span>Their Sorien address</span><span className="in"><input value={to} onChange={e => setTo(e.target.value.trim())} placeholder="sorien2…" /></span></label>{amount('Amount')}
        <button className="go" disabled={!!s.step || !w || !to || short_} onClick={() => a.go(() => store.sendTo(to, w), 'Sent.')}>{s.step ? <Busy k="send">Sending</Busy> : w && short_ ? 'Not enough ETH' : 'Send privately'}</button><p className="note">Neither of you, nor the amount, shows on chain.</p></>}
      {act === 'gift' && <GiftBox />}
      {act === 'recv' && <><p className="note">Share this to get paid privately by anyone on Sorien.</p><button className="go" onClick={() => { void copy(s.sorienAddress); setOk(true); setTimeout(() => setOk(false), 1400) }}>{ok ? 'Copied' : 'Copy my Sorien address'}</button><button className="quiet" onClick={() => tab('Deposit')}>Coming from a normal wallet? Deposit</button></>}
      {act === 'new' && <form onSubmit={e => { e.preventDefault(); void a.go(async () => { store.addBag(fresh) }, '') }}><label className="field"><span>Name it</span><span className="in"><input autoFocus maxLength={20} value={fresh} placeholder="Long term" onChange={e => setFresh(e.target.value)} /></span></label><button className="go" type="submit">Add account</button><p className="note">It gets its own balance, record and orders, behind this same passkey.</p></form>}
      {a.say}</div>}
    {s.bags.length > 1 && <p className="tot"><span>All {s.bags.length} together</span><b className="money">{s.synced ? show(total) : '…'}</b></p>}
    <div className="a-rows"><button onClick={() => store.lock()}><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z" /></svg></i><span><b>Lock now</b><small>Your passkey opens it again</small></span></button>
      <button className={sure ? 'sure' : ''} onClick={() => (sure ? store.forget() : setSure(true))}><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4H6v16h8M11 12h10m-4-4 4 4-4 4" /></svg></i><span><b>{sure ? 'Tap again to forget it here' : 'Forget this device'}</b><small>Clears the names and records kept here. Your balance stays.</small></span></button></div>
  </div>
}


/** ETH in a link. You pick an amount, and whoever opens the link first has it. */
const GIFTS = ['0.005', '0.01', '0.02', '0.05']
function GiftBox() {
  const s = useStore(), a = useAction(), [v, setV] = useState('0.005'), [made, setMade] = useState<Gift | null>(null), [ok, setOk] = useState(-1), [sure, setSure] = useState(-1), w = toWei(v), cost = w + s.giftFee + (s.info?.fees.trade ?? 0n), poor = s.synced && cost > s.balance(ETH), tiny = w > 0n && w < parseEther('0.001')
  const eth = (x: string) => `${num(Number(formatEther(BigInt(x))))} ETH`, words = (g: Gift) => `I left you ${eth(g.amount)} on Sorien. Whoever opens this first gets it.`
  const take = (g: Gift) => { void copy(s.giftUrl(g)); setOk(g.i); setTimeout(() => setOk(-1), 1600) }, share = (g: Gift) => navigator.share?.({ text: words(g), url: s.giftUrl(g) }).catch(() => {})
  const list = s.gifts.filter(g => g !== made && g.state !== 'back' && g.amount !== '0')
  return <div className="gifts">
    {made ? <div className="gmade"><img src={hat} alt="" /><h3>{eth(made.amount)} is under the hat.</h3><p>This link is the money. Whoever opens it first gets it, so send it in a private chat.</p>
      <button className="go" onClick={() => take(made)}>{ok === made.i ? 'Copied' : 'Copy the link'}</button>{'share' in navigator && <button className="go alt" onClick={() => void share(made)}>Share it</button>}<button className="quiet" onClick={() => setMade(null)}>Make another</button></div>
      : <><div className="chips" role="group" aria-label="Amount">{GIFTS.map(x => <button key={x} aria-pressed={v === x} onClick={() => setV(x)}>{x}</button>)}</div>
        <label className="field"><span>They get</span><span className="in"><input inputMode="decimal" value={v} onChange={e => setV(e.target.value)} /><b>ETH</b></span></label>
        <button className="go" disabled={!!s.step || !w || poor || tiny || !s.synced} onClick={() => a.go(async () => setMade(await store.makeGift(w)), '')}>{s.step ? <Busy k="send">Making the link</Busy> : tiny ? 'At least 0.001 ETH' : w && poor ? 'Not enough ETH' : 'Make the link'}</button>
        <p className="note">They open it with their face or fingerprint and can trade straight away. You pay {num(Number(formatEther(cost)))} ETH in all, and that covers their fee for opening it.</p></>}
    {a.say}
    {list.length > 0 && <ul className="glist">{list.slice(0, 12).map(g => <li key={g.i}><span><b>{eth(g.amount)}</b><small>{g.state === 'opened' ? 'Opened' : g.state === 'making' ? 'On its way' : 'Not opened yet'}</small></span>
      {g.state === 'waiting' && <><button onClick={() => take(g)}>{ok === g.i ? 'Copied' : 'Copy'}</button><button className={sure === g.i ? 'sure' : ''} disabled={!!s.step} onClick={() => (sure === g.i ? (setSure(-1), a.go(() => store.takeBack(g), 'It’s back in your account.')) : setSure(g.i))}>{sure === g.i ? 'Tap again' : 'Take back'}</button></>}</li>)}</ul>}
  </div>
}
/** What someone sees after following a gift link and signing in. The hat lifts when the ETH is really theirs. */
function GiftOpen() {
  const s = useStore(), x = s.giftIn!, [err, setErr] = useState(''), [got, setGot] = useState<bigint | null>(null), went = useRef(false), a = num(Number(formatEther(got ?? x.amount)))
  const open = () => { setErr(''); store.openGift().then(setGot).catch(e => setErr((e as Error).message)) }
  // Someone who just signed in to open it has already said yes. Anyone who was signed in before is asked first.
  useEffect(() => { if (x.fresh && x.state === 'ready' && !x.own && s.synced && !went.current && !s.step) { went.current = true; open() } }, [x.state, s.synced, s.step])
  const busy = !!s.step && got == null, st = got != null ? 'done' : busy ? 'busy' : x.state
  return <div className={`gopen ${st}`} role="dialog" aria-modal="true" aria-label="A gift"><div className="gstage" aria-hidden="true"><i /><img className="gcoin" src={coinPic} alt="" /><img className="ghat" src={hat} alt="" /></div>
    <h1>{st === 'done' ? (x.own ? <>{a} ETH<br />is back.</> : <>{a} ETH<br />is yours.</>) : st === 'busy' ? <>Lifting<br />the hat.</> : st === 'ready' ? (x.own ? <>You left<br />this one.</> : <>{a} ETH<br />is under here.</>) : st === 'gone' ? <>Someone got<br />here first.</> : st === 'none' ? <>Nothing here<br />yet.</> : <>Looking under<br />the hat.</>}</h1>
    <p>{st === 'done' ? (x.own ? 'The link is empty now.' : 'It’s already inside Sorien, so you can trade with it right now.') : st === 'busy' ? 'Your device is making a private proof. Keep this page open for a few seconds.' : st === 'ready' ? (x.own ? `There’s ${a} ETH in it. Send the link to someone, or take it back.` : 'It goes straight into your private balance.') : st === 'gone' ? 'This link has already been opened. Ask whoever sent it for a new one.' : st === 'none' ? 'The gift may still be on its way. This page keeps checking.' : 'One moment.'}</p>
    {err && <p className="note bad" role="alert">{err}</p>}
    {st === 'done' ? <button className="go" onClick={() => { store.leaveGift(); tab('Trade') }}>{x.own ? 'Back to Sorien' : 'Start trading'}</button> : st === 'ready' ? <><button className="go" onClick={open}>{x.own ? 'Take it back' : 'Take it'}</button><button className="quiet" onClick={() => store.leaveGift()}>{x.own ? 'Leave it for them' : 'Not now'}</button></> : st === 'gone' || st === 'none' ? <button className="go" onClick={() => store.leaveGift()}>Go to Sorien</button> : null}</div>
}
/** The vault at a glance, in the header: when the next ferry leaves, how full the vault is, and the fee. */

const TABS = ['Trade', 'Deposit', 'Withdraw', 'Agent', 'Account'] as const
let tab: (t: (typeof TABS)[number]) => void = () => {}
// Loaded only when someone opens the app, so the landing page stays light.
void store.start()
/** The door. Nothing of the terminal is drawn until someone is signed in, however they got here. Locking brings them back to it. */
/** The door stays a moment after you're through it, and you walk into the light. */
export default function Entry() {
  const small = useMedia('(max-width:820px)'), st = useStore(), inside = !!st.seed, gift = !!st.giftIn, [through, setThrough] = useState(inside)
  useEffect(() => { if (!inside) { setThrough(false); return } const t = setTimeout(() => setThrough(true), 950); return () => clearTimeout(t) }, [inside])
  return <>{inside && (small ? <Phone /> : <Terminal />)}{inside && gift && <GiftOpen />}{(!inside || !through) && <Enter opening={inside} />}</>
}
/** Signing in, behind the painted door. A tap made while this file was still downloading is carried out as soon as it can be. */
function Enter({ opening }: { opening: boolean }) {
  const s = useStore(), [err, setErr] = useState(''), [busy, setBusy] = useState<'' | 'new' | 'in'>('')
  const run = (kind: 'new' | 'in') => { setErr(''); setBusy(kind); (kind === 'new' ? store.createPasskey() : store.signIn()).then(() => tab('Trade')).catch(e => setErr((e as Error).message)).finally(() => setBusy('')) }
  useEffect(() => { const g = globalThis as { __knock?: { kind: 'new' | 'in'; at: number } }, k = g.__knock; if (k && Date.now() - k.at < 4000 && (k.kind === 'in' || s.chain)) { g.__knock = undefined; run(k.kind) } }, [!!s.chain])
  const back = useRef(s.hasPasskey); if (!opening) back.current = s.hasPasskey // the words don't change while you walk through
  return <Door gift={s.giftIn?.state === 'gone' ? 'gone' : !s.giftIn || s.giftIn.state === 'none' ? 'none' : s.giftIn && s.giftIn.amount > 0n ? num(Number(formatEther(s.giftIn.amount))) : undefined} back={back.current} busy={busy} off={!s.chain} opening={opening} go={run} notes={<>{!passkeysWork() && <p className="note bad">This browser has no passkeys. Try an up-to-date Safari, Chrome or Edge.</p>}{err && <p className="note bad" role="alert">{err}</p>}</>} />
}
/** Hides everything you own, for streams, screenshots and people behind you. It stays on until you turn it off. */
const streamPref = local<boolean>('stream', false)
/** The contest, inside the terminal. */
function Contest() {
  const s = useStore(), usd = s.ours?.quote.usd ?? 0, m = s.entry_
  useEffect(() => { void s.loadBoard(); const t = setInterval(() => { if (!document.hidden) void s.loadBoard() }, 30_000); return () => clearInterval(t) }, [s.bag, s.seed])
  return <Board b={s.board} usd={usd} me={m?.in ? m.id : undefined} bad={s.boardBad} />
}
/** Your own place in it. Only you see these exact numbers. */
function Standing() {
  const s = useStore(), b = s.board, m = s.entry_, now = useNow(), [name, setName] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), usd = s.ours?.quote.usd ?? 0
  if (!b || !s.seed || b.phase === 'soon') return null
  const go = async (f: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await f() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  const $ = (x: number) => '$' + (x * usd).toLocaleString('en-US', { maximumFractionDigits: x * usd < 100 ? 2 : 0 }), on = m?.in && m.heldSince ? m.heldSince + b.holdHours * 3_600_000 : null, need = Number(b.holdMin).toLocaleString('en-US')
  if (!m?.in) return b.phase === 'over' ? null : <div className="card c-me"><h3>Get on the board</h3><p className="note">Make one trade, pick a name, and you’re in. To score you, we learn which trades are yours. We don’t see your deposits, your withdrawals or your balance.</p>
    <form onSubmit={e => { e.preventDefault(); void go(() => s.enterContest(name)) }}><input value={name} onChange={e => setName(e.target.value)} maxLength={16} placeholder="Name, or stay a Nobody" aria-label="Name on the board" /><button className="go" disabled={busy}>{busy ? 'Entering' : 'Enter'}</button></form>{err && <p className="note bad" role="alert">{err}</p>}</div>
  return <div className="card c-me in"><header><b>{m.name}</b><strong>{m.rank ? `#${m.rank}` : 'Not ranked yet'}</strong></header>
    <dl><div><dt>Your volume</dt><dd>{$(m.volume)}</dd></div><div><dt>Before boosts</dt><dd>{$(m.plain)}</dd></div>{m.prize > 0 && <div><dt>{b.phase === 'over' ? 'You won' : 'Prize right now'}</dt><dd>${m.prize}</dd></div>}</dl>
    {b.phase === 'live' && (on ? <p className={on <= now ? 'c-hold on' : 'c-hold'}><b>{on <= now ? `${b.heldBoost}x is on` : `${b.heldBoost}x in ${left(on - now)}`}</b><span>{on <= now ? 'For every SORI trade, until you sell what you’re holding.' : 'Keep holding. Selling starts the clock again.'}</span><i style={{ width: `${Math.min(100, Math.max(0, (1 - (on - now) / (b.holdHours * 3_600_000)) * 100))}%` }} /></p>
      : s.heldNote ? <><p className="note">You’re holding enough. This shows us the piece of SORI you hold, and since when.</p><button className="go alt" disabled={busy || !!s.step} onClick={() => void go(s.showHold)}>{busy ? s.step || 'Working' : `Turn on ${b.heldBoost}x`}</button></>
      : <p className="note">Trade SORI for {b.tradeBoost}x. Hold {need} of it for {b.holdHours} hours and it’s {b.heldBoost}x.</p>)}{err && <p className="note bad" role="alert">{err}</p>}</div>
}
/** The terminal on a phone. Three places along the bottom, and everything else opens on top of them. Each thing that opens is a step in the browser's history, so the phone's own back gesture closes it. */
type Step = 'coin' | 'buy' | 'sell' | 'Deposit' | 'Withdraw' | 'Account' | 'Agent'
const PLACES = [['coins', 'Coins', <path d="M4 7h16M4 12h16M4 17h10" />], ['comp', 'Compete', <path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.500a3.500 3.500 0 0 0 3.700 4M16 6h3.500a3.500 3.500 0 0 1-3.700 4M12 13v4M8.500 20h7" />], ['wallet', 'Wallet', <path d="M4 8.500A2.500 2.500 0 0 1 6.500 6H18v3M4 8.500V17a2.500 2.500 0 0 0 2.500 2.500H20V9H6a2 2 0 0 1-2-.5zM16.500 14.200h.01" />]] as const
type Place = (typeof PLACES)[number][0]
function Phone() {
  const s = useStore(), c = s.coin, mode = useMode(), toast = useAlerts(), [stream, setStream_] = useShared('stream', streamPref.get), setStream = (v: boolean) => { streamPref.set(v); setStream_(v) }
  const [at, setAt] = useState<Place>(() => (store.old ? 'wallet' : 'coins')), [steps, setSteps] = useState<Step[]>([]), [live, setLive] = useState(false), depth = useRef(0), top = steps[steps.length - 1]
  const open = (x: Step) => { if (depth.current && steps[steps.length - 1] === x) return; depth.current++; history.pushState({ sorien: depth.current }, ''); setSteps(l => [...l, x]) }
  const back = () => { if (depth.current) history.back() }
  const to = (p: Place) => { if (depth.current) history.go(-depth.current); setAt(p); setLive(false) }
  const go = (t: (typeof TABS)[number]) => (t === 'Trade' ? back() : open(t))
  tab = go
  useEffect(() => {
    if (history.state?.sorien) history.replaceState(null, '') // a reload starts from the bottom
    const f = (e: PopStateEvent) => { const n = Number(e.state?.sorien ?? 0); depth.current = Math.min(depth.current, n); setSteps(l => l.slice(0, n)) }
    addEventListener('popstate', f); return () => { removeEventListener('popstate', f); if (depth.current) { const n = depth.current; depth.current = 0; history.go(-n) } }
  }, [])
  useEffect(() => { theme.apply(mode); return () => theme.apply('light') }, [mode])
  const linked = useRef(new URLSearchParams(location.search).has('coin')); useEffect(() => { if (c && linked.current) { linked.current = false; open('coin') } }, [c])
  useEffect(() => { if (s.old) open('Withdraw') }, [s.old])
  // The keyboard covers the bottom of the page on an iPhone. The panel moves up to stay above it.
  useEffect(() => { const v = visualViewport; if (!v) return; const f = () => document.documentElement.style.setProperty('--kb', `${Math.max(0, Math.round(innerHeight - v.height - v.offsetTop))}px`); f(); v.addEventListener('resize', f); v.addEventListener('scroll', f); return () => { v.removeEventListener('resize', f); v.removeEventListener('scroll', f) } }, [])
  const sheet = top === 'buy' || top === 'sell', page = steps.find(x => /^[A-Z]/.test(x)), coinUp = steps.includes('coin'), held = c ? s.balance(c.address) : 0n
  useEffect(() => { if (!sheet) return; const f = (e: KeyboardEvent) => { if (e.key === 'Escape') back() }; addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [sheet])
  const Back = ({ children }: { children?: ReactNode }) => <button className="p-back" aria-label="Back" onClick={back}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>{children}</button>
  const oldBar = s.old ? <div className="oldv"><p><b>This is the previous vault.</b> {s.synced && s.notes.length === 0 ? 'It’s empty now, so you’re done here.' : 'It’s only for taking money out.'}</p><button onClick={() => s.visit(false)}>Back to the new vault</button></div>
    : (s.left > 0n || s.leftCoins) && <div className="oldv"><p><b>You still have {s.left > 0n ? `${num(Number(formatEther(s.left)))} ETH` : 'coins'} in the previous vault.</b></p><button onClick={() => s.visit(true)}>Take it out</button></div>
  return <div className={stream ? 'app phone stream' : 'app phone'}>
    <header className="p-top"><a className="brand" href={HOME_URL} aria-label="Sorien home"><Seal s={34} /></a><h1>{PLACES.find(p => p[0] === at)![1]}</h1>
      {at === 'coins' && <div className="seg p-seg" role="group" aria-label="Show"><button aria-pressed={!live} onClick={() => setLive(false)}>List</button><button aria-pressed={live} onClick={() => setLive(true)}>Live</button></div>}
      <Switcher go={go} /></header>
    {s.syncError && <p className="note bad banner">{s.syncError}</p>}{at !== 'coins' && oldBar}{toast}
    <main className={`p-main at-${at}`}>
      <div className="p-list" hidden={at !== 'coins' || live}><Coins wide={false} widen={() => {}} pick={() => open('coin')} /></div>
      {at === 'coins' && live && <div className="p-scroll pulsing"><Pulse pick={x => { store.coin = x; store.bump() }} open={() => open('coin')} /></div>}
      {at === 'comp' && <div className="p-scroll side" key={s.bag}><Standing /><Contest /></div>}
      {at === 'wallet' && <div className="p-scroll side" key={s.bag}><Wallet go={go} open={() => open('coin')} />{s.myQuiet && <QuietCard q={s.myQuiet} />}{s.myExits.map(p => <ExitCard key={p.id} p={p} />)}
        <div className="card p-act"><h2>Activity</h2><Positions view="act" go={go} /></div>
        {Object.values(s.basis).some(b => (b.out ?? 0n) > 0n) && <div className="card p-act"><h2>Your record</h2><Positions view="rec" go={go} /></div>}
        <div className="card p-set">{!s.old && <button onClick={() => { first = 'gift'; open('Account') }}><span><b>Gift ETH with a link</b><small>Your friend opens it and starts trading</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>}<button onClick={() => open('Account')}><span><b>Accounts and sending</b><small>Move ETH, get paid privately, lock Sorien</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>
          <button role="switch" aria-checked={stream} onClick={() => setStream(!stream)}><span><b>Hide what I own</b><small>Blurs your balances on this screen</small></span><i /></button>
          <div><b>Look</b><span className="seg" role="group" aria-label="Appearance">{MODES.map(m => <button key={m} aria-pressed={mode === m} onClick={() => theme.set(m)}>{m[0].toUpperCase() + m.slice(1)}</button>)}</span></div></div></div>}
    </main>
    <nav className="p-nav" aria-label="Places">{PLACES.filter(p => p[0] !== 'comp' || (s.cfg?.contest && !s.old)).map(([k, l, d]) => <button key={k} aria-current={at === k ? 'page' : undefined} onClick={() => to(k)}><svg viewBox="0 0 24 24" aria-hidden="true">{d}</svg>{l}</button>)}</nav>
    {coinUp && <section className="p-page p-coin" aria-label={c?.symbol}>{c ? <>
      <header><Back /><Pic c={c} /><span><b>{c.symbol}<Badge c={c} /></b><small>{c.name}</small></span><HeadTools coin={c} /></header>
      <div className="p-body mid"><p className="px"><b key={c.priceUsd} className="tick">{price(c.priceUsd)}</b><Chg v={c.change24hPct} /></p>
        <Chart coin={c} /><Changes coin={c} />
        {held > 0n && <button className="p-held" onClick={() => open('sell')}><span>You have</span><b className="money">{amt(held)} {c.symbol}</b><em className="money">{usd(Number(formatEther(held)) * c.priceUsd)}</em></button>}
        <Dock small coin={c} go={x => { if (x !== 'Trade') open(x) }} /></div>
      <footer>{store.closed(c) ? <button className="go alt" onClick={() => open('buy')}>Watch only, for now</button> : <><button className="go" onClick={() => open('buy')}>Buy</button><button className="go alt" disabled={held === 0n} onClick={() => open('sell')}>Sell</button></>}</footer></> : <Back>Loading</Back>}</section>}
    {page && <section className="p-page p-money side" key={`${page}${s.bag}`}>{page === 'Deposit' ? <Deposit /> : page === 'Withdraw' ? <Withdraw /> : page === 'Agent' ? <Agent /> : <Account />}</section>}
    {sheet && c && <div className="p-sheet" onPointerDown={e => { if (e.target === e.currentTarget && !s.step) back() }}><section className="side" role="dialog" aria-modal="true" aria-label={`Trade ${c.symbol}`}><button className="p-grab" aria-label="Close" onClick={back}><i /></button><Trade key={`${c.address}${top}`} coin={c} start={top === 'buy'} done={back} />
      {s.synced && s.balance(ETH) === 0n && top === 'buy' && <button className="p-fund" onClick={() => open('Deposit')}>You have no ETH in Sorien yet. <b>Deposit</b></button>}</section></div>}
  </div>
}
function Terminal() {
  const [stream, setStream_] = useShared('stream', streamPref.get), setStream = (v: boolean) => { streamPref.set(v); setStream_(v) }
  const s = useStore(), [t, setT] = useState<(typeof TABS)[number]>(() => store.old ? 'Withdraw' : 'Trade'), [list, setList] = useState(false), [view, setView] = useState<'terminal' | 'pulse' | 'contest'>('terminal'); tab = setT
  const c = s.coin, mode = useMode(), toast = useAlerts()
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setView('terminal'); setTimeout(() => (document.querySelector('.coins input[type=search]') as HTMLInputElement | null)?.focus(), 0); return }
      if (e.key === 'Escape') { (document.activeElement as HTMLElement | null)?.blur(); return }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') { e.preventDefault(); setView('terminal'); setTimeout(() => (document.querySelector('.coins input[type=search]') as HTMLInputElement | null)?.focus(), 0) }
      else if (e.key === 'b' || e.key === 's') { if (!s.seed) return; e.preventDefault(); setView('terminal'); setT('Trade'); bus.dispatchEvent(new CustomEvent('side', { detail: e.key === 'b' })) }
      else if (e.key === 'h') setStream(!sharedVals.get('stream'))
      else if (e.key === 'p') setView(v => (v === 'pulse' ? 'terminal' : 'pulse'))
      else if (/^[1-6]$/.test(e.key)) bus.dispatchEvent(new CustomEvent('iv', { detail: IVS[+e.key - 1] }))
    }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [s.seed])
  useEffect(() => { theme.apply(mode); return () => theme.apply('light') }, [mode])
  // On a wide screen the coin list can fill the page. Picking a coin slides it back to its column and shows the chart.
  const mainRef = useRef<HTMLElement>(null), desk = useMedia('(min-width:1181px)'), [open, setOpen] = useState(false), wide = open && desk && view === 'terminal'
  const widen = (w: boolean) => {
    const el = mainRef.current, col = el?.querySelector<HTMLElement>('.coins')
    if (el && col && desk) { el.style.setProperty('--cw', `${col.offsetWidth}px`); el.dataset.anim = w ? 'grow' : 'shrink'; setTimeout(() => { delete el.dataset.anim }, 650) }
    setOpen(w)
  }
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && desk && view === 'terminal' && !open && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) widen(true) }; addEventListener('keydown', f); return () => removeEventListener('keydown', f) })
  return <div className={stream ? 'app stream' : 'app'}>
    <header><a className="brand" href={HOME_URL} aria-label="Sorien home"><Seal s={32} /><Wordmark h={17} /></a>
      <div className="seg viewsw" role="group" aria-label="View">{(['terminal', 'pulse', ...(s.cfg?.contest && !s.old ? ['contest' as const] : [])] as const).map(v => <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v === 'terminal' ? 'Terminal' : v === 'pulse' ? 'Pulse' : 'Competition'}</button>)}</div>
      {view === 'terminal' && <TopSearch />}
      <nav aria-label="Sections">{s.seed && TABS.filter(x => !s.old || x !== 'Deposit').map(x => <button key={x} aria-current={x === t ? 'page' : undefined} onClick={() => setT(x)}>{x}{x === 'Agent' && <svg className="navlock" viewBox="0 0 24 24" aria-label="Locked"><path d="M7 11V8a5 5 0 0 1 10 0v3" /><rect x="4.500" y="11" width="15" height="10" rx="3" /></svg>}</button>)}</nav>
      {s.seed && <Switcher go={x => { setView('terminal'); setT(x) }} />}
      {s.seed && <button className="streamer" aria-pressed={stream} aria-label="Hide everything I own" title={stream ? 'Show what I own (H)' : 'Hide everything I own (H)'} onClick={() => setStream(!stream)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Z" /><circle cx="12" cy="12" r="2.800" />{stream && <path d="M4 4l16 16" />}</svg></button>}
      <div className="modes" role="group" aria-label="Appearance">{MODES.map(m => <button key={m} aria-pressed={mode === m} aria-label={`${m[0].toUpperCase()}${m.slice(1)} mode`} title={`${m[0].toUpperCase()}${m.slice(1)}`} onClick={() => theme.set(m)}><svg viewBox="0 0 24 24" aria-hidden="true">{ICON[m]}</svg></button>)}</div>
    </header>
    {s.syncError && <p className="note bad banner">{s.syncError}</p>}
    {s.old ? <div className="oldv"><p><b>This is the previous vault.</b> {s.synced && s.notes.length === 0 ? 'It’s empty now, so you’re done here.' : 'It’s only for taking money out. Sell what you hold, then withdraw.'}</p><button onClick={() => s.visit(false)}>Back to the new vault</button></div>
      : (s.left > 0n || s.leftCoins) && <div className="oldv"><p><b>You still have {s.left > 0n ? `${num(Number(formatEther(s.left)))} ETH` : 'coins'}{s.left > 0n && s.leftCoins ? ' and some coins' : ''} in the previous vault.</b> Sorien moved to a new one that trades every Pons coin.</p><button onClick={() => s.visit(true)}>Take it out</button></div>}{toast}
    <main ref={mainRef} className={view === 'contest' ? 'pulsing contesting' : view === 'pulse' ? 'pulsing' : `${list ? 'listing' : ''}${wide ? ' wide' : ''}${t === 'Trade' ? '' : ' panel'}`}>
      {view === 'contest' ? <Contest /> : view === 'pulse' ? <Pulse pick={x => { store.coin = x; store.bump(); setT('Trade') }} open={() => { setView('terminal'); setList(false); setT('Trade'); widen(false) }} /> : <>
      <Coins wide={wide} widen={widen} pick={() => { setList(false); setT('Trade'); if (wide) widen(false) }} />
      {!wide && <div className="center"><section className="mid">{c ? <>
        <div className="head"><button className="coin" onClick={() => setList(!list)}><Pic c={c} /><span><b>{c.symbol}<Badge c={c} /></b><small>{c.name}</small></span><em>Change</em></button>
          <p className="px"><b key={c.priceUsd} className="tick">{price(c.priceUsd)}</b></p><Changes coin={c} /><HeadTools coin={c} />
</div>
        <Chart coin={c} /></> : <p className="note">{s.coinsError || 'Loading coins'}</p>}</section>{c && <Dock coin={c} go={setT} />}</div>}</>}
      <section className="side" key={s.bag}>{t === 'Trade' ? <>{view === 'contest' && <Standing />}{s.myQuiet && <QuietCard q={s.myQuiet} />}{s.myExits.map(p => <ExitCard key={p.id} p={p} />)}{c && <Trade coin={c} />}<Wallet go={setT} /></> : t === 'Deposit' ? (s.old ? <div className="stack"><Top>Deposit</Top><h2>This is the previous vault.</h2><p className="note">It doesn’t take deposits any more. Put new money in the new vault.</p><button className="go" onClick={() => s.visit(false)}>Go to the new vault</button></div> : <Deposit />) : t === 'Withdraw' ? <Withdraw /> : t === 'Agent' ? <Agent /> : <Account />}</section>
    </main></div>
}
