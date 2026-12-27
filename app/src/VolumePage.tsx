import { useEffect, useState, type FormEvent } from 'react'
import { Seal, Wordmark } from './brand'
import type { Volume, Winner } from './contest'
import { APP_URL, TOKEN } from './site'

const money = (x: number) => '$' + x.toLocaleString('en-US', { maximumFractionDigits: x < 100 ? 2 : 0 })
const SLOT = 'sorien.volume', kept = () => { try { return localStorage.getItem(SLOT) ?? '' } catch { return '' } }, keep = (k: string) => { try { if (k) localStorage.setItem(SLOT, k); else localStorage.removeItem(SLOT) } catch { /* private mode */ } }
/** For whoever runs Sorien. Everything traded through it, and after the contest the winners' list. The server checks the key. */
export default function VolumePage() {
  const [v, set] = useState<Volume | null>(null), [usd, setUsd] = useState(0), [bad, setBad] = useState(false), [names, setNames] = useState<Record<string, string>>({}), [api, setApi] = useState(''), [over, setOver] = useState(false), [key, setKey] = useState(kept), [typed, type] = useState(''), [err, setErr] = useState('')
  useEffect(() => {
    document.title = 'Sorien'; if (!key) return; let on = true
    const load = async () => { try {
      const cfg = await (await fetch('/config.json')).json(), r = await fetch(`${cfg.relayer}/volume`, { method: 'POST', body: JSON.stringify({ key }) }); if (r.status === 403) { const j = await r.json(); if (on) { keep(''); setKey(''); set(null); setErr(j.error) } return } if (!r.ok) throw 0; keep(key); const j = await r.json() as Volume; if (!on) return
      set(j); setBad(false); setApi(cfg.relayer); setOver(!!cfg.contest?.end && Date.now() > cfg.contest.end)
      const t = await fetch(`${cfg.api ?? ''}/api/tokens?addresses=${[TOKEN.ca, ...j.coins.map(c => c.address)].join(',')}`).then(r => r.json()).catch(() => null), list = (t?.tokens ?? []) as { address: string; symbol: string; quote: { usd: number } }[]
      const ours = list.find(x => x.address.toLowerCase() === TOKEN.ca?.toLowerCase()); if (on && ours) setUsd(ours.quote.usd); if (on) setNames(Object.fromEntries(list.map(x => [x.address.toLowerCase(), x.symbol])))
    } catch { if (on) setBad(true) } }
    void load(); const t = setInterval(() => { if (!document.hidden) void load() }, 60_000); return () => { on = false; clearInterval(t) }
  }, [key])
  const open = (e: FormEvent) => { e.preventDefault(); setErr(''); setKey(typed.trim()); type('') }
  const $ = (eth: number) => (usd ? money(eth * usd) : `${+eth.toPrecision(3)} ETH`), most = Math.max(1e-9, ...(v?.days.map(d => d.eth) ?? [])), many = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'trade' : 'trades'}`
  return <div className="landing soripage contestpage volpage">
    <header className="top"><a href="/" className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href="/contest">Competition</a><a href="/sori">$SORI</a><a className="go small" href={APP_URL.startsWith('#') ? '/' + APP_URL : APP_URL}>Trade alpha</a></nav></header>
    <main>{!key ? <section className="vol vlock"><div className="vcoins vpay"><h2>This page is locked</h2><form onSubmit={open}><input type="password" autoComplete="off" value={typed} onChange={e => type(e.target.value)} aria-label="Key" placeholder="Key" /><button className="go" disabled={!typed.trim()}>Open</button></form>{err && <p role="alert">{err}</p>}</div></section> : !v ? <p className="c-none">{bad ? 'The numbers aren’t loading right now. Trying again.' : 'Adding up every trade'}</p> : <section className="vol">
      <header><h1>{$(v.total.eth)}</h1><p>traded through Sorien so far, in {many(v.total.trades)}. That’s {v.total.eth.toLocaleString('en-US', { maximumFractionDigits: 3 })} ETH.</p></header>
      <dl>{[['Last 24 hours', v.day] as const, ['Last 7 days', v.week] as const, ...(v.contest ? [['In the competition', v.contest] as const] : [])].map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{$(x.eth)}</dd><small>{many(x.trades)}</small></div>)}</dl>
      <figure><figcaption>Each day, for two weeks</figcaption><ol>{v.days.map(d => <li key={d.d} title={`${new Date(d.d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}: ${$(d.eth)}`}><b>{d.eth > 0 ? $(d.eth) : ''}</b><i style={{ height: `${Math.max(d.eth > 0 ? 3 : 0, (d.eth / most) * 100)}%` }} /><span>{new Date(d.d).getUTCDate()}</span></li>)}</ol></figure>
      {v.coins.length > 0 && <div className="vcoins"><h2>Most traded</h2><ol>{v.coins.map(c => <li key={c.address}><b>{names[c.address] ?? `${c.address.slice(0, 6)}…${c.address.slice(-4)}`}</b><span>{$(c.eth)}</span></li>)}</ol></div>}
      {over && <Pay api={api} usd={usd} k={key} />}
      <div className="vcoins"><button className="go alt" onClick={() => { keep(''); setKey(''); set(null) }}>Lock this page</button></div>
    </section>}</main>
  </div>
}
function Pay({ api, usd, k }: { api: string; usd: number; k: string }) {
  const [w, set] = useState<Winner[] | null>(null), [err, setErr] = useState(''), [done, setDone] = useState(-1)
  const go = async () => { setErr(''); try { const r = await fetch(`${api}/contest/winners`, { method: 'POST', body: JSON.stringify({ key: k }) }), j = await r.json(); if (!r.ok) throw new Error(j.error); set(j) } catch (e) { setErr((e as Error).message) } }
  return <div className="vcoins vpay"><h2>Winners</h2>{w ? <ol>{w.map(x => <li key={x.rank}><b>{x.rank}. {x.name}</b><span>${x.prize}{usd > 0 && `, ${(x.prize / usd).toFixed(4)} ETH`}</span><button className="go alt small" onClick={() => void navigator.clipboard.writeText(x.address).then(() => setDone(x.rank))}>{done === x.rank ? 'Copied' : 'Copy address'}</button></li>)}</ol>
    : <button className="go" onClick={() => void go()}>Show them</button>}{err && <p role="alert">{err}</p>}</div>
}
