// Market data for the terminal: the coins that trade in launchpad pools, with their candles, trades and holders.
// Prices, volume, candles and trades come from GeckoTerminal. Holders, supply and creators come from the chain's explorer.
// Nothing here touches the vault. It only reads public data and shapes it for the app.
import { encodeAbiParameters, hexToString, keccak256, type Hex } from 'viem'

export type MarketCfg = { manager: string; launchHook: string; network?: string; dex?: string; explorer?: string; rpc?: string; vault?: string; geckoKey?: string }
type Json = Record<string, any>
const G = 'https://api.geckoterminal.com/api/v2', K = 'https://api.coingecko.com/api/v3/onchain'
const ZERO = '0x0000000000000000000000000000000000000000', DEAD = '0x000000000000000000000000000000000000dead'
/** A small square copy of a picture. Launch pictures are often over a thousand pixels wide and a list shows dozens of them. */
export const thumb = (u: string) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=128&h=128&fit=cover&output=webp`
const isAddr = (s: string) => /^0x[0-9a-f]{40}$/.test(s)
const IV: Record<string, [string, number]> = { '1m': ['minute', 1], '5m': ['minute', 5], '15m': ['minute', 15], '1h': ['hour', 1], '4h': ['hour', 4], '1d': ['day', 1] }

/** A decimal amount, as text or a number, in the smallest unit of an 18-decimal coin. */
export function wei(x: unknown) {
  const s = typeof x === 'number' || /e/i.test(String(x)) ? Number(x).toFixed(18) : String(x ?? '')
  if (!/^\d+(\.\d+)?$/.test(s)) return '0'
  const [i, f = ''] = s.split('.'); return BigInt(i + f.padEnd(18, '0').slice(0, 18)).toString()
}

/** The one pool a launchpad coin can trade in. The swap adapter works it out the same way. */
export const poolIdOf = (token: string, hook: string) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }], [ZERO, token as Hex, 0, 200, hook as Hex]))
/** Everything Pons has ever launched into: today's pools and the two older versions. */
const PONS = ['pons-v3', 'pons-v2-dex', 'pons-v2', 'pons-dot-family']
type OwnCandles = (token: string, interval: string) => Promise<[number, number, number, number, number, number][] | null>

let every = false
/** The vault can now trade through any Pons pool, so no coin is only for watching. */
export const openAll = (yes = true) => { every = yes }
/** Coins you can trade here come before the ones you can only watch. */
export const usable = (x: { pair?: string }, y: { pair?: string }) => every ? 0 : Number(x.pair != null) - Number(y.pair != null)
/** Money traded in the last six hours first. Coins nobody touched since follow, by their day. */
export const hottest = (x: { pair?: string; volume6hUsd?: number; volume24hUsd: number }, y: { pair?: string; volume6hUsd?: number; volume24hUsd: number }) => usable(x, y) || (y.volume6hUsd ?? 0) - (x.volume6hUsd ?? 0) || y.volume24hUsd - x.volume24hUsd
export function createMarket(cfg: MarketCfg, fetcher: typeof fetch = fetch, own?: OwnCandles) {
  const N = `${G}/networks/${cfg.network ?? 'robinhood'}`, dex = cfg.dex ?? 'pons-v3', B = cfg.explorer ?? 'https://robinhoodchain.blockscout.com/api/v2'
  const hook = cfg.launchHook.toLowerCase(), manager = cfg.manager.toLowerCase()
  const mem = new Map<string, { at: number; v: Json }>()
  /** Fetches with a short memory, and falls back to the last good answer when a source is busy. */
  async function get(url: string, ttl: number): Promise<Json> {
    const hit = mem.get(url); if (hit && Date.now() - hit.at < ttl * 1000) return hit.v
    try {
      const headers = { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; Sorien/1.0; +https://sorien.xyz)' }
      let r = await fetcher(url, { headers }), via = new URL(url).host
      // The free keyed lane has a small monthly allowance, so it is only spent when the open lane says to slow down.
      if (r.status === 429 && cfg.geckoKey && url.startsWith(G)) { r = await fetcher(K + url.slice(G.length), { headers: { ...headers, 'x-cg-demo-api-key': cfg.geckoKey } }); via += ', then ' + new URL(K).host }
      if (!r.ok) throw new Error(`${r.status} from ${via}`)
      const v = await r.json() as Json; mem.set(url, { at: Date.now(), v }); if (mem.size > 500) mem.delete(mem.keys().next().value!)
      return v
    } catch (e) { if (hit) return hit.v; throw e }
  }
  /** The one pool a launchpad coin can trade in. The swap adapter works it out the same way. */
  const poolId = (token: string) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }], [ZERO, token as Hex, 0, 200, hook as Hex]))

  let ethUsd = 0
  function coinOf(p: Json, tokens: Map<string, Json>) {
    const a = p.attributes, t = tokens.get(p.relationships?.base_token?.data?.id), address = String(t?.address ?? '').toLowerCase()
    if (!t || !isAddr(address)) return null
    const tx = a.transactions ?? {}, n = (x: unknown) => (x == null || !Number.isFinite(+x) ? 0 : +x), ours = String(a.address).toLowerCase() === poolId(address)
    // The vault trades one kind of pool: a Pons coin against ETH. Every other Pons pool can still be looked at, and says what it trades against.
    if (!ours && !PONS.includes(String(p.relationships?.dex?.data?.id ?? ''))) return null
    const inEth = n(a.base_token_price_native_currency), usd = ours ? n(a.quote_token_price_usd) : inEth ? n(a.base_token_price_usd) / inEth : 0, pair = String(tokens.get(p.relationships?.quote_token?.data?.id)?.symbol ?? '')
    if (usd) ethUsd = usd
    return {
      address, name: String(t.name ?? ''), symbol: String(t.symbol ?? ''), imageUrl: t.image_url && /^https:/.test(t.image_url) && !/missing/.test(t.image_url) ? thumb(t.image_url) : `/api/tokens/${address}/image?v=3`,
      priceUsd: n(a.base_token_price_usd), price: String((ours ? a.base_token_price_quote_token : null) ?? a.base_token_price_native_currency ?? '0'), marketCapUsd: n(a.market_cap_usd) || n(a.fdv_usd),
      volume24hUsd: n(a.volume_usd?.h24), volume1hUsd: n(a.volume_usd?.h1), volume6hUsd: n(a.volume_usd?.h6), change24hPct: a.price_change_percentage?.h24 == null ? null : n(a.price_change_percentage.h24),
      traders1h: n(tx.h1?.unique_traders ?? n(tx.h1?.buyers) + n(tx.h1?.sellers)), swaps: n(tx.h24?.buys) + n(tx.h24?.sells), launchedAt: Date.parse(a.pool_created_at) || undefined,
      liquidityUsd: n(a.reserve_in_usd), quote: { native: true, usd }, ...(ours ? {} : { pair: pair === 'WETH' ? 'ETH' : pair, against: String(tokens.get(p.relationships?.quote_token?.data?.id)?.address ?? '').toLowerCase(), pool: String(a.address).toLowerCase() }),
      // The market cap view needs the supply at once. It is worked out from the fully diluted value here, and the exact figure replaces it later.
      supply: n(a.fdv_usd) > 0 && n(a.base_token_price_usd) > 0 ? wei(Math.round(n(a.fdv_usd) / n(a.base_token_price_usd))) : undefined,
    }
  }
  type Coin = NonNullable<ReturnType<typeof coinOf>>
  async function pools(url: string, ttl = 15) {
    const j = await get(`${url}${url.includes('?') ? '&' : '?'}include=base_token,quote_token`, ttl), tokens = new Map<string, Json>((j.included ?? []).map((t: Json) => [t.id, t.attributes]))
    return ((Array.isArray(j.data) ? j.data : j.data ? [j.data] : []) as Json[]).map(p => coinOf(p, tokens)).filter(Boolean) as Coin[]
  }
  /** One row per coin. The pool the vault can trade wins, then the busiest one. */
  const uniq = (xs: Coin[]) => { const m = new Map<string, Coin>(); for (const c of xs) { const had = m.get(c.address); if (!had || (had.pair != null && (c.pair == null || c.volume24hUsd > had.volume24hUsd))) m.set(c.address, c) } return [...m.values()] }
  const ranked = async (sort: string, pages: number[]) => uniq((await Promise.all(pages.map(p => pools(`${N}/dexes/${dex}/pools?sort=${sort}&page=${p}`)))).flat())
  /** The busiest coins of the older Pons versions and the other pairs. They move slowly, so they are asked for once a minute, and a list never fails because of them. */
  const older = async (sort: string, page = 1) => (await Promise.all(PONS.filter(d => d !== dex).map(d => pools(`${N}/dexes/${d}/pools?sort=${sort}&page=${page}`, 60).catch(() => [] as Coin[])))).flat()
  const listedCoins = async (addrs: string[]) => addrs.length ? (await pools(`${N}/pools/multi/${addrs.slice(0, 30).map(poolId).join(',')}`, 8)).filter(c => c.pair == null) : []
  /** The Pons pool of a coin the vault can't trade: an older version, or a pair against something other than ETH. */
  const elsewhere = async (a: string) => uniq(await pools(`${N}/tokens/${a}/pools?page=1`, 60).catch(() => [])).find(c => c.address === a)
  const rpc = async (calls: [string, string][]) => {
    const r = await fetcher(cfg.rpc!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(calls.map(([to, data], id) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ to, data }, 'latest'] }))) })
    const j = await r.json() as Json[]; if (!Array.isArray(j)) throw new Error('The chain did not answer')
    return calls.map((_, i) => String(j.find(q => q.id === i)?.result ?? '0x'))
  }
  /** A coin nobody has traded yet is on no price feed. Its pool is still open on the chain, so it is read from there. */
  const bare = new Map<string, { at: number; c: Coin }>()
  async function fromChain(addrs: string[]): Promise<Coin[]> {
    if (!cfg.rpc || !addrs.length) return []
    // Asked for a few at a time, because the chain turns away big questions, and remembered for ten minutes, since nobody is trading these coins yet.
    const now = Date.now(), had = addrs.flatMap(a => { const h = bare.get(a); return h && now - h.at < 600_000 ? [h.c] : [] }), want = addrs.filter(a => !had.some(c => c.address === a)), out = [...had]
    for (let i = 0; i < want.length; i += 10) for (const got of await Promise.all([0, 5].map(k => want.slice(i + k, i + k + 5)).filter(g => g.length).map(g => readChain(g).catch(() => new Promise(ok => setTimeout(ok, 350)).then(() => readChain(g))).catch(() => [] as Coin[])))) for (const c of got) { out.push(c); bare.set(c.address, { at: now, c }) }
    if (bare.size > 2000) bare.clear()
    return out
  }
  async function readChain(addrs: string[]): Promise<Coin[]> {
    const slot = (a: string) => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [poolId(a), 6n])), out = await rpc(addrs.flatMap(a => [[manager, '0x1e2eaeaf' + slot(a).slice(2)], [a, '0x06fdde03'], [a, '0x95d89b41'], [a, '0x18160ddd']] as [string, string][]))
    if (!ethUsd) await pools(`${N}/dexes/${dex}/pools?sort=h24_tx_count_desc&page=1`).catch(() => [])
    const text = (h: string) => { try { const n = parseInt(h.slice(66, 130), 16); return hexToString(`0x${h.slice(130, 130 + n * 2)}`).slice(0, 60) } catch { return '' } }
    return addrs.flatMap((address, i) => {
      const [at, name, symbol, total] = out.slice(i * 4, i * 4 + 4), root = /^0x[0-9a-f]{64}$/i.test(at) ? BigInt(at) & ((1n << 160n) - 1n) : 0n, sym = text(symbol); if (!root || !sym) return []
      const price = 1 / (Number(root) / 2 ** 96) ** 2, supply = /^0x[0-9a-f]{1,64}$/i.test(total) ? BigInt(total) : 0n, priceUsd = price * ethUsd
      return [{ address, name: text(name), symbol: sym, imageUrl: `/api/tokens/${address}/image?v=3`, priceUsd, price: price.toFixed(24), marketCapUsd: priceUsd * Number(supply / 10n ** 18n), volume24hUsd: 0, volume1hUsd: 0, volume6hUsd: 0, change24hPct: null, traders1h: 0, swaps: 0, launchedAt: undefined, liquidityUsd: 0, quote: { native: true, usd: ethUsd }, supply: String(supply) }] as Coin[]
    })
  }
  /** The feeds list a brand new coin before they know its price. The chain knows it already. */
  const priced = async (xs: Coin[]) => { const bare = xs.filter(c => c.pair == null && !c.priceUsd).map(c => c.address).slice(0, 90); if (!bare.length) return xs; const m = new Map((await fromChain(bare).catch(() => [])).map(c => [c.address, c])); return xs.map(c => { const f = m.get(c.address); return f ? { ...f, name: c.name || f.name, imageUrl: c.imageUrl, launchedAt: c.launchedAt } : c }) }
  const byAddress = async (addrs: string[]): Promise<Coin[]> => {
    const want = [...new Set(addrs)].slice(0, 30), got = await priced(await listedCoins(want)), lost = () => want.filter(a => !got.some(c => c.address === a))
    if (lost().length) got.push(...await fromChain(lost()).catch(() => []))
    if (lost().length) got.push(...(await Promise.all(lost().slice(0, 6).map(elsewhere))).filter(Boolean) as Coin[])
    return got
  }
  /** The newest Pons coins, read from the chain as their pools open. Nothing is newer than this. */
  async function launches(): Promise<Coin[]> {
    if (!cfg.rpc) return []
    const ask = async (method: string, params: unknown[]) => { const r = await fetcher(cfg.rpc!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), j = await r.json() as Json; if (j.error) throw new Error(String(j.error.message)); return j.result }
    const head = parseInt(await ask('eth_blockNumber', []), 16), from = Math.max(0, head - 100_000), logs = await ask('eth_getLogs', [{ address: manager, topics: ['0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438', null, '0x' + '0'.repeat(64)], fromBlock: '0x' + from.toString(16), toBlock: '0x' + head.toString(16) }]) as Json[]
    // This chain puts no time on its logs, so a block's age is worked out from two blocks that do have one.
    const then = parseInt((await ask('eth_getBlockByNumber', ['0x' + from.toString(16), false]))?.timestamp ?? '0', 16) * 1000 || Date.now() - 13_500_000, pace = (Date.now() - then) / Math.max(1, head - from)
    const at = new Map<string, number>(); for (const l of logs) if (String(l.data).slice(154, 194).toLowerCase() === hook.slice(2)) at.set('0x' + String(l.topics[3]).slice(26).toLowerCase(), Date.now() - (head - parseInt(l.blockNumber, 16)) * pace)
    const newest = [...at.keys()].reverse().slice(0, 90), groups = [0, 30, 60].map(i => newest.slice(i, i + 30)).filter(g => g.length), got = (await Promise.all(groups.map(g => listedCoins(g).catch(() => [] as Coin[])))).flat(), known = await priced(got)
    const rest = await fromChain(newest.filter(x => !got.some(c => c.address === x))).catch(() => [])
    return [...known, ...rest].filter(c => at.has(c.address) && c.priceUsd > 0).map(c => ({ ...c, launchedAt: at.get(c.address) })).sort((x, y) => y.launchedAt! - x.launchedAt!)
  }
  /** Coins found by name on the chain's explorer, for the ones no price feed has heard of. */
  const byName = async (q: string) => { const j = await get(`${B}/tokens?${new URLSearchParams({ q, type: 'ERC-20' })}`, 60); return ((j.items ?? []) as Json[]).map(t => String(t.address_hash ?? t.address ?? '').toLowerCase()).filter(isAddr).slice(0, 20) }
  async function find(q: string) {
    if (isAddr(q)) return byAddress([q])
    const feed = (p: number) => pools(`${G}/search/pools?query=${encodeURIComponent(q)}&network=${cfg.network ?? 'robinhood'}&page=${p}`, 30).catch(() => [] as Coin[])
    const [a, b, named] = await Promise.all([feed(1), feed(2), byName(q).catch(() => [])]), known = uniq([...a, ...b]), more = named.filter(x => !known.some(c => c.address === x && c.pair == null))
    // A coin seen only in a pool we can't trade may also have one we can.
    const extra = more.length ? await listedCoins(more).catch(() => []) : [], bare = more.filter(x => !extra.some(c => c.address === x) && !known.some(c => c.address === x))
    return (await priced(uniq([...known, ...extra, ...await fromChain(bare).catch(() => [])]))).sort((x, y) => Number(y.symbol.toLowerCase() === q) - Number(x.symbol.toLowerCase() === q) || y.volume24hUsd - x.volume24hUsd)
  }

  async function tokens(q: URLSearchParams) {
    const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 40)), page = Math.min(5, Math.max(1, Number(q.get('page')) || 1)), sort = q.get('sort') ?? 'trending'
    const addrs = (q.get('addresses') ?? '').toLowerCase().split(',').filter(isAddr), search = (q.get('search') ?? '').trim().toLowerCase().slice(0, 60)
    if (addrs.length) return { tokens: await byAddress(addrs), page: 1, pages: 1 }
    if (search) return { tokens: (await find(search)).slice(0, limit), page: 1, pages: 1 }
    if (sort === 'new' && page === 1) { const fresh = await launches().catch(() => []); if (fresh.length) return { tokens: fresh.slice(0, limit), page, pages: 5 } }
    if (sort === 'new') return { tokens: await priced(uniq((await Promise.all([page * 2 - 1, page * 2].map(p => pools(`${N}/new_pools?page=${p}`)))).flat()).slice(0, limit)), page, pages: 5 }
    if (sort === 'volume') return { tokens: uniq((await Promise.all([ranked('h24_volume_usd_desc', [page * 2 - 1, page * 2]), older('h24_volume_usd_desc', page)])).flat()).sort((x, y) => usable(x, y) || y.volume24hUsd - x.volume24hUsd).slice(0, limit), page, pages: 5 }
    // Hot is what people are trading now. Page one looks at the busiest coins by swaps and by volume, so one big coin with few swaps is not missed.
    if (sort === 'trending' && page > 1) return { tokens: uniq((await Promise.all([ranked('h24_tx_count_desc', [page * 2 - 1, page * 2]), older('h24_volume_usd_desc', page)])).flat()).sort(hottest).slice(0, limit), page, pages: 5 }
    // Every other order is worked out here, over the most active coins.
    const all = uniq((await Promise.all([ranked('h24_tx_count_desc', [1, 2]), ranked('h24_volume_usd_desc', [1, 2]), older('h24_volume_usd_desc')])).flat())
    if (sort === 'trending') return { tokens: all.sort(hottest).slice(0, limit), page, pages: 5 }
    const key: Record<string, (c: Coin) => number> = { gainers: c => -(c.change24hPct ?? -Infinity), losers: c => c.change24hPct ?? Infinity, mcap: c => -c.marketCapUsd, hot: c => -c.volume1hUsd }
    const by = key[sort] ?? key.hot
    return { tokens: all.filter(c => sort === 'hot' || c.volume24hUsd > 0).sort((x, y) => usable(x, y) || by(x) - by(y)).slice(0, limit), page: 1, pages: 1 }
  }

  async function candles(a: string, interval: string) {
    // Our own candles, made from the chain, come first. The outside feed is the fallback.
    let note = ''; const mine = own ? await own(a, interval).catch(e => { note = String((e as Error)?.message ?? e).slice(0, 140); return null }) : null
    if (mine?.length) return { source: 'chain', candles: mine.map(([t, o, h, l, c, v]) => ({ t: t * 1000, open: String(o), high: String(h), low: String(l), close: String(c), volumeQuote: wei(v) })) }
    const [unit, every] = IV[interval] ?? IV['1m']
    const bars = (pool: string, cur: string) => get(`${N}/pools/${pool}/ohlcv/${unit}?aggregate=${every}&limit=300&currency=${cur}`, unit === 'minute' ? 20 : 60)
    let j = await bars(poolId(a), 'token').catch(e => { note = `${(e as Error).message}${note ? `; chain: ${note}` : ''}`; return null })
    // Another pair's candles are asked for in dollars and turned back into ETH, so every chart in the app speaks the same language.
    if (!j?.data?.attributes?.ohlcv_list?.length) { const c = await elsewhere(a); if (c?.pool && c.quote.usd) { const raw = await bars(c.pool, 'usd'), k = c.quote.usd; j = { data: { attributes: { ohlcv_list: ((raw.data?.attributes?.ohlcv_list ?? []) as number[][]).map(([t, ...x]) => [t, ...x.map(v => v / k)]) } } } } else if (!j) { if ((await fromChain([a]).catch(() => [])).length) return { source: 'none', candles: [] }; throw new Error(note) } }
    return { source: 'feed', note: note || undefined, candles: ((j.data?.attributes?.ohlcv_list ?? []) as number[][]).map(([t, o, h, l, c, v]) => ({ t: t * 1000, open: String(o), high: String(h), low: String(l), close: String(c), volumeQuote: wei(v) })).sort((x, y) => x.t - y.t) }
  }

  async function trades(a: string) {
    let j = await get(`${N}/pools/${poolId(a)}/trades`, 10).catch(() => null), k = 0
    if (!j?.data?.length) { const c = await elsewhere(a); if (c?.pool && c.quote.usd) { k = c.quote.usd; j = await get(`${N}/pools/${c.pool}/trades`, 10) } }
    return { trades: ((j?.data ?? []) as Json[]).slice(0, 100).map(({ id, attributes: x }) => {
      const isBuy = x.kind === 'buy', parts = String(id).split('_')
      return { id: Number(x.block_number) * 10000 + (Number(parts[3]) || 0), block: Number(x.block_number), t: Date.parse(x.block_timestamp), txHash: x.tx_hash, sender: String(x.tx_from_address).toLowerCase(), isBuy,
        quoteAmount: wei(k ? Number(x.volume_in_usd) / k : isBuy ? x.from_token_amount : x.to_token_amount), tokenAmount: wei(isBuy ? x.to_token_amount : x.from_token_amount), price: String(k ? Number(isBuy ? x.price_to_in_usd : x.price_from_in_usd) / k : isBuy ? x.price_to_in_currency_token : x.price_from_in_currency_token) }
    }) }
  }

  /** Who launched a coin and when. The coin itself is made by the launchpad, so the creator is whoever sent that transaction. */
  async function origin(a: string) {
    try {
      const info = await get(`${B}/addresses/${a}`, 86400), hash = info.creation_transaction_hash ?? info.creation_tx_hash
      if (!hash) return {}
      const tx = await get(`${B}/transactions/${hash}`, 86400)
      return { creator: String(tx.from?.hash ?? '').toLowerCase() || undefined, launchedAt: Date.parse(tx.timestamp) || undefined }
    } catch { return {} }
  }
  /** A coin's picture. The launchpad records it in the launch itself, so it is read from there. */
  async function picture(a: string) {
    const info = await get(`${B}/addresses/${a}`, 86400), hash = info.creation_transaction_hash ?? info.creation_tx_hash; if (!hash) return null
    const tx = await get(`${B}/transactions/${hash}`, 86400); let uri = tx.decoded_input?.parameters?.[0]?.value?.[2]
    // Coins launched through a wrapper keep the picture link deeper in the call, so it is read out of the raw bytes.
    if (typeof uri !== 'string' || !/^(ipfs|https):\/\//.test(uri)) {
      const raw = String(tx.raw_input ?? ''); let text = ''
      for (let i = 2; i + 1 < raw.length; i += 2) { const n = parseInt(raw.slice(i, i + 2), 16); text += n > 32 && n < 127 ? String.fromCharCode(n) : ' ' }
      const links = text.match(/(ipfs:\/\/|https:\/\/)[^\s"'<>]+/g) ?? []
      uri = links.find(l => l.startsWith('ipfs://') || /\/ipfs\//.test(l)) ?? links.find(l => /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(l))
    }
    if (typeof uri !== 'string') return null
    // The launchpad's own picture service hands back a small square, which is all a list needs.
    const cid = uri.startsWith('ipfs://') ? uri.slice(7).replace(/^ipfs\//, '').split(/[/?#]/)[0] : uri.match(/\/ipfs\/([A-Za-z0-9]{32,})/)?.[1]
    return cid ? `https://dbk-vercel.vercel.app/api/ipfs/content/${cid}?variant=card` : /^https:\/\//.test(uri) ? uri : null
  }
  async function holding(a: string) {
    const j = await get(`${B}/tokens/${a}/holders`, 30), items = (j.items ?? []) as Json[]
    const rows = items.map(h => ({ address: String(h.address?.hash ?? '').toLowerCase(), balance: String(h.value ?? '0'), supply: String(h.token?.total_supply ?? '0') }))
    const burned = rows.filter(r => r.address === ZERO || r.address === DEAD).reduce((s, r) => s + BigInt(r.balance), 0n)
    return { rows: rows.filter(r => r.address !== ZERO && r.address !== DEAD && r.address !== manager), burned, supply: rows[0]?.supply }
  }
  async function holders(a: string, limit: number) {
    const [{ rows }, token, { creator }] = await Promise.all([holding(a), get(`${B}/tokens/${a}`, 60), origin(a)]), supply = BigInt(token.total_supply ?? '0')
    return { holders: rows.slice(0, limit).map(r => ({ address: r.address, balance: r.balance, pct: supply ? Number((BigInt(r.balance) * 1_000_000n) / supply) / 10_000 : 0, isCreator: !!creator && r.address === creator })) }
  }
  /** The slow facts about one coin, which the lists leave out. */
  async function facts(a: string) {
    const [token, o, h] = await Promise.all([get(`${B}/tokens/${a}`, 60), origin(a), holding(a).catch(() => null)])
    return { address: a, holders: Number(token.holders_count ?? token.holder_count ?? 0), supply: String(token.total_supply ?? '0'), burned: String(h?.burned ?? 0n), ...o }
  }

  /** Reads balances and the supply straight from the chain, all in one request. */
  async function onChain(a: string, who: string[]) {
    const call = (id: number, data: string) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ to: a, data }, 'latest'] })
    const r = await fetcher(cfg.rpc!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([call(0, '0x18160ddd'), ...who.map((w, i) => call(i + 1, '0x70a08231' + w.slice(2).padStart(64, '0')))]) })
    const j = await r.json() as Json[], at = (i: number) => { const x = j.find(q => q.id === i)?.result; if (!/^0x[0-9a-f]+$/i.test(x ?? '')) throw new Error('The chain did not answer'); return BigInt(x) }
    return { supply: at(0), held: who.map((_, i) => at(i + 1)) }
  }
  /** Every coin sent where nobody can reach it, newest first. The totals come from balances, so they hold even if the list is cut short. */
  const listed = new Map<string, { key: string; at: number; full: boolean; list: Json[] }>()
  async function burns(a: string) {
    const who = [DEAD, ZERO, manager, ...(cfg.vault ? [cfg.vault.toLowerCase()] : [])]
    const totals = async () => {
      if (cfg.rpc) try { return { ...await onChain(a, who), sure: true } } catch { /* the explorer knows too */ }
      const j = await get(`${B}/tokens/${a}/holders`, 30), items = (j.items ?? []) as Json[]; if (!items[0]?.token?.total_supply) throw new Error('No supply')
      return { sure: false, supply: BigInt(items[0].token.total_supply), held: who.map(w => items.filter(h => String(h.address?.hash).toLowerCase() === w).reduce((s, h) => s + BigInt(h.value ?? 0), 0n)) }
    }
    const sent = async (to: string) => {
      const out: Json[] = []; let next: Json | null = {}
      for (let i = 0; i < 4 && next; i++) { const j: Json = await get(`${B}/addresses/${to}/token-transfers?${new URLSearchParams({ type: 'ERC-20', filter: 'to', token: a, ...Object.fromEntries(Object.entries(next).map(([k, v]) => [k, String(v)])) })}`, 3); out.push(...(j.items ?? [])); next = j.next_page_params ?? null }
      return out.filter(t => String(t.to?.hash).toLowerCase() === to && String(t.token?.address_hash ?? t.token?.address ?? a).toLowerCase() === a)
    }
    // The totals are asked for every time. The list is only fetched again when they move, or while it does not yet add up to them.
    const t = await totals(), gone = t.held[0] + t.held[1], key = `${t.supply}.${gone}`, had = listed.get(a)
    const history = async () => {
      if (had?.key === key && had.full && Date.now() - had.at < 300_000) return had.list
      const list = (await Promise.all([sent(DEAD), sent(ZERO)])).flat(), sum = list.reduce((s, x) => s + BigInt(x.total?.value ?? 0), 0n)
      listed.set(a, { key, at: Date.now(), full: sum >= gone, list }); return list
    }
    const [list, token, coin] = await Promise.all([history().catch(() => null), get(`${B}/tokens/${a}`, 60).catch(() => null), byAddress([a]).then(x => x[0] ?? null).catch(() => null)])
    return {
      supply: String(t.supply), dead: String(t.held[0] + t.held[1]), pool: String(t.held[2]), vault: cfg.vault && (t.sure || t.held[3] > 0n) ? String(t.held[3]) : undefined, holders: token ? Number(token.holders_count ?? token.holder_count ?? 0) || undefined : undefined,
      coin: coin && { priceUsd: coin.priceUsd, marketCapUsd: coin.marketCapUsd, liquidityUsd: coin.liquidityUsd, volume24hUsd: coin.volume24hUsd },
      burns: list && list.map(x => ({ amount: String(x.total?.value ?? '0'), from: String(x.from?.hash ?? '').toLowerCase(), at: Date.parse(x.timestamp), tx: String(x.transaction_hash ?? x.tx_hash ?? '') })).filter(x => /^\d+$/.test(x.amount) && x.amount !== '0').sort((x, y) => y.at - x.at),
    }
  }

  /** Answers a market request, or returns null when the path is not one of ours. `ttl` is how long the answer may be reused. */
  return async function market(path: string, q: URLSearchParams): Promise<{ status: number; body: unknown; ttl: number; stale?: number; to?: string } | null> {
    const m = /^\/tokens(?:\/(0x[0-9a-fA-F]{40})(?:\/(trades|holders|candles|image|burns))?)?\/?$/.exec(path); if (!m) return null
    const a = m[1]?.toLowerCase()
    try {
      if (!a) return { status: 200, body: await tokens(q), ttl: 20 }
      if (m[2] === 'image') { const to = await picture(a); return to ? { status: 302, body: '', ttl: 604800, to: q.get('full') ? to : thumb(to) } : { status: 404, body: { error: 'No picture' }, ttl: 3600 } }
      if (m[2] === 'burns') return { status: 200, body: await burns(a), ttl: 4, stale: 6 }
      if (m[2] === 'trades') return { status: 200, body: await trades(a), ttl: 12 }
      if (m[2] === 'candles') return { status: 200, body: await candles(a, q.get('interval') ?? '1m'), ttl: (q.get('interval') ?? '1m') === '1m' ? 30 : 120 }
      if (m[2] === 'holders') return { status: 200, body: await holders(a, Math.min(50, Number(q.get('limit')) || 10)), ttl: 30 }
      return { status: 200, body: await facts(a), ttl: 60 }
    } catch (e) { return { status: 502, body: { error: 'Market data is not loading', why: String((e as Error)?.message ?? e).slice(0, 120) }, ttl: 0 } }
  }
}
