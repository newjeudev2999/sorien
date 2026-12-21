// Candles made from the chain itself. Every trade in a launchpad pool is a Swap record on the pool manager,
// so prices and volume are read from there, with nobody in between. A coin is indexed the first time someone
// asks for its chart. After that only the new blocks are read. The result is kept in Redis for every visitor.
type Candle = [t: number, open: number, high: number, low: number, close: number, volume: number]
type State = { to: number; m1: Candle[]; m15: Candle[] }
type Json = Record<string, any>

const SWAP = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f'
const BACK = 5_000_000 // how far back the first read of a coin goes, about a week of blocks
const SPAN: Record<string, [tier: 'm1' | 'm15', seconds: number]> = { '1m': ['m1', 60], '5m': ['m1', 300], '15m': ['m15', 900], '1h': ['m15', 3600], '4h': ['m15', 14400], '1d': ['m15', 86400] }
const hex = (n: number) => `0x${n.toString(16)}`

export function createChainFeed(o: { rpc: string; manager: string; poolId: (token: string) => string; kv?: { url: string; token: string }; fetcher?: typeof fetch }) {
  const go = o.fetcher ?? fetch, mem = new Map<string, State>(), busy = new Map<string, Promise<State>>()
  async function rpc(calls: [string, unknown[]][]): Promise<Json[]> {
    const out: Json[] = []
    for (let i = 0; i < calls.length; i += 25) { // the node takes requests in batches, so they go in modest ones
      const part = calls.slice(i, i + 25), body = JSON.stringify(part.map(([method, params], k) => ({ jsonrpc: '2.0', id: k, method, params })))
      let r = await go(o.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
      // The public node asks callers to slow down now and then. Wait and try again, a little longer each time.
      for (let n = 1; r.status === 429 && n <= 4; n++) { await new Promise(f => setTimeout(f, 500 * n)); r = await go(o.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body }) }
      if (!r.ok) throw new Error(`chain ${r.status}`)
      const j = await r.json() as Json[]; for (let k = 0; k < part.length; k++) out.push(j.find(x => x.id === k) ?? {})
    }
    return out
  }
  async function kv(cmd: unknown[]) {
    if (!o.kv) return null
    const r = await go(o.kv.url, { method: 'POST', headers: { authorization: `Bearer ${o.kv.token}`, 'content-type': 'application/json' }, body: JSON.stringify(cmd) })
    return r.ok ? ((await r.json()) as Json).result ?? null : null
  }
  /** One pool's swaps between two blocks. The node caps how many records one request returns, so a busy stretch is split in two and tried again. */
  async function swaps(id: string, from: number, to: number): Promise<Json[]> {
    const [r] = await rpc([['eth_getLogs', [{ address: o.manager, topics: [SWAP, id], fromBlock: hex(from), toBlock: hex(to) }]]])
    if (Array.isArray(r.result)) return r.result
    if (to > from && /limit|too many|range|exceed/i.test(String(r.error?.message))) { const mid = Math.floor((from + to) / 2); return [...await swaps(id, from, mid), ...await swaps(id, mid + 1, to)] }
    throw new Error(String(r.error?.message ?? 'no logs'))
  }
  /** Swap records carry a block number, not a time. Block times are sampled along the range, closely over the last day, and the rest is read off the line between samples. */
  async function clock(from: number, to: number) {
    const near = Math.max(from, to - 700_000), marks = new Set<number>([from, to])
    for (let i = 1; i < 16; i++) marks.add(Math.round(from + ((near - from) * i) / 16))
    for (let i = 0; i < 56; i++) marks.add(Math.round(near + ((to - near) * i) / 56))
    const at = [...marks].sort((a, b) => a - b), rs = await rpc(at.map(b => ['eth_getBlockByNumber', [hex(b), false]])), ts = rs.map(r => parseInt(r.result?.timestamp ?? '0x0', 16))
    if (ts.length !== at.length || ts.some(t => !t)) throw new Error('no block time')
    return (b: number) => { let i = 1; while (i < at.length - 1 && at[i] < b) i++; const a0 = at[i - 1], a1 = at[i]; return ts[i - 1] + (a1 === a0 ? 0 : ((ts[i] - ts[i - 1]) * (b - a0)) / (a1 - a0)) }
  }
  function put(arr: Candle[], size: number, t: number, p: number, v: number) {
    const b = Math.floor(t / size) * size, last = arr[arr.length - 1]
    if (last && b <= last[0]) { last[2] = Math.max(last[2], p); last[3] = Math.min(last[3], p); last[4] = p; last[5] += v }
    else { const open = last ? last[4] : p; arr.push([b, open, Math.max(open, p), Math.min(open, p), p, v]) }
  }
  async function read(token: string): Promise<State> {
    const key = `sorien:feed:2:${token}`
    let s: State | null = mem.get(key) ?? null
    if (!s) { const saved = await kv(['GET', key]).catch(() => null); if (typeof saved === 'string') try { s = JSON.parse(saved) } catch { /* start again */ } }
    const latest = parseInt((await rpc([['eth_blockNumber', []]]))[0].result, 16); if (!latest) throw new Error('no block')
    s ??= { to: Math.max(0, latest - BACK), m1: [], m15: [] }
    if (latest <= s.to) return s
    const logs = await swaps(o.poolId(token), s.to + 1, latest)
    if (logs.length) {
      const when = await clock(parseInt(logs[0].blockNumber, 16), latest)
      for (const l of logs) {
        const d = String(l.data).slice(2), word = (i: number) => BigInt(`0x${d.slice(i * 64, i * 64 + 64)}`), eth = word(0), root = word(2); if (!root) continue
        // The pool states its price as a square root. Squared and turned over, it is ETH for one coin.
        const price = Number(((1n << 192n) * 10n ** 27n) / (root * root)) / 1e27, paid = eth >> 255n ? (1n << 256n) - eth : eth, t = when(parseInt(l.blockNumber, 16))
        if (!Number.isFinite(t) || !Number.isFinite(price) || t < 1e9) throw new Error('bad block time')
        put(s.m1, 60, t, price, Number(paid) / 1e18); put(s.m15, 900, t, price, Number(paid) / 1e18)
      }
    }
    s = { to: latest, m1: s.m1.slice(-1800), m15: s.m15.slice(-2900) }; mem.set(key, s); if (mem.size > 60) mem.delete(mem.keys().next().value!)
    await kv(['SET', key, JSON.stringify(s)]).catch(() => null)
    return s
  }
  /** A coin's candles at one of the six spans, or null when the chain has nothing for it yet. */
  return async function candles(token: string, interval: string): Promise<Candle[] | null> {
    const [tier, size] = SPAN[interval] ?? SPAN['1m'], k = token.toLowerCase()
    let job = busy.get(k); if (!job) { job = read(k).finally(() => busy.delete(k)); busy.set(k, job) }
    const base = (await job)[tier]; if (!base.length) return null
    const out: Candle[] = []; for (const c of base) { const b = Math.floor(c[0] / size) * size, last = out[out.length - 1]; if (last && last[0] === b) { last[2] = Math.max(last[2], c[2]); last[3] = Math.min(last[3], c[3]); last[4] = c[4]; last[5] += c[5] } else out.push([b, c[1], c[2], c[3], c[4], c[5]]) }
    return out.filter(c => c[0] > 1e9 && c.every(Number.isFinite)).sort((a, b) => a[0] - b[0]).slice(-300)
  }
}
