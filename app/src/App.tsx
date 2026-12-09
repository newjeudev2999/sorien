import { Seal, Wordmark } from './brand'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createChart, ColorType } from 'lightweight-charts'
import { formatEther, isAddress, parseEther, type Hex } from 'viem'
import { HYPE } from './zk/core'
import { SIZES, passkeysWork, same, store, trace, useStore, type Coin, type Rules } from './store'

const usd = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(n < 1 ? 4 : 2)}`)
const num = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3))))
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

function Coins({ pick }: { pick: () => void }) {
  const s = useStore(), [q, setQ] = useState(''), [found, setFound] = useState<Coin[] | null>(null)
  useEffect(() => { if (q.trim().length < 2) { setFound(null); return } let live = true; const t = setTimeout(async () => { const r = await store.loadCoins(q.trim()); if (live) setFound(r) }, 250); return () => { live = false; clearTimeout(t) } }, [q])
  const list = found ?? s.coins
  return <section className="coins" aria-label="Coins">
    <span className="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg><input type="search" placeholder="Search coins or paste an address" value={q} onChange={e => setQ(e.target.value)} aria-label="Search coins" /></span><p className="label">Paired with HYPE<small>by volume</small></p>
    {s.coinsError && <p className="note bad">{s.coinsError}</p>}
    <ul>{list.map(c => <li key={c.address}><button className={s.coin && same(c.address, s.coin.address) ? 'row on' : 'row'} onClick={() => { store.coin = c; store.bump(); pick() }}>
      <Pic c={c} /><span className="sym"><b>{c.symbol}</b><small>{c.name}</small></span><span className="r"><b>{usd(c.marketCapUsd)}</b><Chg v={c.change24hPct} /></span></button></li>)}
      {found && !found.length && <li className="note">No coin paired with HYPE matches that.</li>}</ul>
  </section>
}

function Chart({ coin }: { coin: Coin }) {
  const box = useRef<HTMLDivElement>(null), [iv, setIv] = useState('15m'), [msg, setMsg] = useState('')
  useEffect(() => {
    const el = box.current!; let live = true
    const ch = createChart(el, { autoSize: true, layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: 'rgba(240,233,236,.45)', fontFamily: 'Funnel Sans Variable', fontSize: 11 }, grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(255,255,255,.05)' } }, crosshair: { vertLine: { color: 'rgba(247,141,177,.45)', labelBackgroundColor: '#f78db1' }, horzLine: { color: 'rgba(247,141,177,.45)', labelBackgroundColor: '#f78db1' } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true } })
    const fmt = (n: number) => usd(n * 1e9)
    const ser = ch.addCandlestickSeries({ upColor: '#34d399', downColor: '#fb7185', wickUpColor: '#34d399', wickDownColor: '#fb7185', borderVisible: false, priceFormat: { type: 'custom', formatter: fmt, minMove: 1e-12 } })
    const load = async (fit: boolean) => { try { const c = await store.candles(coin.address, iv); if (!live) return; const k = coin.quote.usd; ser.setData(c.map(x => ({ time: Math.floor(x.t / 1000) as never, open: +x.open * k, high: +x.high * k, low: +x.low * k, close: +x.close * k }))); setMsg(c.length ? '' : 'No trades in this range yet'); if (fit) ch.timeScale().fitContent() } catch { if (live) setMsg('The chart is not loading. Retrying.') } }
    void load(true); const t = setInterval(() => void load(false), 15_000)
    return () => { live = false; clearInterval(t); ch.remove() }
  }, [coin.address, iv])
  return <div className="chart"><div className="chart-top"><span className="live"><i />Live</span><div className="seg" role="group" aria-label="Candle size">{['5m', '15m', '1h', '4h', '1d'].map(x => <button key={x} aria-pressed={x === iv} onClick={() => setIv(x)}>{x}</button>)}</div></div><div className="plot" ref={box} />{msg && <p className="note over">{msg}</p>}</div>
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
    <dl><div><dt>You get about</dt><dd className="money">{qe || (out == null ? (wei ? '…' : '0') : `${amt(out)} ${buy ? coin.symbol : 'HYPE'}`)}</dd></div><div><dt>{buy ? 'Fees, including network' : 'Network fee, already taken off'}</dt><dd>{num(Number(formatEther(fees)))} HYPE</dd></div>
      <div><dt>Slippage</dt><dd className="seg">{[2, 5, 15].map(x => <button key={x} aria-pressed={x === slip} onClick={() => setSlip(x)}>{x}%</button>)}</dd></div></dl>
    <button className="go" disabled={!!s.step || !wei || short_ || !out || s.info?.paused} onClick={() => a.go(() => store.trade(coin, buy, wei, slip), buy ? `Bought ${coin.symbol}. It is in your private balance.` : `Sold ${coin.symbol}. The HYPE is in your private balance.`)}>{s.step || (wei && short_ ? (buy ? 'Not enough HYPE' : `No ${coin.symbol} to sell`) : `${buy ? 'Buy' : 'Sell'} ${coin.symbol}`)}</button>
    {a.say}
  </div>
}

function Holdings({ notes, title }: { notes?: typeof store.notes; title?: string }) {
  const s = useStore(), n = notes ?? s.notes
  const rows = useMemo(() => { const m = new Map<string, bigint>(); for (const x of n) m.set(x.token.toLowerCase(), (m.get(x.token.toLowerCase()) ?? 0n) + x.amount); return [...m].filter(([t]) => t !== HYPE.toLowerCase()) }, [n, s.v])
  return <div className="hold"><p className="bal"><small>{title ?? 'Private balance'}</small><b className="money">{amt(s.balance(HYPE, n))} <i>HYPE</i></b></p>
    {rows.length > 0 && <ul>{rows.map(([t, b]) => { const c = s.coins.find(c => same(c.address, t)); return <li key={t}><button className="row" onClick={() => { if (c) { store.coin = c; store.bump() } }}>{c ? <Pic c={c} /> : <span className="pic">?</span>}<span className="sym"><b>{c?.symbol ?? short(t)}</b><small className="money">{amt(b)}</small></span><span className="r"><b className="money">{c ? usd(Number(formatEther(b)) * c.priceUsd) : ''}</b></span></button></li> })}</ul>}</div>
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
      {box.balance >= w + fee ? <><p className="good note">{amt(box.balance)} HYPE arrived.</p><label className="field"><span>Transaction hash, if asked for it</span><span className="in"><input value={tx} onChange={e => setTx(e.target.value.trim())} placeholder="0x…" /></span></label><button className="go" disabled={!!s.step} onClick={() => a.go(() => store.enter(box.i, w, tx || undefined), 'It is in your private balance.')}>{s.step || `Bring ${size} HYPE in`}</button></> : <p className="note">Waiting for your HYPE. This updates by itself.</p>}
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
    <div className={`trace t${t.bad}`}><b>{t.level}</b><ul>{t.why.map(x => <li key={x.text} className={x.bad ? 'bad' : ''}>{x.text}</li>)}</ul></div>
    <button className="go" disabled={!!s.step || !ok || w === 0n || w + fee > s.balance(HYPE)} onClick={() => a.go(() => all ? store.withdrawAll(to as Hex) : store.withdraw(w, to as Hex, ferry), ferry ? 'You are on board. It leaves with the next full ferry.' : 'Sent.')}>{s.step || (w === 0n || w + fee > s.balance(HYPE) ? 'Not enough HYPE' : all ? `Withdraw about ${amt(w)} HYPE now` : ferry ? `Board with ${size} HYPE` : `Withdraw ${size} HYPE now`)}</button>{a.say}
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
    <label className="field"><span>Their Sorien address</span><span className="in"><input value={to} onChange={e => setTo(e.target.value)} placeholder="sorien1…" /></span></label>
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

function River() {
  const s = useStore(), [, tick] = useState(0); useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  if (!s.info) return <footer className="river"><p>{s.chain ? 'The ferry is out of reach. Reconnecting.' : 'The first ferry leaves when private trading opens.'}</p></footer>
  const min = Number(s.info.minRiders), [size, on] = Object.entries(s.info.waiting).sort((a, b) => b[1] - a[1])[0] ?? ['0', 0]
  const left = Math.max(0, s.info.nextFerry - Date.now()), mm = Math.floor(left / 60000), ss = Math.floor(left / 1000) % 60
  const seats = Math.max(min, on), full = on >= min, x = 100 - Math.min(100, (left / 3_600_000) * 100)
  return <footer className="river"><div className="boat" style={{ left: `calc(${x}% - ${x * 1.4}px)` }} aria-hidden="true"><svg viewBox="0 0 140 46"><path className="hull" d="M4 24h132c-5 13-15 20-28 20H32C19 44 9 37 4 24z" />{Array.from({ length: Math.min(seats, 12) }, (_, i) => <circle key={i} className={i < on ? 'in' : ''} cx={22 + (i * 96) / Math.max(1, Math.min(seats, 12) - 1)} cy="16" r="4.5" />)}</svg></div>
    <p><b>{full ? `Ferry ${Number(s.info.ferries) + 1} leaves in ${mm}:${String(ss).padStart(2, '0')}` : on ? `${min - on} more needed for ferry ${Number(s.info.ferries) + 1}` : `Ferry ${Number(s.info.ferries) + 1} is empty`}</b> {on ? `${on} on board, ${formatEther(BigInt(size))} HYPE each` : `Leaves every hour once ${min} or more are on board, all the same size`}</p>
    <p className="cap">{amt(s.info.exposure)} of {amt(s.info.cap)} HYPE in the vault</p></footer>
}

const TABS = ['Trade', 'Deposit', 'Withdraw', 'Agent', 'Account'] as const
let tab: (t: (typeof TABS)[number]) => void = () => {}
// Loaded only when someone opens the app, so the landing page stays light.
void store.start()
export default Terminal
function Terminal() {
  const s = useStore(), [t, setT] = useState<(typeof TABS)[number]>('Trade'), [list, setList] = useState(false); tab = setT
  const c = s.coin
  // Hide numbers: every balance goes behind frosted glass until you hover or press it.
  const [veil, setVeil] = useState(() => { try { return localStorage.getItem('sorien.veil') === '1' } catch { return false } })
  useEffect(() => { document.documentElement.classList.toggle('veiled', veil); try { localStorage.setItem('sorien.veil', veil ? '1' : '0') } catch { /* private mode */ } }, [veil])
  return <div className="app">
    <header><a className="brand" href="#home" aria-label="Sorien home"><Seal s={32} /><Wordmark h={17} /></a>
      <nav aria-label="Sections">{s.seed && TABS.map(x => <button key={x} aria-current={x === t ? 'page' : undefined} onClick={() => setT(x)}>{x}</button>)}</nav>
      {s.seed && <div className="me"><button className="eye" aria-pressed={veil} aria-label={veil ? 'Show numbers' : 'Hide numbers'} title={veil ? 'Show numbers' : 'Hide numbers'} onClick={() => setVeil(!veil)}><svg viewBox="0 0 24 24" aria-hidden="true">{veil ? <><path d="M3 3l18 18" /><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a15 15 0 0 1-2.6 3.2M6.6 6.6C4.2 8.2 3 12 3 12s4 6 9 6a8.6 8.6 0 0 0 4-1" /></> : <><path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6Z" /><circle cx="12" cy="12" r="2.6" /></>}</svg></button>
        <span className="pill"><small>Private balance</small><b className="money">{amt(s.balance(HYPE))} HYPE</b></span></div>}
    </header>
    {s.syncError && <p className="note bad banner">{s.syncError}</p>}
    <main className={list ? 'listing' : ''}>
      <Coins pick={() => { setList(false); setT('Trade') }} />
      <section className="mid">{c ? <>
        <div className="head"><button className="coin" onClick={() => setList(!list)}><Pic c={c} /><span><b>{c.symbol}</b><small>{c.name}</small></span><em>Change</em></button>
          <p className="px"><b>{price(c.priceUsd)}</b><Chg v={c.change24hPct} /></p></div>
        <dl className="stats"><div><dt>Market cap</dt><dd>{usd(c.marketCapUsd)}</dd></div><div><dt>24h volume</dt><dd>{usd(c.volume24hUsd)}</dd></div><div><dt>Holders</dt><dd>{c.holders.toLocaleString()}</dd></div><div><dt>Contract</dt><dd><Copy text={c.address}>{short(c.address)}</Copy></dd></div></dl>
        <Chart coin={c} /></> : <p className="note">{s.coinsError || 'Loading coins'}</p>}</section>
      <section className="side">{!s.seed ? <Start /> : t === 'Trade' ? <>{c && <Trade coin={c} />}<div className="card ink wallet"><Holdings />{s.synced && !s.notes.length && <button className="go" onClick={() => setT('Deposit')}>Deposit HYPE to start</button>}</div></> : t === 'Deposit' ? <Deposit /> : t === 'Withdraw' ? <Withdraw /> : t === 'Agent' ? <Agent /> : <Account />}</section>
    </main><River /></div>
}
