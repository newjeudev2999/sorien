import { RP_ID, TOKEN } from './site'
import type { Board, ContestCfg, Me } from './contest'
import { FAKE, isFake, isOurs, worse } from './guard'
import { useSyncExternalStore } from 'react'
import { hexToBytes, createPublicClient, createWalletClient, defineChain, formatEther, http, encodeAbiParameters, isAddress, keccak256, parseAbiItem, concat, toHex, type Hex, type PublicClient } from 'viem'
import { hottest, createMarket, openAll, usable } from './market'
import { cut, nextLeg, RETRY, shrink, sold, stopAt, type Exit } from './exits'
import { GONE, LATE, limit, split, waits, type Quiet } from './quiet'
import { privateKeyToAccount } from 'viem/accounts'
import { Chain, balances, gateAbi, routed, type Contracts, type Venues } from './zk/chain'
import { ETH, complete, depositBlinding, depositPartial, deriveAccount, encryptNote, nullifierOf, parseAddress, partialOf, toAddress, type Note, type Signer, type View } from './zk/core'
import { pickNotes, prove, type Action, type Prover } from './zk/prove'

export type Coin = { /** What it trades against, when that isn't an ETH pool the vault can use. Such a coin can be watched but not traded. */ pair?: string; /** The address of that other side. */ against?: string; pool?: string; creator?: string; liquiditySealed?: boolean; volume1hUsd?: number; volume6hUsd?: number; traders1h?: number; swaps?: number; supply?: string; burned?: string; launchedAt?: number; liquidityUsd?: number; graduation?: { stage: string; progressBps: number }; address: Hex; name: string; symbol: string; imageUrl: string | null; priceUsd: number; price: string; marketCapUsd: number; volume24hUsd: number; change24hPct: number | null; holders?: number; quote: { native: boolean; usd: number } }
export type Trade = { id: number; t: number; txHash: string; sender: string; isBuy: boolean; quoteAmount: string; tokenAmount: string; price: string; block?: number }
export type Holder = { address: string; balance: string; pct: number; isCreator: boolean }
export type Candle = { t: number; open: string; high: string; low: string; close: string }
type Config = { chainId: number; rpc: string; api?: string; sizes?: string[]; manager?: Hex; launchHook?: Hex; relayer: string | null; contracts: Contracts | null; /** The vault before this one. */ old?: Contracts & { sizes: string[] }; venues?: Venues; contest?: ContestCfg }
export type Info = { relayer: Hex; fees: { trade: bigint; enter: bigint; ride: bigint }; nextFerry: number; waiting: Record<string, number>; cap: bigint; exposure: bigint; feeBps: bigint; minRiders: bigint; ferries: bigint; paused: boolean; flowRoom?: bigint }
export type Ticket = { /** Which account boarded. Missing on older tickets, which were all the first. */ bag?: number; id: string; size: string; to: Hex; nullifiers: string[]; state: 'waiting' | 'left' | 'gone' }
/** What a coin cost you, kept only on this device. cost and qty are in wei; realized is ETH made or lost on sells, and out is what the sold part had cost. */
export type Basis = { cost: bigint; qty: bigint; realized: bigint; out?: bigint; symbol?: string }
export type Rules = { coin: Hex; symbol: string; dip: number; spend: string; times: number; profit: number; stop: number; ref: number; bought: number; entries: number[]; on: boolean }
export type Sort = 'trending' | 'volume' | 'new' | 'gainers' | 'losers' | 'mcap'
/** The deposit and withdrawal sizes the vault accepts, in ETH. The site's config can replace them. */
export let SIZES = ['0.005', '0.02', '0.05']

const swapEvent = parseAbiItem('event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)')
/** The one pool a launchpad coin trades in. */
const poolId = (token: Hex, hook: Hex) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }], ['0x0000000000000000000000000000000000000000', token, 0, 200, hook]))

const json = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))
const unjson = (s: string) => JSON.parse(s, (_, v) => (typeof v === 'string' && /^-?\d{1,80}n$/.test(v) ? BigInt(v.slice(0, -1)) : v))
const session = {
  get(): Hex | null { try { const v = sessionStorage.getItem('sorien.session'); return v && /^0x[0-9a-f]{64}$/i.test(v) ? (v as Hex) : null } catch { return null } },
  set(v: Hex | null) { try { v ? sessionStorage.setItem('sorien.session', v) : sessionStorage.removeItem('sorien.session') } catch { /* private mode */ } },
}
// Earlier builds kept a raw key on the device. Passkeys replace it, so it is wiped.
try { localStorage.removeItem('sorien.seed') } catch { /* private mode */ }

// The passkey's PRF output is the account. Same passkey, same salt, same account, on every synced device.
const SALT = new TextEncoder().encode('sorien.account.v1')
const NO_PRF = 'This passkey can\'t hold a Sorien account. Use an up-to-date Safari, Chrome or Edge, with iCloud Keychain, Google Password Manager or another manager that supports passkey extensions.'
const rand = () => crypto.getRandomValues(new Uint8Array(32))
const prfOf = (c: Credential | null) => (c as PublicKeyCredential | null)?.getClientExtensionResults() as { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } } | undefined
export const passkeysWork = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials
const friendly = (e: unknown) => { const n = (e as Error)?.name; return n === 'NotAllowedError' ? 'The passkey request was cancelled or timed out.' : n === 'InvalidStateError' ? 'This device already has a Sorien passkey. Sign in with it instead.' : (e as Error)?.message || 'The passkey did not work.' }

const disk = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem('sorien.' + k); return v ? unjson(v) : d } catch { return d } },
  set(k: string, v: unknown) { try { localStorage.setItem('sorien.' + k, json(v)) } catch { /* private mode */ } },
}
/** What a trade brought in and what went out for it. */
export type Moved = { got: bigint; paid: bigint }
/** One of the accounts behind a passkey. `n` picks its keys and never changes. The name stays on this device. */
export type Bag = { n: number; name: string }
export const MAX_BAGS = 10
/** The first account keeps the keys and the saved data it always had. */
const slot = (n: number) => (n ? 10 + n * 2 : 0), own = (k: string, n: number) => (n ? `${k}.${n}` : k)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** An amount as it reads in the activity list. */
const brief = (n: bigint) => Number(formatEther(n)).toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 4 })
/** ETH left at a link. Its key is worked out from your passkey, so you can take an unopened one back from any device. */
export type Gift = { i: number; amount: string; at: number; state: 'making' | 'waiting' | 'opened' | 'back' }
export type GiftIn = { key: Hex; state: 'looking' | 'none' | 'ready' | 'gone'; amount: bigint; own: boolean; fresh: boolean }
/** The key sits after the # of the link. Browsers never send that part to a server. */
const giftLink = (key: Hex) => `${/(^|\.)sorien\.xyz$/.test(location.hostname) ? 'https://alpha.sorien.xyz' : location.origin}/gift#${btoa(String.fromCharCode(...hexToBytes(key))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
const giftAt = (): Hex | null => { try { const k = /^\/gift\/?$/.test(location.pathname) ? /^#([\w-]{43})$/.exec(location.hash)?.[1] : null; return k ? toHex(Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))) : null } catch { return null } }
class Store {
  cfg!: Config; pub!: PublicClient; chain: Chain | null = null
  coins: Coin[] = []; coin: Coin | null = null; coinsError = ''
  /** Our own coin, kept at the top of the list. */
  ours: Coin | null = null
  /** The coin a shared link asked for. It is taken out of the address bar once read, so it does not follow you around. */
  linked = (() => { try { const u = new URL(location.href), a = u.searchParams.get('coin'); if (!a) return null; u.searchParams.delete('coin'); history.replaceState(history.state, '', u); return isAddress(a, { strict: false }) ? (a as Hex) : null } catch { return null } })()
  info: Info | null = null
  // The account key lives only in this tab's memory and session. A passkey brings it back.
  seed: Hex | null = session.get()
  hasPasskey = (() => { try { return localStorage.getItem('sorien.passkey') === '1' } catch { return false } })()
  // Several accounts can live behind one passkey. Their keys share nothing an outsider could match up.
  bags: Bag[] = [{ n: 0, name: 'Main' }]; bag = 0; purse: Record<number, { notes: Note[]; pocket: Note[] }> = {}
  get notes() { return this.purse[this.bag]?.notes ?? [] }
  get pocket() { return this.purse[this.bag]?.pocket ?? [] }
  private books: Record<number, Record<string, Basis>> = {}
  private book(n: number) { return (this.books[n] ??= disk.get<Record<string, Basis> | null>(own('basis', n), null) ?? {}) }
  get basis() { return this.book(this.bag) }
  allTickets: Ticket[] = disk.get<Ticket[] | null>('tickets', null) ?? []
  get tickets() { return this.allTickets.filter(t => (t.bag ?? 0) === this.bag) }
  private plans: Record<number, Rules | null> = {}
  private rulesOf(n: number) { return n in this.plans ? this.plans[n] : (this.plans[n] = disk.get<Rules | null>(own('rules', n), null)) }
  get rules() { return this.rulesOf(this.bag) }
  private logs: Record<number, { at: number; text: string }[]> = {}
  private logOf(n: number) { return (this.logs[n] ??= disk.get<{ at: number; text: string }[] | null>(own('log', n), null) ?? []) }
  get log() { return this.logOf(this.bag) }
  get boxIndex() { return disk.get<number | null>(own('box', this.bag), null) ?? 0 }
  quiet: Quiet | null = disk.get('quiet', null); exits: Exit[] = disk.get<Exit[] | null>('exits', null) ?? []
  step = ''; synced = false; syncError = ''; private misses = 0; v = 0
  private subs = new Set<() => void>(); private agentBusy = false
  subscribe = (f: () => void) => { this.subs.add(f); return () => this.subs.delete(f) }
  bump() { this.v++; this.subs.forEach(f => f()) }

  /** Looking at the previous vault, to take money out of it. Lasts until the tab closes or the person goes back. */
  old = (() => { try { return sessionStorage.getItem('sorien.old') === '1' } catch { return false } })()
  visit(old: boolean) { try { if (old) sessionStorage.setItem('sorien.old', '1'); else sessionStorage.removeItem('sorien.old') } catch { /* private window */ } location.reload() }
  /** Whether this vault can go through any pool. The first one knew a single kind. */
  get open() { return !!this.cfg?.contracts && routed(this.cfg.contracts) }
  /** A coin that can be watched here but not traded. */
  closed(c: Coin) { return c.pair != null && !this.open }
  /** ETH still sitting in the previous vault. Looked up once, after this vault has been read. */
  left = 0n; leftCoins = false; private asked = false; private seen = false; private tries = 0
  /** What the balance card says about the previous vault: still looking, found something, nothing there, or couldn't look. */
  get before(): 'none' | 'looking' | 'found' | 'empty' | 'failed' { return !this.cfg?.old || !this.seed ? 'none' : this.left > 0n || this.leftCoins ? 'found' : this.seen ? 'empty' : this.tries > 2 ? 'failed' : 'looking' }
  private async lookBack() {
    if (this.asked || !this.cfg.old || !this.seed) return; this.asked = true
    try {
      const was = new Chain(this.pub, this.cfg.old, this.cfg.chainId); await was.sync(); const seed = this.seed; let eth = 0n, coins = false
      for (const { n } of this.bags) for (const v of [this.acct(n).main.view, this.acct(n).agent.view]) { await was.prepare(v); for (const x of was.notes(v)) if (same(x.token, ETH)) eth += x.amount; else coins = true }
      if (this.seed === seed) { this.left = eth; this.leftCoins = coins; this.seen = true; this.bump() }
    } catch { this.asked = false; this.tries++; this.bump() }
  }

  async start() {
    const early = (globalThis as { __early?: { cfg?: Promise<unknown> } }).__early
    this.cfg = (early?.cfg && await early.cfg.catch(() => null)) || await (await fetch('/config.json')).json(); if (this.cfg.sizes?.length) SIZES = this.cfg.sizes
    if (this.old && this.cfg.old) { SIZES = this.cfg.old.sizes; this.cfg = { ...this.cfg, contracts: this.cfg.old, relayer: this.cfg.relayer && this.cfg.relayer + '/old', old: undefined } } else this.old = false
    openAll(this.open)
    const chain = defineChain({ id: this.cfg.chainId, name: 'Robinhood Chain', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [this.cfg.rpc] } } })
    this.pub = createPublicClient({ chain, transport: http(this.cfg.rpc, { batch: true, retryCount: 4, retryDelay: 250, timeout: 15_000 }) }) as PublicClient
    if (this.cfg.contracts) this.chain = new Chain(this.pub, this.cfg.contracts, this.cfg.chainId)
    if (this.chain && this.cfg.venues) this.chain.venues = this.cfg.venues
    this.loadBags(); this.bump(); void this.loadCoins(); void this.refresh()
    // The terminal opens on $SORI, unless a link named another coin.
    const first = this.linked; void (first ? this.byAddress([first]) : Promise.resolve([] as Coin[])).then(([c]) => { if (c && !this.coin) this.coin = c; return this.loadOurs() }).then(() => { this.coin ??= this.ours ?? this.coins[0] ?? null; this.settled = true; this.bump() })
    setInterval(() => { if (!document.hidden) void this.loadOurs() }, 15_000)
    setInterval(() => { if (!document.hidden) void this.loadCoins() }, 20_000); setInterval(() => void this.refresh(), 8_000); setInterval(() => void this.agent(), 12_000); setInterval(() => void this.keepCount(), 90_000); setInterval(() => void this.quietTick(), 2_000)
    try { new Worker(new URL('./tick.ts', import.meta.url), { type: 'module' }).onmessage = () => { void this.exitTick(); void this.quietTick() } } catch { setInterval(() => void this.exitTick(), 4_000) }
    // Another tab may be running or changing the same order.
    window.addEventListener('storage', e => { if (e.key === 'sorien.exits') { this.exits = disk.get<Exit[] | null>('exits', null) ?? []; this.bump() } if (e.key === 'sorien.quiet') { this.quiet = disk.get('quiet', null); this.bump() } if (e.key?.startsWith('sorien.basis')) { this.books = {}; this.bump() } if (e.key === 'sorien.bags') this.loadBags(); if (e.key === 'sorien.tickets') { this.allTickets = disk.get<Ticket[] | null>('tickets', null) ?? []; this.bump() } })
  }
  private direct?: ReturnType<typeof createMarket>
  /** Reads market data from this site's own feed. If the feed is busy or down, the same data is read straight from its sources on this device, so lists and charts keep working. */
  private async feed(path: string): Promise<{ ok: boolean; json: () => Promise<any> }> {
    const early = (globalThis as { __early?: { coins?: Promise<Response> | null; ours?: Promise<Response> | null } }).__early
    if (early?.ours && path === `/tokens?addresses=${TOKEN.ca}`) { const p = early.ours; early.ours = null; try { const r = await p; if (r.ok) return r } catch { /* ask again below */ } }
    if (early?.coins && path === '/tokens?sort=trending&limit=100') { const p = early.coins; early.coins = null; try { const r = await p; if (r.ok) return r } catch { /* ask again below */ } }
    try { const r = await fetch(`${this.api}/api${path}`); if (r.ok || (r.status < 500 && r.status !== 429)) return r } catch { /* fall through to the sources */ }
    const { manager, launchHook } = this.cfg ?? {}; if (!manager || !launchHook) return { ok: false, json: async () => ({}) }
    this.direct ??= createMarket({ manager, launchHook, rpc: this.cfg.rpc })
    const u = new URL(path, 'http://x'), hit = await this.direct(u.pathname, u.searchParams).catch(() => null)
    return { ok: hit?.status === 200, json: async () => hit?.body ?? {} }
  }
  /** Where market data comes from. Empty means this site's own relayer. */
  private get api() { return this.cfg.api ?? '' }
  sort: Sort = 'trending'; page = 1; pages = 1; more = false; private head = 0
  private listOf(j: unknown) { return ((Array.isArray(j) ? j : (j as { tokens?: Coin[] }).tokens ?? Object.values(j as object).find(Array.isArray) ?? []) as Coin[]).filter(c => c.quote?.native && isAddress(c.address, { strict: false })).map(c => { if (c.against && this.chain) this.chain.hints.set(c.address.toLowerCase(), c.against as Hex); return { ...c, ...this.factsBy.get(c.address.toLowerCase()) } }) }
  /** Every launchpad coin paired with ETH, a page at a time, in the order you picked. */
  async loadCoins(search?: string) {
    try {
      const q = search ? `search=${encodeURIComponent(search)}&` : ''
      const r = await this.feed(`/tokens?${q}sort=${search ? 'volume' : this.sort}&limit=100`); if (!r.ok) throw new Error()
      const j = await r.json(), native = this.listOf(j)
      this.coinsError = ''
      if (search) return native
      // Keep whatever pages were already scrolled in; the first page is the one that moves.
      const rest = this.coins.slice(this.head).filter(c => !native.some(n => same(n.address, c.address)))
      this.head = native.length; this.coins = this.inOrder([...native, ...rest]); this.pages = Number((j as { pages?: number }).pages ?? 1); this.more = this.page < this.pages
      const cur = this.coin && this.coins.find(c => same(c.address, this.coin!.address)); if (cur) this.coin = cur; else if (!this.coin && this.settled) this.coin = native[0] ?? null
    } catch { this.coinsError = 'Prices are not loading. Retrying.' }
    this.bump(); return this.coins
  }
  private settled = false
  private async loadOurs() { if (!TOKEN.ca) return; const [c] = await this.byAddress([TOKEN.ca]); if (c) { this.ours = c; if (this.coin && isOurs(this.coin)) this.coin = c; this.bump() } }
  /** Pages are read at different moments, so the joined list is put back in order. */
  private inOrder(xs: Coin[]) { return this.sort === 'trending' ? xs.sort(hottest) : this.sort === 'volume' ? xs.sort((x, y) => usable(x, y) || y.volume24hUsd - x.volume24hUsd) : xs }
  private paging = false
  async loadMore() {
    if (this.paging || !this.more) return; this.paging = true
    try {
      const r = await this.feed(`/tokens?sort=${this.sort}&limit=100&page=${this.page + 1}`); if (!r.ok) throw new Error()
      const j = await r.json(), add = this.listOf(j).filter(c => !this.coins.some(x => same(x.address, c.address)))
      this.page++; this.pages = Number((j as { pages?: number }).pages ?? this.pages); this.more = this.page < this.pages; this.coins = this.inOrder([...this.coins, ...add])
    } catch { /* the next scroll tries again */ } finally { this.paging = false; this.bump() }
  }
  /** One page of coins paired with ETH, in any order, without touching the main list. */
  async list(sort: Sort | 'hot', limit = 40) { const r = await this.feed(`/tokens?sort=${sort}&limit=${limit}`); if (!r.ok) throw new Error(); return this.listOf(await r.json()) }
  private factsBy = new Map<string, Partial<Coin>>()
  /** The slow facts about one coin: holders, supply, who launched it and when. The lists leave these out. */
  async facts(a: Hex) {
    try {
      const r = await this.feed(`/tokens/${a.toLowerCase()}`); if (!r.ok) return
      const { holders, supply, burned, creator, launchedAt } = await r.json() as Partial<Coin>, f = Object.fromEntries(Object.entries({ holders, supply, burned, creator, launchedAt }).filter(([, v]) => v != null)) as Partial<Coin>
      this.factsBy.set(a.toLowerCase(), f); for (const c of [this.coin, ...this.coins]) if (c && same(c.address, a)) Object.assign(c, f)
      this.bump()
    } catch { /* the panel shows a dash until this loads */ }
  }
  /** Fresh data for specific coins, by address. */
  async byAddress(addrs: string[]) { if (!addrs.length) return []; try { const r = await this.feed(`/tokens?addresses=${addrs.slice(0, 30).map(a => a.toLowerCase()).join(',')}`); return r.ok ? this.listOf(await r.json()) : [] } catch { return [] } }
  async sortBy(x: Sort) { if (x === this.sort) return; this.sort = x; this.page = 1; this.head = 0; this.coins = []; this.bump(); await this.loadCoins() }

  private tape = new Map<string, { at: number; base: Trade[]; from: bigint }>(); private swaps = new Map<number, Trade>()
  /** A coin's latest trades. The history is refreshed every 15 seconds, and anything newer is read straight from the chain. */
  async trades(a: Hex): Promise<Trade[]> {
    const k = a.toLowerCase(); let s = this.tape.get(k)
    if (!s || Date.now() - s.at > 15_000) {
      const r = await this.feed(`/tokens/${k}/trades?limit=100`).catch(() => null)
      if (r?.ok) {
        const base = ((await r.json()).trades ?? []) as Trade[], top = base.reduce((m, t) => Math.max(m, t.block ?? 0), 0)
        s = { at: Date.now(), base, from: top ? BigInt(top + 1) : s?.from ?? 0n }; this.tape.set(k, s)
      } else if (!s) throw new Error()
    }
    const live = await this.tail(a, s!).catch(() => [] as Trade[]), seen = new Set(s!.base.map(t => t.txHash))
    return [...live.filter(t => !seen.has(t.txHash)), ...s!.base].sort((x, y) => y.t - x.t).slice(0, 100)
  }
  /** Swaps in a coin's pool that are newer than the history, read from the pool manager's own records. */
  private async tail(a: Hex, s: { from: bigint }): Promise<Trade[]> {
    const { manager, launchHook } = this.cfg; if (!manager || !launchHook) return []
    if (!s.from) { const now = await this.pub.getBlockNumber(); s.from = now > 4000n ? now - 4000n : 1n }
    const logs = await this.pub.getLogs({ address: manager, event: swapEvent, args: { id: poolId(a, launchHook) }, fromBlock: s.from }), abs = (x: bigint) => (x < 0n ? -x : x)
    return Promise.all(logs.slice(-40).map(async l => {
      const id = Number(l.blockNumber) * 10000 + l.logIndex, hit = this.swaps.get(id); if (hit) return hit
      const [tx, b] = await Promise.all([this.pub.getTransaction({ hash: l.transactionHash }), this.pub.getBlock({ blockNumber: l.blockNumber })]), eth = l.args.amount0 ?? 0n, coin = l.args.amount1 ?? 0n
      const t: Trade = { id, block: Number(l.blockNumber), t: Number(b.timestamp) * 1000, txHash: l.transactionHash, sender: tx.from.toLowerCase(), isBuy: eth < 0n, quoteAmount: abs(eth).toString(), tokenAmount: abs(coin).toString(), price: String(Number(abs(eth)) / (Number(abs(coin)) || 1)) }
      this.swaps.set(id, t); return t
    }))
  }
  private pace?: number
  /** Every swap in these coins' pools since a block, in one read. The first read reaches back about 40 minutes. */
  async swapsOf(coins: Hex[], from?: bigint) {
    const { manager, launchHook } = this.cfg; if (!manager || !launchHook || !coins.length) return { next: from, list: [] }
    const head = await this.pub.getBlockNumber({ cacheTime: 0 }), back = (n: bigint) => (head > n ? head - n : 1n), start = from == null || head - from > 18_000n ? back(18_000n) : from
    if (start > head) return { next: start, list: [] }
    const ids = new Map(coins.map(c => [poolId(c, launchHook), c.toLowerCase()])), logs = await this.pub.getLogs({ address: manager, event: swapEvent, args: { id: [...ids.keys()] }, fromBlock: start, toBlock: head })
    // This chain puts no time on its logs, so a trade's age comes from how many blocks ago it was.
    this.pace ??= await Promise.all([this.pub.getBlock({ blockNumber: head }), this.pub.getBlock({ blockNumber: back(20_000n) })]).then(([a, b]) => Number(a.timestamp - b.timestamp) * 1000 / Math.max(1, Number(a.number - b.number))).catch(() => undefined)
    const now = Date.now(), pace = this.pace || 135
    return { next: head + 1n, list: logs.map(l => { const eth = Number(l.args.amount0 ?? 0n) / 1e18; return { id: `${l.transactionHash}.${l.logIndex}`, token: ids.get(l.args.id!)!, isBuy: eth < 0, eth: Math.abs(eth), t: Math.round(now - Number(head - l.blockNumber!) * pace) } }) }
  }
  async holders(a: Hex): Promise<Holder[]> { const r = await this.feed(`/tokens/${a.toLowerCase()}/holders?limit=10`); if (!r.ok) throw new Error(); return ((await r.json()).holders ?? []) as Holder[] }
  get vaultAddrs() { const c = this.cfg?.contracts; return c ? [c.vault, c.adapter, c.gate, this.info?.relayer].filter(Boolean).map(x => String(x).toLowerCase()) : [] }
  async candles(a: Hex, interval: string): Promise<Candle[]> {
    const r = await this.feed(`/tokens/${a.toLowerCase()}/candles?interval=${interval}&limit=300`); if (!r.ok) throw new Error()
    const j = await r.json(); return (Array.isArray(j) ? j : Object.values(j).find(Array.isArray) ?? []) as Candle[]
  }
  async call(path: string, b?: unknown) {
    if (!this.cfg.relayer) throw new Error('Private trading is not open yet')
    let r: Response
    try { r = await fetch(this.cfg.relayer + path, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: json(b) } : undefined) } catch { throw new Error('The relayer is not answering. Your balance is safe, try again in a minute.') }
    const j = unjson(await r.text()); if (!r.ok) throw Object.assign(new Error(ERR[j.error] ?? j.error), { status: r.status }); return j
  }
  // ---------- the contest ----------
  board: Board | null = null; boardBad = false; mine: Record<number, Me | undefined> = {}
  get entry_() { return this.mine[this.bag] }
  /** Proves to the scorer that later requests come from the same account. It opens nothing else. */
  private pass(n: number) { return keccak256(concat([toHex(this.acct(n).main.view.noteKey), toHex('sorien.contest')])) }
  private card(n: number) { return { address: toAddress(this.acct(n).main.view), key: this.pass(n) } }
  async loadBoard() {
    if (!this.cfg?.contest || !this.cfg.relayer || this.old) return
    try { this.board = await this.call('/contest'); this.boardBad = false } catch { this.boardBad = true }
    if (this.seed && this.board?.phase !== 'soon') { const n = this.bag; try { this.mine[n] = await this.call('/contest/me', this.card(n)); if (this.mine[n]?.in) await this.count(n) } catch { /* next time */ } }
    this.bump()
  }
  /** Keeps every account that has entered up to date, whichever page is open, so quiet orders and exit plans are counted too. */
  async keepCount() {
    if (!this.seed || !this.cfg?.contest || !this.cfg.relayer || this.old || !this.chain || this.step || document.hidden) return; const { start, end } = this.cfg.contest, t = Date.now(); if (!start || !end || t < start || t > end + 86_400_000) return
    if (!this.board || this.board.phase === 'soon' || this.board.since == null) try { this.board = await this.call('/contest') } catch { return }
    for (const { n } of this.bags) try { if (!this.mine[n]) this.mine[n] = await this.call('/contest/me', this.card(n)); if (this.mine[n]?.in) await this.count(n) } catch { /* next time */ }
  }
  /** Shows the scorer which trades are ours. Only trades are named: never deposits, withdrawals or balances. */
  private async count(n: number, name?: string) {
    const since = this.board?.since; if (since == null && !name) return
    const v = this.acct(n).main.view; await this.chain!.prepare(v); const legs = since == null ? [] : this.chain!.legs(v, since), m = this.mine[n]
    if (!name && m?.in && legs.length <= m.claimed) return
    // The newest ones are enough when the rest are already in. They go in parts, since a busy account can have thousands.
    legs.sort((x, y) => x.i - y.i); const todo = !name && m?.in && legs.length - m.claimed < 300 ? legs.slice(-300) : legs
    for (let i = 0; i === 0 || i < todo.length; i += 300) this.mine[n] = await this.call('/contest/claim', { ...this.card(n), ...(i ? {} : { name }), claims: todo.slice(i, i + 300) }); this.bump()
  }
  enterContest = async (name: string) => { await this.refresh(); this.board = await this.call('/contest'); await this.count(this.bag, name || ' ') }
  /** The biggest single piece of $SORI in this account. The hold is measured on one piece, so it has to be big enough alone. */
  get heldNote() { const t = this.cfg?.contest?.token; if (!t) return null; const min = BigInt(this.cfg.contest!.holdMin) * 10n ** 18n; return this.notes.filter(n => same(n.token, t) && n.amount >= min).sort((a, b) => a.index! - b.index!)[0] ?? null }
  /** Proves the hold with a real proof for a sale that can never happen: it asks for more ETH than exists. It is checked and thrown away. */
  showHold = () => this.run(async say => {
    const n = this.heldNote, c = this.cfg.contest!, n0 = this.bag, signer = this.acct(n0).main.owner; if (!n) throw new Error('You don’t hold enough SORI in one piece yet'); await this.refresh(); say('Making the proof')
    const r = await prove({ chainId: this.cfg.chainId, vault: this.cfg.contracts!.vault, signer, tree: this.chain!.tree, token: n.token, inputs: [n], routed: true, action: { kind: 'swap', amount: BigInt(c.holdMin) * 10n ** 18n, tokenOut: ETH, minOut: 1n << 200n, deadline: BigInt(Math.floor(Date.now() / 1000) + 600), maxFeeBps: this.info?.feeBps ?? 50n, route: await this.chain!.route(n.token, false) } }, this.prover)
    say('Checking it'); this.mine[n0] = await this.call('/contest/hold', { ...this.card(n0), i: n.index, blinding: n.blinding, amount: n.amount, inner: r.inner[0], blank: r.inner[1], proof: r.proof, ext: r.ext })
  })
  get keys() { return this.accounts()?.main ?? null }
  get agentKeys() { return this.accounts()?.agent ?? null }
  private cache: { seed: Hex | null; of: Record<number, { main: ReturnType<typeof deriveAccount>; agent: ReturnType<typeof deriveAccount> }> } = { seed: null, of: {} }
  /** The keys of one account: its own, and its agent's pocket. */
  private acct(n: number) {
    if (this.cache.seed !== this.seed) this.cache = { seed: this.seed, of: {} }
    return (this.cache.of[n] ??= { main: deriveAccount(this.seed!, slot(n)), agent: deriveAccount(this.seed!, slot(n) + 1) })
  }
  accounts() { return this.seed ? this.acct(this.bag) : null }
  /** The balance a signer spends from. */
  private notesOf(s: Signer) { for (const { n } of this.bags) { const a = this.acct(n); if (s.view.account === a.main.view.account) return this.purse[n]?.notes ?? []; if (s.view.account === a.agent.view.account) return this.purse[n]?.pocket ?? [] } return this.chain?.notes(s.view, 0) ?? [] /* a gift link's own account. It never takes deposits, so none are looked for, and that makes it quick. */ }
  private bal(n: number, token: Hex) { return this.balance(token, this.purse[n]?.notes ?? []) }

  // ---------- several accounts ----------
  private saveBags(gone?: number[]) { const was = disk.get<{ of: string; gone?: number[] } | null>('bags', null), of = this.whoOf(0); disk.set('bags', { of, list: this.bags, gone: gone ?? (was?.of === of ? was.gone : []) ?? [] }) }
  /** The list belongs to one passkey. Another passkey on the same device starts with its own. */
  private loadBags() {
    if (!this.seed) return
    const d = disk.get<{ of: string; list: Bag[] } | null>('bags', null), list = d?.of === this.whoOf(0) ? d.list.filter(b => Number.isInteger(b.n) && b.n >= 0 && b.n < MAX_BAGS) : []
    this.bags = list.some(b => b.n === 0) ? list : [{ n: 0, name: 'Main' }, ...list]
    const at = disk.get<number | null>('bag', null) ?? 0; if (!this.bags.some(b => b.n === this.bag)) this.bag = 0; else if (!this.opened && this.bags.some(b => b.n === at)) this.bag = at
    this.opened = true; this.bump()
  }
  private opened = false
  private nameFor(n: number) { return n ? `Account ${n + 1}` : 'Main' }
  bagName(n: number) { return this.bags.find(b => b.n === n)?.name ?? this.nameFor(n) }
  /** Which of your accounts an order belongs to, or -1 if it isn't yours. */
  private bagOf(who: string) { return this.seed ? this.bags.find(b => this.whoOf(b.n) === who)?.n ?? -1 : -1 }
  /** Sixteen numbers that draw an account's card. They come from the secret key through a hash, so the picture can't be matched to an address. */
  face(n: number) { const h = keccak256(toHex(`sorien.card.${this.seed}.${n}`)); return Array.from({ length: 16 }, (_, i) => parseInt(h.slice(2 + i * 2, 4 + i * 2), 16)) }
  useBag = (n: number) => { if (n === this.bag || !this.bags.some(b => b.n === n)) return; this.bag = n; disk.set('bag', n); this.bump() }
  addBag = (name = '') => {
    let n = 1; while (this.bags.some(b => b.n === n)) n++
    if (n >= MAX_BAGS) throw new Error(`${MAX_BAGS} accounts is the most one passkey can hold here`)
    this.bags = [...this.bags, { n, name: name.trim().slice(0, 20) || this.nameFor(n) }].sort((a, b) => a.n - b.n)
    this.saveBags((disk.get<{ gone?: number[] } | null>('bags', null)?.gone ?? []).filter(x => x !== n)); this.useBag(n); void this.refresh()
  }
  nameBag = (n: number, name: string) => { this.bags = this.bags.map(b => (b.n === n ? { n, name: name.trim().slice(0, 20) || this.nameFor(n) } : b)); this.saveBags(); this.bump() }
  /** Takes an empty account off the list. Its keys come from the passkey, so adding one again brings the same account back. */
  dropBag = async (n: number) => {
    if (!n) throw new Error('The first account always stays')
    const p = this.purse[n], who = this.whoOf(n)
    if (!p || !this.synced || p.notes.length || p.pocket.length) throw new Error('This account still holds something. Move it out first.')
    if (this.exits.some(x => x.who === who && x.state !== 'done') || (this.quiet?.who === who && this.quiet.state !== 'done') || this.rulesOf(n)?.on || this.allTickets.some(t => t.bag === n && t.state === 'waiting')) throw new Error('This account still has something running. Stop it first.')
    if ((await this.box(n)).balance > 0n) throw new Error('A deposit is still waiting at this account’s address. Bring it in or take it back first.')
    this.bags = this.bags.filter(b => b.n !== n); if (this.bag === n) { this.bag = 0; disk.set('bag', 0) }
    this.saveBags([...(disk.get<{ gone?: number[] } | null>('bags', null)?.gone ?? []), n]); this.bump()
  }
  /** On a new device the list is empty, so every account this passkey could have is checked against the chain once. */
  private looked: Hex | null = null
  private async findBags() {
    const seed = this.seed; if (!seed || this.looked === seed || !this.chain || !this.synced) return; this.looked = seed
    const gone = new Set(disk.get<{ of: string; gone?: number[] } | null>('bags', null)?.gone ?? [])
    for (let n = 1; n < MAX_BAGS; n++) {
      if (this.bags.some(b => b.n === n)) continue
      const v = deriveAccount(seed, slot(n)).view; await sleep(50); await this.chain.prepare(v); if (this.seed !== seed) return
      if ((gone.has(n) ? this.chain.notes(v).length > 0 : this.chain.used(v)) && !this.bags.some(b => b.n === n)) { this.bags = [...this.bags, { n, name: this.nameFor(n) }].sort((a, b) => a.n - b.n); this.saveBags(); void this.refresh() }
    }
  }
  /** Coins you hold that aren't in the list on screen. They are looked up by address, and remembered here so a balance never opens blank. */
  private kept: Record<string, Coin> = disk.get<Record<string, Coin> | null>('kept', null) ?? {}
  /** A coin by address, wherever it is known from. */
  find(a: string): Coin | undefined { return [this.ours, this.coin, ...this.coins].find(c => c && same(c.address, a)) ?? this.kept[a.toLowerCase()] ?? undefined }
  private keptAt = 0; private keptFor = ''
  private async keepHeld() {
    const held = [...new Set(Object.values(this.purse).flatMap(p => [...p.notes, ...p.pocket]).map(n => n.token.toLowerCase()))].filter(t => t !== ETH.toLowerCase()).sort(), key = held.join()
    if (!held.length || (key === this.keptFor && Date.now() - this.keptAt < 20_000)) return
    this.keptAt = Date.now(); this.keptFor = key; let any = false
    for (let i = 0; i < held.length; i += 30) for (const c of await this.byAddress(held.slice(i, i + 30))) { this.kept[c.address.toLowerCase()] = c; any = true }
    if (any) { disk.set('kept', Object.fromEntries(held.filter(t => this.kept[t]).map(t => [t, this.kept[t]]))); this.bump() } else this.keptFor = ''
  }
  /** What one account is worth in ETH, coins at the last price this page has seen. */
  worth(n: number) { const p = this.purse[n]; if (!p) return 0; let t = 0; for (const [a, b] of balances([...p.notes, ...p.pocket])) { const c = same(a, ETH) ? 1 : +(this.find(a)?.price ?? 0); t += Number(b) / 1e18 * c } return t }
  /** What is running on each account, so nothing keeps trading unseen. */
  running(n: number) { const who = this.seed ? this.whoOf(n) : ''; return { plans: this.exits.filter(p => p.who === who && p.state === 'on').length, quiet: this.quiet?.who === who && this.quiet.state === 'on', agent: !!this.rulesOf(n)?.on } }
  /** ETH from the open account to another of yours. On chain it looks like any other private send. */
  moveTo = (n: number, amount: bigint) => { const from = this.bag; return this.run(async say => {
    if (n === from || !this.bags.some(b => b.n === n)) throw new Error('Pick another account')
    const me = this.acct(from).main.owner; await this.gather(me, amount + (this.info?.fees.trade ?? 0n), say)
    await this.submit(me, ETH, { kind: 'send', amount, to: this.acct(n).main.view }, '/relay', say); await this.settle()
  }) }
  async refresh() {
    if (!this.chain) return
    // Asked for side by side, so a slow server never holds up the balance.
    const info = (async () => { try { this.info = await this.call('/info'); if (this.info!.nextFerry < Date.now()) void this.call('/sail').catch(() => {}) } catch { this.info = null } this.bump() })()
    try {
      void this.lookBack(); await this.chain.sync(); this.syncError = ''; this.misses = 0
      const seed = this.seed, bags = seed ? this.bags.map(b => ({ n: b.n, ...this.acct(b.n) })) : []
      for (const a of bags) { await this.chain.prepare(a.main.view); await this.chain.prepare(a.agent.view) }
      if (seed && this.seed === seed) {
        for (const t of this.allTickets.filter(t => t.state === 'waiting')) if (t.nullifiers.some(n => this.chain!.spent.has(BigInt(n)))) t.state = 'left'
        disk.set('tickets', this.allTickets)
        const held = new Set(this.allTickets.filter(t => t.state === 'waiting').flatMap(t => t.nullifiers))
        const free = (v: View) => this.chain!.notes(v).filter(n => !held.size || !held.has(String(nullifierOf(n, v.nullKey))))
        this.purse = Object.fromEntries(bags.map(a => [a.n, { notes: free(a.main.view), pocket: free(a.agent.view) }]))
      }
      this.synced = true; void this.checkGifts().catch(() => {}); void this.keepHeld().catch(() => {}); for (const b of bags) if (!this.boxes[b.n]) void this.box(b.n).catch(() => {}); void this.findBags().catch(() => { this.looked = null })
    // One dropped request is normal, on a phone most of all. It only says so when the chain has been out of reach for a while.
    } catch { if (++this.misses >= 4) this.syncError = 'Can’t reach Robinhood Chain right now. Your money is safe, and this keeps trying.' }
    this.bump(); await info
  }
  balance(token: Hex, notes = this.notes) { for (const [t, b] of balances(notes)) if (same(t, token)) return b; return 0n }

  // ---------- account ----------
  async createPasskey() {
    if (!passkeysWork()) throw new Error('This browser has no passkeys. Try an up-to-date Safari, Chrome or Edge.')
    try {
      const c = await navigator.credentials.create({ publicKey: {
        rp: { name: 'Sorien', id: RP_ID }, challenge: rand(),
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Sorien account', displayName: 'Sorien account' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        extensions: { prf: { eval: { first: SALT } } } as AuthenticationExtensionsClientInputs,
      } })
      const ext = prfOf(c); if (ext?.prf?.enabled === false) throw new Error(NO_PRF)
      // Some managers only answer on sign-in, so ask once more with the new passkey.
      this.use(ext?.prf?.results?.first ?? await this.assert((c as PublicKeyCredential).rawId))
    } catch (e) { throw new Error(friendly(e)) }
  }
  async signIn() { if (!passkeysWork()) throw new Error('This browser has no passkeys.'); try { this.use(await this.assert()) } catch (e) { throw new Error(friendly(e)) } }
  private async assert(id?: ArrayBuffer) {
    const c = await navigator.credentials.get({ publicKey: { challenge: rand(), rpId: RP_ID, userVerification: 'required', allowCredentials: id ? [{ type: 'public-key', id }] : [], extensions: { prf: { eval: { first: SALT } } } as AuthenticationExtensionsClientInputs } })
    const out = prfOf(c)?.prf?.results?.first; if (!out) throw new Error(NO_PRF); return out
  }
  private use(out: ArrayBuffer) {
    const seed = keccak256(concat([toHex(new Uint8Array(out)), toHex('sorien.seed.v1')]))
    this.seed = seed; session.set(seed); this.hasPasskey = true; try { localStorage.setItem('sorien.passkey', '1') } catch { /* private mode */ }
    if (this.giftIn) this.giftIn.state = 'looking'
    this.synced = false; this.boxes = {}; this.opened = false; this.looked = null; this.loadBags(); this.bump(); void this.refresh()
  }
  /** Closes the account in this tab. The passkey opens it again. */
  lock() { this.seed = null; session.set(null); this.purse = {}; this.synced = false; this.bump() }
  forget() {
    session.set(null); this.hasPasskey = false; try { localStorage.removeItem('sorien.passkey') } catch { /* private mode */ }
    this.seed = null; this.purse = {}; this.books = {}; this.plans = {}; this.logs = {}; this.quiet = null; this.exits = []; this.allTickets = []; this.gifts = []; this.giftsFor = null
    for (const k of ['seed', 'quiet', 'exits', 'tickets', 'bags', 'bag', 'kept', 'gifts']) disk.set(k, null)
    this.kept = {}
    for (let n = 0; n < MAX_BAGS; n++) for (const k of ['rules', 'log', 'box', 'basis']) disk.set(own(k, n), null)
    this.bags = [{ n: 0, name: 'Main' }]; this.bag = 0; this.opened = false; this.bump()
  }

  // ---------- spending ----------
  // Proofs are made in a worker, so the page stays responsive. One at a time.
  private worker: Worker | null = null
  private prover: Prover = input => new Promise((ok, no) => {
    const w = (this.worker ??= new Worker(new URL('./zk/worker.ts', import.meta.url), { type: 'module' }))
    w.onmessage = e => (e.data.out ? ok(e.data.out) : no(new Error('Your device could not make the proof. Close other tabs and try again.')))
    w.onerror = () => { this.worker = null; no(new Error('Your device could not make the proof. Close other tabs and try again.')) }
    w.postMessage(input)
  })
  private async submit(signer: Signer, token: Hex, action: Action, path: '/relay' | '/board', say: (s: string) => void, all = false) {
    say('Getting ready'); await this.refresh()
    if (!this.info) throw new Error('The relayer is not answering. Your balance is safe, try again in a minute.')
    const fee = path === '/board' ? this.info.fees.ride : this.info.fees.trade
    const notes = this.notesOf(signer)
    // With `all`, the two biggest pieces leave whole. The amount is worked out here, so it always matches the latest fee.
    const top = notes.filter(n => same(n.token, token)).sort((a, b) => (a.amount > b.amount ? -1 : 1)).slice(0, 2), sum = top.reduce((t, n) => t + n.amount, 0n)
    if (all) { if (sum <= fee) throw new Error('What is left is less than the network fee'); action = { ...action, amount: sum - fee } }
    const inputs = all ? top : pickNotes(notes, token, action.amount + (same(token, ETH) ? fee : 0n))
    if (!inputs) throw new Error('Not enough in your shielded balance, counting the network fee')
    if (action.kind === 'swap' && this.open) action = { ...action, route: await this.chain!.route(same(token, ETH) ? action.tokenOut : token, same(token, ETH)) }
    say('Making it private')
    const { proof, ext } = await prove({ chainId: this.cfg.chainId, vault: this.cfg.contracts!.vault, signer, tree: this.chain!.tree, token, inputs, action, relayer: this.info.relayer, relayFee: fee, routed: this.open }, this.prover)
    say('Almost there')
    const r = await this.call(path, { proof, ext }); return { r, nullifiers: proof.nullifiers.map(String) }
  }
  /** The vault spends two pieces of a balance at a time. Joins small pieces first when one action needs more. */
  private async gather(signer: Signer, need: bigint, say: (s: string) => void) {
    for (let i = 0; i < 12; i++) {
      const notes = this.notesOf(signer).filter(n => same(n.token, ETH)).sort((a, b) => (a.amount > b.amount ? -1 : 1))
      if (pickNotes(notes, ETH, need) || notes.length < 3 || notes.reduce((t, n) => t + n.amount, 0n) < need) return
      say('Getting ready')
      await this.submit(signer, ETH, { kind: 'send', amount: 0n, to: signer.view }, '/relay', () => {}, true); await this.settle()
    }
  }
  private async settle() { const n = this.chain!.tree.size; for (let i = 0; i < 20; i++) { await this.refresh(); if (this.chain!.tree.size > n) return; await sleep(600) } }
  private run = async <T,>(f: (say: (s: string) => void) => Promise<T>): Promise<T> => {
    if (this.step) throw new Error('Wait for the current action to finish')
    const say = (s: string) => { this.step = s; this.bump() }; say('Getting ready')
    try { return await f(say) } finally { this.step = ''; this.bump() }
  }
  fee(x: bigint) { return (x * (this.info?.feeBps ?? 50n)) / 10_000n }
  /** What the trader ends up with, after every fee. */
  async quote(coin: Hex, buy: boolean, amount: bigint) {
    if (!this.chain || amount <= 0n) return 0n
    if (buy) return this.chain.quote(coin, true, amount - this.fee(amount))
    const g = await this.chain.quote(coin, false, amount); const n = g - this.fee(g) - (this.info?.fees.trade ?? 0n); return n > 0n ? n : 0n
  }
  private async swap(signer: Signer, coin: Hex, buy: boolean, amount: bigint, slip: number, say: (s: string) => void) {
    const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 180), maxFeeBps = this.info?.feeBps ?? 50n
    if (this.old && buy) throw new Error('This is the previous vault. Buy in the new one.')
    const min = async (a: bigint) => { const q = await this.quote(coin, buy, a); if (q === 0n) throw new Error('This trade is too small to cover its fees'); return (q * BigInt(Math.round((100 - slip) * 100))) / 10_000n }
    if (buy) { await this.gather(signer, amount + (this.info?.fees.trade ?? 0n), say); await this.submit(signer, ETH, { kind: 'swap', amount, tokenOut: coin, minOut: await min(amount), deadline: deadline(), maxFeeBps }, '/relay', say); await this.settle(); return }
    let left = amount
    while (left > 0n) {
      const ns = this.notesOf(signer).filter(n => same(n.token, coin)).sort((a, b) => (a.amount > b.amount ? -1 : 1)).slice(0, 2)
      const can = ns.reduce((t, n) => t + n.amount, 0n); const part = can < left ? can : left; if (part === 0n) break
      await this.submit(signer, coin, { kind: 'swap', amount: part, tokenOut: ETH, minOut: await min(part), deadline: deadline(), maxFeeBps }, '/relay', say); await this.settle(); left -= part
    }
  }
  /** One tap, so it checks for you: never a coin faking our name, and never a price far above the market. */
  quick = async (coin: Coin, amount: bigint) => {
    const out = await this.quote(coin.address, true, amount), w = worse(true, amount, out, +coin.price)
    if (w != null && w > .15) throw new Error(`That would cost you about ${Math.round((1 / (1 - w) - 1) * 100)}% more than the market price, so it was stopped. Open the coin and buy less.`)
    return this.trade(coin, true, amount, 5)
  }
  trade = (coin: Coin, buy: boolean, amount: bigint, slip: number, n = this.bag) => this.run(async say => {
    if (buy && isFake(coin)) throw new Error(FAKE)
    const k = coin.address.toLowerCase(), c0 = this.bal(n, coin.address), h0 = this.bal(n, ETH)
    try { await this.swap(this.acct(n).main.owner, coin.address, buy, amount, slip, say) } finally { this.record(k, this.bal(n, coin.address) - c0, this.bal(n, ETH) - h0, n) }
    const dc = this.bal(n, coin.address) - c0, de = this.bal(n, ETH) - h0; this.say(buy ? `Bought ${brief(dc)} ${coin.symbol} for ${brief(amount)} ETH` : `Sold ${brief(-dc)} ${coin.symbol} for ${brief(de)} ETH`, n); if (this.mine[n]?.in) void this.count(n).catch(() => {}); return (buy ? { got: dc, paid: amount } : { got: de, paid: -dc }) as Moved
  })
  /** Updates what a coin cost you from how the balances moved. A sell takes its share of the cost and books the rest as profit or loss. */
  private record(k: string, dCoin: bigint, dEth: bigint, n: number) {
    const book = disk.get<Record<string, Basis> | null>(own('basis', n), null) ?? this.book(n) // another tab may have traded since
    const b = book[k] ?? { cost: 0n, qty: 0n, realized: 0n }
    if (dCoin > 0n) { b.cost += dEth < 0n ? -dEth : 0n; b.qty += dCoin }
    else if (dCoin < 0n && b.qty > 0n) { if (b.out == null) { b.out = 0n; b.realized = 0n } /* older records kept no cost for what was sold */ const sold = -dCoin > b.qty ? b.qty : -dCoin, part = (b.cost * sold) / b.qty; b.cost -= part; b.qty -= sold; b.out += part; b.symbol = this.coins.find(c => c.address.toLowerCase() === k)?.symbol ?? b.symbol; b.realized += (dEth > 0n ? dEth : 0n) - part }
    else return
    if (b.qty === 0n) b.cost = 0n
    this.books[n] = { ...book, [k]: b }; disk.set(own('basis', n), this.books[n]); this.bump()
  }
  /** Average entry in ETH per whole coin, if you hold any. */
  entry(a: Hex) { const b = this.basis[a.toLowerCase()]; return b && b.qty > 0n ? Number(b.cost) / Number(b.qty) : null }
  move = (toPocket: boolean, amount: bigint) => this.run(async say => {
    const a = this.accounts()!; const from = toPocket ? a.main.owner : a.agent.owner
    await this.gather(from, amount + (this.info?.fees.trade ?? 0n), say)
    await this.submit(from, ETH, { kind: 'send', amount, to: toPocket ? a.agent.view : a.main.view }, '/relay', say); await this.settle()
  })
  sendTo = (address: string, amount: bigint) => this.run(async say => {
    const me = this.accounts()!.main.owner, to = parseAddress(address); if (!to) throw new Error('That is not a Sorien address. They start with sorien2. Older sorien1 addresses no longer work, so ask them for their new one.')
    await this.gather(me, amount + (this.info?.fees.trade ?? 0n), say); await this.submit(me, ETH, { kind: 'send', amount, to }, '/relay', say); await this.settle()
  })
  withdraw = (size: bigint, recipient: Hex, ferry: boolean) => this.run(async say => {
    const n = this.bag, me = this.acct(n).main.owner; await this.gather(me, size + (this.info?.fees.ride ?? 0n), say)
    const { r, nullifiers } = await this.submit(me, ETH, { kind: 'withdraw', amount: size, recipient }, ferry ? '/board' : '/relay', say)
    if (ferry) { this.allTickets.unshift({ bag: n, id: r.ticket, size: formatEther(size), to: recipient, nullifiers, state: 'waiting' }); disk.set('tickets', this.allTickets); await this.refresh() } else { await this.settle(); this.say(`Withdrew ${brief(size)} ETH to ${recipient.slice(0, 6)}…${recipient.slice(-4)}`, n) }
  })
  /** Takes out everything. Pieces worth less than the fee to join them stay behind. */
  withdrawAll = (recipient: Hex) => this.run(async say => {
    const me = this.accounts()!.main.owner
    for (let i = 0; i < 30; i++) {
      const fee = this.info?.fees.trade ?? 0n, n = this.notesOf(me).filter(n => same(n.token, ETH)).map(n => n.amount).sort((a, b) => (a > b ? -1 : 1))
      if (!(n[2] > fee)) break
      say('Getting ready'); await this.submit(me, ETH, { kind: 'send', amount: 0n, to: me.view }, '/relay', () => {}, true); await this.settle()
    }
    await this.submit(me, ETH, { kind: 'withdraw', amount: 0n, recipient }, '/relay', say, true); await this.settle()
  })
  // ---------- gifts ----------
  /** A gift is a private send to a small account whose key is in the link. Whoever opens the link first moves it to their own. */
  gifts: Gift[] = []; giftIn: GiftIn | null = null
  private giftKeys = new Map<string, Signer>(); private giftsFor: Hex | null = null
  private giftKey(i: number) { return keccak256(concat([this.seed!, toHex(`sorien.gift.${(this.chain!.domain ?? "").toLowerCase()}.${i}`)])) }
  private giftSigner(key: Hex) { let a = this.giftKeys.get(key); if (!a) this.giftKeys.set(key, (a = deriveAccount(keccak256(concat([key, toHex('sorien.gift.v1')])), 0).owner)); return a }
  private saveGifts() { disk.set('gifts', { of: this.whoOf(0), list: this.gifts }); this.bump() }
  giftUrl(g: Gift) { return giftLink(this.giftKey(g.i)) }
  /** What goes in on top, so opening it costs the other person nothing. */
  get giftFee() { return ((this.info?.fees.trade ?? 0n) * 3n) / 2n }
  readGift = () => { const key = giftAt(); if (key && key !== this.giftIn?.key) { this.giftIn = { key, state: 'looking', amount: 0n, own: false, fresh: !this.seed }; this.bump(); if (this.synced) void this.checkGifts().catch(() => {}) } }
  leaveGift = () => { this.giftIn = null; history.replaceState(null, '', /^alpha\./.test(location.hostname) ? '/' : '/#app'); this.bump() }
  private left_(key: Hex) { const v = this.giftSigner(key).view; return this.chain!.notes(v, 0).filter(n => same(n.token, ETH)).reduce((t, n) => t + n.amount, 0n) }
  private checking = false
  private async checkGifts() {
    if (this.checking || !this.chain || this.old) return; this.checking = true
    try {
      const seed = this.seed, look = async (key: Hex) => { const v = this.giftSigner(key).view; await this.chain!.prepare(v, 0); return { used: this.chain!.used(v), left: this.left_(key) } }
      if (seed && this.giftsFor !== seed) {
        const d = disk.get<{ of: string; list: Gift[] } | null>('gifts', null); this.gifts = d?.of === this.whoOf(0) ? d.list : []; this.giftsFor = seed
        // A new device has no list. The links come from the passkey, so the ones never opened are found again on the chain.
        for (let i = 0, miss = 0; miss < 3; i++) { if (this.gifts.some(g => g.i === i)) { miss = 0; continue } const r = await look(this.giftKey(i)); if (this.seed !== seed) return; if (!r.used) { miss++; continue } miss = 0; this.gifts.push({ i, amount: String(r.left > this.giftFee ? r.left - this.giftFee : r.left), at: 0, state: r.left > 0n ? 'waiting' : 'opened' }) }
        this.gifts.sort((a, b) => b.i - a.i); this.saveGifts()
      }
      let moved = false
      for (const g of seed ? this.gifts : []) if (g.state === 'waiting' || g.state === 'making') { const r = await look(this.giftKey(g.i)); if (this.seed !== seed) return; if (g.state !== 'waiting' && g.state !== 'making') continue /* taken back while this was reading */; const to = r.left > 0n ? 'waiting' : r.used ? 'opened' : g.state; if (to !== g.state && !(g.state === 'making' && this.step)) { g.state = to; moved = true } }
      if (moved) this.saveGifts()
      const x = this.giftIn; if (x && !this.step) { const r = await look(x.key), fee = this.info?.fees.trade ?? 0n; x.amount = r.left > fee ? r.left - fee : 0n; x.state = this.seed && this.giftsFor !== this.seed ? 'looking' : x.amount > 0n ? 'ready' : r.used ? 'gone' : 'none'; x.own = !!this.seed && this.gifts.some(g => this.giftKey(g.i) === x.key); this.bump() }
    } finally { this.checking = false }
  }
  /** Leaves ETH at a new link. The entry is saved before the money moves, so a closed tab can't lose it. */
  makeGift = (amount: bigint) => this.run(async say => {
    if (this.old) throw new Error('This is the previous vault. Make gifts from the new one.')
    const me = this.accounts()!.main.owner, n = this.bag, all = amount + this.giftFee, seed = this.seed
    if (this.giftsFor !== seed) throw new Error('Still reading your balance. Try again in a moment.')
    let i = this.gifts.reduce((t, g) => Math.max(t, g.i + 1), 0); for (; ; i++) { const v = this.giftSigner(this.giftKey(i)).view; await this.chain!.prepare(v, 0); if (!this.chain!.used(v)) break }
    const key = this.giftKey(i), g: Gift = { i, amount: String(amount), at: Date.now(), state: 'making' }; await this.gather(me, all + (this.info?.fees.trade ?? 0n), say)
    this.gifts = [g, ...this.gifts]; this.saveGifts()
    let sent = false
    try { await this.submit(me, ETH, { kind: 'send', amount: all, to: this.giftSigner(key).view }, '/relay', say); sent = true; await this.settle() }
    finally { const v = this.giftSigner(key).view; await this.chain!.prepare(v, 0); if (sent || this.chain!.used(v)) g.state = 'waiting'; else this.gifts = this.gifts.filter(x => x !== g); this.saveGifts() }
    this.say(`Made a gift of ${brief(amount)} ETH`, n); return g
  })
  private async pull(key: Hex, say: (s: string) => void) {
    const from = this.giftSigner(key), n = this.bag, h0 = this.bal(n, ETH)
    await this.chain!.sync(); await this.chain!.prepare(from.view, 0); if (this.left_(key) === 0n) throw new Error(this.chain!.used(from.view) ? 'This one has already been opened.' : 'The ETH hasn’t arrived at this link yet. Try again in a moment.')
    await this.submit(from, ETH, { kind: 'send', amount: 0n, to: this.acct(n).main.view }, '/relay', say, true); await this.settle(); return this.bal(n, ETH) - h0
  }
  openGift = () => this.run(async say => { const x = this.giftIn!, g = this.gifts.find(g => this.giftKey(g.i) === x.key), got = await this.pull(x.key, say); if (g) { g.state = 'back'; this.saveGifts() } this.say(`${g ? 'Took back' : 'Opened'} a gift of ${brief(got)} ETH`, this.bag); return got })
  takeBack = (g: Gift) => this.run(async say => { const got = await this.pull(this.giftKey(g.i), say); g.state = 'back'; this.saveGifts(); this.say(`Took back a gift of ${brief(got)} ETH`, this.bag); return got })
  get sorienAddress() { const a = this.accounts(); return a ? toAddress(a.main.view) : '' }

  // ---------- deposits ----------
  /** A refund wallet of its own for every deposit, so no wallet you use appears next to it on chain. Two accounts never share one, or it would tie them together. */
  refundKey(i: number, n = this.bag) { const at = this.chain?.domain; return privateKeyToAccount(keccak256(concat([this.seed!, toHex(at ? `sorien.refund.${at.toLowerCase()}.${n}.${i}` : n ? `sorien.refund.${n}.${i}` : `sorien.refund.${i}`)]))) }
  /** The next deposit address, worked out ahead of time so the page opens with it. Only kept once the vault's history has been read, so a used one is never shown. */
  private boxes: Record<number, Awaited<ReturnType<Store['findBox']>>> = {}
  readyBox() { return this.synced ? this.boxes[this.bag] ?? null : null }
  async box(n = this.bag) { const b = await this.findBox(n); this.boxes[n] = b; return b }
  private async findBox(n: number) {
    const v = this.acct(n).main.view; let i = disk.get<number | null>(own('box', n), null) ?? 0
    const used = (i: number) => SIZES.some(s => { const amt = BigInt(Math.round(Number(s) * 1e6)) * 10n ** 12n, c = complete(partialOf(v.account, depositBlinding(v, i, this.chain!.domain)), amt, ETH); return this.chain!.leaves.some(l => l.commitment === c) })
    const at = (i: number) => this.pub.readContract({ address: this.cfg.contracts!.gate, abi: gateAbi, functionName: 'boxAddress', args: [depositPartial(v, i, this.chain!.domain), this.refundKey(i, n).address] }), small = BigInt(Math.round(Number(SIZES[0]) * 1e6)) * 10n ** 12n
    // An address that has been used is passed over, unless part of a payment is still sitting at it.
    while (used(i)) { const address = await at(i), balance = await this.pub.getBalance({ address }); if (balance >= small) return { i, address, refundTo: this.refundKey(i, n).address, balance, rest: true }; i++ }
    disk.set(own('box', n), i)
    const refundTo = this.refundKey(i, n).address
    const address = await at(i)
    return { i, address, refundTo, balance: await this.pub.getBalance({ address }), rest: false }
  }
  /** Brings a payment into the vault as one or more fixed pieces. If it stops part way, the rest is still at the same address, and that address comes up again. */
  enter = (i: number, sizes: bigint[], tx?: string) => this.run(async say => {
    const n = this.bag, v = this.acct(n).main.view, was = this.chain!.tree.size; let in_ = 0
    try {
      for (const size of sizes) {
        say(sizes.length > 1 ? `Bringing in ${in_ + 1} of ${sizes.length}` : 'Bringing it in')
        await this.call('/enter', { partial: depositPartial(v, i, this.chain!.domain), refundTo: this.refundKey(i, n).address, size, note: encryptNote({ amount: size, token: ETH, blinding: depositBlinding(v, i, this.chain!.domain) }, v), tx }); in_++
      }
    } finally { delete this.boxes[n]; if (in_) for (let k = 0; k < 25; k++) { await this.refresh(); if (this.chain!.tree.size >= was + in_) break; await sleep(600) } }
  })
  refund = (i: number, to: Hex) => this.run(async say => {
    const n = this.bag, account = this.refundKey(i, n), wallet = createWalletClient({ account, chain: this.pub.chain!, transport: http(this.cfg.rpc) })
    if ((await this.pub.getBalance({ address: account.address })) === 0n) throw new Error(`Send 0.005 ETH for gas to ${account.address} first, then try again`)
    say('Taking it back')
    await this.pub.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: this.cfg.contracts!.gate, abi: gateAbi, functionName: 'refund', args: [depositPartial(this.acct(n).main.view, i, this.chain!.domain), account.address] }) })
    const bal = await this.pub.getBalance({ address: account.address }), gas = await this.pub.estimateGas({ account, to, value: 1n }), price = await this.pub.getGasPrice()
    await this.pub.waitForTransactionReceipt({ hash: await wallet.sendTransaction({ to, value: bal - gas * price * 3n, gas: gas * 2n, gasPrice: price }) })
  })

  // ---------- quiet orders ----------
  /** Marks whose order this is, without writing anything that names the account. */
  private names = new Map<string, string>()
  private whoOf(n: number) { const k = `${this.seed}.${n}`; let w = this.names.get(k); if (!w) this.names.set(k, w = keccak256(toHex(`sorien.quiet.${this.acct(n).main.view.nullKey}`)).slice(0, 18)); return w }
  private get who() { return this.seed ? this.whoOf(this.bag) : '' }
  /** The order on this device, if it belongs to the account that is open. */
  get myQuiet() { return this.quiet && this.quiet.who === this.who ? this.quiet : null }
  /** The order on this device if it is any of yours, open account or not. */
  private get anyQuiet() { return this.quiet && this.bagOf(this.quiet.who) >= 0 ? this.quiet : null }
  private setQuiet(q: Quiet | null) { this.quiet = q; disk.set('quiet', q); this.bump() }
  /** Changes the order as it stands now, so a pause pressed while a piece is on its way is kept. */
  private upd(id: number, f: (q: Quiet) => Partial<Quiet>) { const q = disk.get<Quiet | null>('quiet', null); if (q?.id === id) this.setQuiet({ ...q, ...f(q) }) }
  /** Cost per unit for one piece, from a live quote. */
  private async unitCost(coin: Hex, buy: boolean, piece: bigint) { const out = await this.chain!.quote(coin, buy, piece); if (out === 0n) throw new Error('This trade could not be priced'); return { out, cost: Number(piece) / Number(out) } }
  startQuiet = async (coin: Coin, buy: boolean, total: bigint, n: number, mins: number, cap: number) => {
    const who = this.who, at = this.bag // the account that asked, even if another is opened while this is priced
    if (buy && isFake(coin)) throw new Error(FAKE)
    if (!this.chain || !this.info) throw new Error('The relayer is not answering. Try again in a minute.')
    if (this.anyQuiet && this.anyQuiet.state !== 'done') throw new Error(`One quiet order runs at a time, and ${this.bagName(this.bagOf(this.anyQuiet.who))} has one going. Stop that one first.`)
    const fee = this.info.fees.trade, pieces = split(total, n), big = pieces.reduce((a, b) => (a > b ? a : b)), small = pieces.reduce((a, b) => (a < b ? a : b))
    if (buy ? total + fee * BigInt(pieces.length) > this.bal(at, ETH) : total > this.bal(at, coin.address)) throw new Error(buy ? 'Not enough ETH, counting the network fee on every buy' : `You don’t have that much ${coin.symbol}`)
    const [a, b] = await Promise.all([this.unitCost(coin.address, buy, small), this.unitCost(coin.address, buy, big)])
    if ((buy ? small : a.out) < fee * 3n) throw new Error('The pieces are too small for their network fees. Use fewer pieces.')
    const q = { id: Date.now(), who, coin: coin.address, symbol: coin.symbol, buy, mins, pieces, gaps: waits(mins * 60_000, pieces.length), done: 0, spent: 0n, got: 0n, base: a.cost, cap, next: Date.now(), fails: 0, state: 'on' as const }
    const w = worse(buy, big, b.out, +coin.price); if (b.cost > limit(q) || (w != null && w > .15)) throw new Error('This pool is thin, so even one piece would move the price a lot. Use more pieces or a smaller amount.')
    this.setQuiet(q); if (disk.get<Quiet | null>('quiet', null)?.id !== q.id) { this.setQuiet(null); throw new Error('This browser won’t let Sorien save the order, so it can’t run safely. Private windows often block this.') }
    void this.quietTick()
  }
  pauseQuiet = () => { const q = this.myQuiet; if (q) this.upd(q.id, () => ({ state: 'paused', note: undefined })) }
  resumeQuiet = () => { const q = this.myQuiet; if (q) { this.upd(q.id, () => ({ state: 'on', next: Date.now(), fails: 0, note: undefined })); void this.quietTick() } }
  /** Stops for good. A piece already on its way can still land. */
  dropQuiet = () => { if (this.myQuiet) this.setQuiet(null) }
  private quietBusy = false
  private async quietTick() {
    if (this.old) return
    if (this.quietBusy || this.anyQuiet?.state !== 'on' && !this.anyQuiet?.flight) return
    this.quietBusy = true
    try {
      // Two tabs can hold the same order. Only one may act on it at a time.
      if (navigator.locks) await navigator.locks.request('sorien.quiet', { ifAvailable: true }, async l => { if (l) await this.quietStep() }); else await this.quietStep()
    } catch { /* the next tick tries again */ } finally { this.quietBusy = false }
  }
  private async quietStep() {
    this.quiet = disk.get('quiet', null); const q = this.anyQuiet
    if (!q || !this.chain || !this.info || !this.synced || this.misses > 0 || this.step || this.anyExits.some(p => p.flight)) return
    const n = this.bagOf(q.who), piece = q.pieces[q.done], id = q.id, now = Date.now()
    if (q.flight) { // sent earlier, by this page or one that was closed. Look for it before doing anything else.
      if (now - q.flight.at > 5_000) await this.refresh()
      const have = this.bal(n, q.coin), moved = q.buy ? have - q.flight.had : q.flight.had - have
      if (moved > 0n) { const dEth = this.bal(n, ETH) - q.flight.eth; this.record(q.coin.toLowerCase(), q.buy ? moved : -moved, dEth, n); this.landed(id, moved, dEth) }
      else if (now - q.flight.at > GONE) this.upd(id, x => ({ flight: undefined, fails: x.fails + 1, next: now, ...(x.fails >= 2 ? { state: 'paused', note: x.note ?? 'Three tries in a row did not go through.' } : {}) }))
      return
    }
    if (q.state !== 'on' || now < q.next) return
    if (now - q.next > LATE) return this.upd(id, () => ({ state: 'paused', note: 'The tab was closed or asleep, so this stopped. The price may have moved.' }))
    if (this.info.paused) return this.upd(id, () => ({ next: now + 60_000, note: 'Trading is paused right now. Waiting.' }))
    if (q.buy ? this.bal(n, ETH) < piece + this.info.fees.trade : this.bal(n, q.coin) < piece) return this.upd(id, () => ({ state: 'paused', note: q.buy ? 'Not enough ETH left for the next buy.' : `Not enough ${q.symbol} left for the next sell.` }))
    const { cost } = await this.unitCost(q.coin, q.buy, piece)
    if (cost > limit(q)) return this.upd(id, () => ({ next: Date.now() + 30_000, note: `The price ${q.buy ? 'ran up' : 'fell'} more than ${Math.round(q.cap * 100)}%. Waiting for it to come back.` }))
    if (this.step || disk.get<Quiet | null>('quiet', null)?.state !== 'on') return
    const had = this.bal(n, q.coin), eth = this.bal(n, ETH)
    this.upd(id, () => ({ flight: { had, eth, at: Date.now() }, note: undefined }))
    let sent = false
    try { await this.trade({ address: q.coin, symbol: q.symbol, name: q.symbol } as Coin, q.buy, piece, 5, n); sent = true } catch (e) { this.upd(id, () => ({ note: (e as Error).message })) }
    const have = this.bal(n, q.coin), moved = q.buy ? have - had : had - have
    // Nothing moved yet: the flight mark stays, and the next ticks watch for it.
    if (moved > 0n) this.landed(id, moved, this.bal(n, ETH) - eth); else if (!sent) this.upd(id, x => ({ flight: x.flight && { ...x.flight, at: Date.now() } }))
  }
  private landed(id: number, moved: bigint, dEth: bigint) {
    this.upd(id, q => {
      const piece = q.pieces[q.done], rest = q.buy || moved >= piece ? 0n : piece - moved, more = q.done + 1 < q.pieces.length
      // A sell can land in part. What is left goes again, unless it is worth less than the fees: then it joins the next piece, or stays put if there is none.
      const crumb = rest > 0n && Number(rest) / q.base < 2 * Number(this.info?.fees.trade ?? 0n), again = rest > 0n && !crumb, done = again ? q.done : q.done + 1, end = done >= q.pieces.length
      const pieces = q.pieces.map((p, i) => (i === q.done && !q.buy ? (again ? rest : moved) : i === q.done + 1 && crumb ? p + rest : p))
      return { pieces, done, spent: q.spent + (q.buy ? piece : moved), got: q.got + (q.buy ? moved : dEth > 0n ? dEth : 0n), flight: undefined, fails: 0, next: Date.now() + (again || end ? 0 : q.gaps[done]), note: crumb && !more ? `Done. ${Number(formatEther(rest)).toLocaleString('en-US', { maximumFractionDigits: 0 })} ${q.symbol} stayed in your balance, worth less than the fee to sell it.` : undefined, ...(end ? { state: 'done' as const } : {}) }
    })
  }

  // ---------- exit plans ----------
  get myExits() { const w = this.who; return this.exits.filter(p => p.who === w) }
  private get anyExits() { return this.exits.filter(p => this.bagOf(p.who) >= 0) }
  exitFor(a: Hex) { return this.myExits.find(p => same(p.coin, a)) ?? null }
  /** The latest price each plan saw, and how many readings in a row were under its stop. Kept in memory only. */
  marks: Record<number, { mark: number; last: number; low: number; short: number; seen: number }> = {}
  private setExits(x: Exit[]) { this.exits = x; disk.set('exits', x); this.bump() }
  private updX(id: number, f: (p: Exit) => Exit) { this.setExits((disk.get<Exit[] | null>('exits', null) ?? []).map(p => (p.id === id ? f(p) : p))) }
  /** What a coin would really sell for right now, from a small quote, so a big bag's own effect on the price can't set off a stop. */
  private async mark(coin: Hex, left: bigint, near: number) {
    const small = BigInt(Math.max(1, Math.round(5e15 / near))), probe = small < left ? small : left, out = await this.chain!.quote(coin, false, probe)
    if (out === 0n) throw new Error('No price'); return Number(out) / Number(probe)
  }
  startExit = async (coin: Coin, legs: { x: number; pct: number }[], stop: number, follow: boolean) => {
    if (!this.chain || !this.info) throw new Error('The relayer is not answering. Try again in a minute.')
    const who = this.who
    const held = this.balance(coin.address), have = this.exitFor(coin.address); if (held === 0n) throw new Error(`You don’t hold any ${coin.symbol}`)
    if (have && have.state !== 'done') throw new Error(`${coin.symbol} already has a plan. Remove it first.`)
    if (!legs.length && !stop) throw new Error('Add a target or a stop loss')
    if (legs.some(l => !(l.x > 0) || !(l.pct > 0)) || legs.reduce((t, l) => t + l.pct, 0) > 100.0001) throw new Error('The targets can’t sell more than 100% between them')
    const paid = this.entry(coin.address), now = await this.mark(coin.address, held, paid ?? (+coin.price || 1e-9)), entry = paid ?? now
    if (stop && now <= entry * (1 - stop)) throw new Error(`${coin.symbol} is already below that stop, so it would sell straight away. Pick a lower one.`)
    const mine = cut(held, legs), fee = Number(this.info.fees.trade); if (mine.some(l => Number(l.amt) * entry * l.x < fee * 3)) throw new Error('One of these sells is too small for its network fee. Use fewer targets.')
    const p: Exit = { id: Date.now(), who, coin: coin.address, symbol: coin.symbol, entry, paid: paid != null, qty: held, left: held, legs: mine, stop, follow: !!stop && follow, peak: now, got: 0n, state: 'on', seen: Date.now(), fails: 0 }
    this.setExits([...this.exits.filter(x => x !== have), p])
    if (!disk.get<Exit[] | null>('exits', null)?.some(x => x.id === p.id)) { this.setExits(this.exits.filter(x => x.id !== p.id)); throw new Error('This browser won’t let Sorien save the plan, so it can’t run safely. Private windows often block this.') }
    this.marks[p.id] = { mark: now, last: now, low: 0, short: 0, seen: Date.now() }; void this.exitTick()
  }
  pauseExit = (id: number) => this.updX(id, p => ({ ...p, state: 'paused', note: undefined }))
  resumeExit = (id: number) => { delete this.marks[id]; this.updX(id, p => ({ ...p, state: 'on', seen: Date.now(), fails: 0, note: undefined })); void this.exitTick() }
  dropExit = (id: number) => this.setExits((disk.get<Exit[] | null>('exits', null) ?? []).filter(p => p.id !== id))
  private exitBusy = false
  private async exitTick() {
    if (this.old) return
    if (this.exitBusy || !this.anyExits.some(p => p.state === 'on' || p.flight)) return
    this.exitBusy = true
    // Quiet orders use the same lock, so across every open tab only one thing sells at a time.
    const go = async () => { this.exits = disk.get<Exit[] | null>('exits', null) ?? []; for (const p of this.anyExits) try { await this.exitStep(p) } catch { /* the next tick tries again */ } }
    try { if (navigator.locks) await navigator.locks.request('sorien.quiet', { ifAvailable: true }, async l => { if (l) await go() }); else await go() } finally { this.exitBusy = false }
  }
  private async exitStep(p: Exit) {
    if (!this.chain || !this.info || !this.synced || this.misses > 0 || this.step || this.anyQuiet?.flight) return
    const n = this.bagOf(p.who), id = p.id, now = Date.now(), dust = BigInt(Math.round((Number(this.info.fees.trade) * 1.5) / p.entry))
    if (p.flight) {
      if (now - p.flight.at > 4_000) await this.refresh()
      const f = p.flight, moved = f.had - this.bal(n, p.coin)
      if (moved > 0n) { const got = this.bal(n, ETH) - f.eth; this.record(p.coin.toLowerCase(), -moved, got, n); this.updX(id, x => sold(x, f.leg, moved, got > 0n ? got : 0n, dust)) }
      else if (now - f.at > RETRY) this.updX(id, x => ({ ...x, flight: undefined, fails: x.fails + 1, ...(x.fails >= 4 ? { state: 'paused' as const, note: `${x.note ?? 'The sell did not go through.'} It was tried five times.` } : {}) }))
      return
    }
    if (p.state !== 'on') return
    const held = this.bal(n, p.coin), m = (this.marks[id] ??= { mark: 0, last: 0, low: 0, short: 0, seen: p.seen })
    if (held < p.left) { // sold by hand, or just not synced yet. Give it a few looks before believing it.
      if (++m.short < 4) return
      if (held <= dust) return this.updX(id, x => ({ ...x, state: 'done', left: 0n, note: `You don’t hold ${p.symbol} any more, so this is finished.` }))
      this.updX(id, x => shrink(x, held)); return
    }
    m.short = 0
    const px = await this.mark(p.coin, p.left, p.entry), away = now - Math.max(m.seen, p.seen) > LATE, peak = Math.max(p.peak, m.last ? Math.min(px, m.last) : 0)
    // A high only counts once two readings in a row agree, and so does a low. One odd trade can't move the stop or set it off.
    m.last = px; m.mark = px; m.low = p.stop && px <= stopAt({ ...p, peak }) ? m.low + 1 : 0
    const i = nextLeg(p); let leg = -2
    if (p.out || m.low >= 2) leg = -1
    else if (i >= 0 && px >= p.entry * p.legs[i].x * .98) { const a = p.legs[i].amt < p.left ? p.legs[i].amt : p.left, net = await this.quote(p.coin, false, a); if (Number(net) / Number(a) >= p.entry * p.legs[i].x) leg = i }
    if (away && (leg > -2 || m.low)) { m.seen = now; return this.updX(id, x => ({ ...x, state: 'paused', seen: now, note: leg >= 0 ? 'A target was hit while you were away. Carry on to sell now.' : 'The price fell past your stop while you were away. Carry on to sell now.' })) }
    m.seen = now; if (now - p.seen > 60_000 || peak > p.peak * 1.004) this.updX(id, x => ({ ...x, seen: now, peak: Math.max(x.peak, peak) })); else this.bump()
    if (leg === -2 || this.step || this.info.paused || (disk.get<Exit[] | null>('exits', null) ?? []).find(x => x.id === id)?.state !== 'on') return
    const amt = leg === -1 || p.legs[leg].amt > p.left ? p.left : p.legs[leg].amt, had = held, eth = this.bal(n, ETH)
    if (leg === -1 && (await this.quote(p.coin, false, amt)) === 0n) return this.updX(id, x => ({ ...x, state: 'done', note: 'What’s left is worth less than the fee to sell it, so it stayed in your balance.' }))
    this.updX(id, x => ({ ...x, out: leg === -1 ? true : x.out, note: undefined, flight: { leg, had, eth, at: Date.now() } }))
    // A stop has to get out, so it takes a worse price than a target would.
    try { await this.trade({ address: p.coin, symbol: p.symbol, name: p.symbol } as Coin, false, amt, leg === -1 ? 15 : 5, n) } catch (e) { this.updX(id, x => ({ ...x, note: (e as Error).message, flight: x.flight && { ...x.flight, at: Date.now() } })) }
    const moved = had - this.bal(n, p.coin), got = this.bal(n, ETH) - eth
    if (moved > 0n) this.updX(id, x => sold(x, leg, moved, got > 0n ? got : 0n, dust))
  }

  // ---------- agent ----------
  // It signs with the agent key only. The proof itself refuses withdrawals and sends from that key.
  setRules(r: Rules | null) { this.plans[this.bag] = r; disk.set(own('rules', this.bag), r); this.bump(); void this.agent() }
  private say(text: string, n: number) { this.logs[n] = [{ at: Date.now(), text }, ...this.logOf(n)].slice(0, 40); disk.set(own('log', n), this.logs[n]); this.bump() }
  /** ETH per whole coin, from a small live quote. */
  async price(coin: Hex) { const probe = 10n ** 16n; const out = await this.chain!.quote(coin, true, probe); return Number(probe) / Number(out) }
  private async agent() { if (!this.old) for (const { n } of this.bags) await this.agentStep(n) }
  private async agentStep(n: number) {
    if (!this.seed) return
    const r = this.rulesOf(n); if (!r?.on || this.agentBusy || this.step || !this.chain || !this.synced) return
    this.agentBusy = true
    try {
      const me = this.acct(n).agent.agent, p = await this.price(r.coin), held = this.balance(r.coin, (this.purse[n]?.pocket ?? []))
      const avg = r.entries.length ? r.entries.reduce((a, b) => a + b, 0) / r.entries.length : 0
      const spend = BigInt(Math.round(Number(r.spend) * 1e6)) * 10n ** 12n
      if (held > 0n && avg && (p >= avg * r.profit || p <= avg * (1 - r.stop / 100))) {
        const won = p >= avg
        await this.run(say => this.swap(me, r.coin, false, held, 8, say))
        this.setRulesQuiet({ ...r, entries: [], ref: p }, n); this.say(won ? `Sold all ${r.symbol} at ${(p / avg).toFixed(2)}x` : `Stopped out of ${r.symbol}, down ${Math.round((1 - p / avg) * 100)}%`, n)
      } else if (r.bought < r.times && p <= r.ref * (1 - r.dip / 100) && this.balance(ETH, (this.purse[n]?.pocket ?? [])) >= spend + (this.info?.fees.trade ?? 0n)) {
        await this.run(say => this.swap(me, r.coin, true, spend, 8, say))
        this.setRulesQuiet({ ...r, bought: r.bought + 1, entries: [...r.entries, p], ref: p }, n); this.say(`Bought ${r.spend} ETH of ${r.symbol} on a ${r.dip}% dip`, n)
      } else if (p > r.ref && !held) this.setRulesQuiet({ ...r, ref: p }, n)
    } catch (e) { this.say(`Could not trade: ${(e as Error).message}`, n); await sleep(20_000) } finally { this.agentBusy = false }
  }
  private setRulesQuiet(r: Rules, n: number) { const was = this.rulesOf(n); if (was) { this.plans[n] = { ...r, on: was.on }; disk.set(own('rules', n), this.plans[n]); this.bump() } }
}
const ERR: Record<string, string> = {
  TooLittle: 'The price moved too much. Try again or allow more slippage.', Spent: 'That balance was just used. Wait for it to update.', Paused: 'Trading is paused. You can still withdraw.',
  OverCap: 'The vault is full right now. Your deposit is safe at its address and you can take it back.', Expired: 'That took too long and expired. Nothing was spent.',
  TooFast: 'The vault lets only so much leave each hour, to keep everyone safe. Try a smaller amount, or the same again in a little while. Nothing was spent.',
}
export const store = new Store()
store.readGift(); addEventListener('hashchange', store.readGift)
export const useStore = () => { useSyncExternalStore(store.subscribe, () => store.v); return store }

// ---------- how easy is this withdrawal to trace? ----------
export function trace(o: { ferry: boolean; size: bigint; to: string; reused: boolean }) {
  const s = store, why: { bad: boolean; text: string }[] = []
  const mine = s.tickets.filter(t => t.state === 'waiting' && t.size === formatEther(o.size)).length
  const riders = Math.max(0, (s.info?.waiting[String(o.size)] ?? 0) - mine)
  const deposits = s.chain?.leaves.filter(l => l.amount === o.size && same(l.token, ETH)).length ?? 0
  if (!o.ferry) why.push({ bad: true, text: 'It leaves alone, so the time stands out' })
  else why.push({ bad: false, text: riders ? `It leaves with ${riders} other${riders > 1 ? 's' : ''} so far` : 'It leaves with at least ' + String((s.info?.minRiders ?? 5n) - 1n) + ' others' })
  if (o.reused) why.push({ bad: true, text: 'You already withdrew to this wallet, which links the two' })
  why.push(deposits < 10 ? { bad: true, text: `Only ${deposits} deposit${deposits === 1 ? '' : 's'} of this size so far` } : { bad: false, text: `${deposits} deposits of this size to hide among` })
  const bad = why.filter(w => w.bad).length
  return { level: bad >= 2 ? 'Easy to trace' : bad === 1 ? 'Possible to trace' : 'Hard to trace', bad, why }
}
