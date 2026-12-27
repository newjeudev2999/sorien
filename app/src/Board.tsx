// The contest board. The terminal and the public page both draw it from here.
import { useEffect, useState } from 'react'
import table from './art/table.webp'
import nobody from './art/nobody.webp'
import type { Board as B } from './contest'

const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
/** A volume in dollars, cut to two figures like the number behind it. */
export const vol = (eth: number, usd: number) => { if (!usd) return `${+eth.toPrecision(2)} ETH`; const x = eth * usd; if (!(x > 0)) return '$0'; const k = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 1), n = Math.floor(x / k + 1e-6) * k; return n >= 1000 ? '$' + n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }) : money(n) }
export function useNow(ms = 1000) { const [n, set] = useState(Date.now); useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t) }, [ms]); return n }
export const left = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60; return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s` }
const range = (p: { from: number; to: number }) => (p.from === p.to ? ['1st', '2nd', '3rd'][p.from - 1] ?? `${p.from}th` : `${p.from}th to ${p.to}th`)

export function Board({ b, usd, me, bad }: { b: B | null; usd: number; me?: string; bad?: boolean }) {
  const now = useNow(), top = b?.rows.slice(0, 3) ?? [], rest = b?.rows.slice(3) ?? [], most = b?.rows[0]?.volume || 1
  const when = !b ? '' : b.phase === 'live' && b.end ? `${left(b.end - now)} left` : b.phase === 'over' ? 'It’s over' : b.start ? `Starts in ${left(b.start - now)}` : 'Starting soon'
  return <section className="contest" aria-label="Trading competition">
    <header className="c-hero"><img src={table} alt="" /><div><h2>{money(b?.pot ?? 2000)}<br />on the table.</h2><p>Trade in the vault. The most volume wins.</p></div>{b && <b className="c-when">{when}</b>}</header>
    {!b ? <p className="c-none">{bad ? 'The board isn’t answering right now. Trying again.' : 'Reading the board'}</p>
      : <>{b.rows.length > 0 && <div className="c-board">
        <ol className="c-top">{top.map(r => <li key={r.id} className={r.id === me ? 'mine' : ''}><i>{r.rank}</i><img src={nobody} alt="" /><b>{r.id === me ? `${r.name}, you` : r.name}</b><strong>{vol(r.volume, usd)}</strong><p>{r.boost > 1 && <em className={r.boost >= b.heldBoost ? 'gold' : ''}>{r.boost}x</em>}<span>{money(r.prize)}</span></p></li>)}</ol>
        {rest.length > 0 && <ol className="c-rows" start={4}>{rest.map(r => <li key={r.id} className={r.id === me ? 'mine' : ''}><i>{r.rank}</i><img src={nobody} alt="" /><b>{r.id === me ? `${r.name}, you` : r.name}</b><u><s style={{ width: `${Math.max(2, (r.volume / most) * 100)}%` }} className={r.boost >= b.heldBoost ? 'gold' : ''} /></u>{r.boost > 1 ? <em className={r.boost >= b.heldBoost ? 'gold' : ''}>{r.boost}x</em> : <em className="no" />}<strong>{vol(r.volume, usd)}</strong><span>{r.prize ? money(r.prize) : ''}</span></li>)}</ol>}
        <p className="c-note">Volumes are rounded and move every ten minutes, so nobody can match a trade to a name.</p></div>}
      <div className="c-open"><div><h3>How it works</h3><ol><li><b>Shield your ETH.</b> Only trades made inside the vault count.</li><li><b>Trade anything.</b> Buys and sells both add to your volume. Make one after the start, then enter.{b.flipMinutes ? ` Selling a coin back within ${b.flipMinutes} minutes of buying it adds nothing.` : ''}</li><li><b>Trade SORI for {b.tradeBoost}x.</b> Hold {Number(b.holdMin).toLocaleString('en-US')} SORI for {b.holdHours} hours first and it’s {b.heldBoost}x.</li></ol></div>
        <div><h3>{b.prizes.reduce((s, p) => s + p.to - p.from + 1, 0)} winners</h3><dl>{b.prizes.map(p => <div key={p.from}><dt>{range(p)}</dt><dd>{money(p.usd)}{p.to > p.from && <small>each</small>}</dd></div>)}</dl></div></div></>}
  </section>
}
