import { RP_ID, TOKEN } from './site'
import { FAKE, isFake, isOurs, worse } from './guard'
import { useSyncExternalStore } from 'react'
import { createPublicClient, createWalletClient, defineChain, formatEther, http, encodeAbiParameters, isAddress, keccak256, parseAbiItem, concat, toHex, type Hex, type PublicClient } from 'viem'
import { createMarket } from './market'
import { privateKeyToAccount } from 'viem/accounts'
import { Chain, balances, gateAbi, type Contracts } from './zk/chain'
import { ETH, complete, depositBlinding, depositPartial, deriveAccount, encryptNote, nullifierOf, parseAddress, partialOf, toAddress, type Note, type Signer, type View } from './zk/core'
import { pickNotes, prove, type Action, type Prover } from './zk/prove'

export type Coin = { creator?: string; liquiditySealed?: boolean; volume1hUsd?: number; traders1h?: number; swaps?: number; supply?: string; burned?: string; launchedAt?: number; liquidityUsd?: number; graduation?: { stage: string; progressBps: number }; address: Hex; name: string; symbol: string; imageUrl: string | null; priceUsd: number; price: string; marketCapUsd: number; volume24hUsd: number; change24hPct: number | null; holders?: number; quote: { native: boolean; usd: number } }
export type Trade = { id: number; t: number; txHash: string; sender: string; isBuy: boolean; quoteAmount: string; tokenAmount: string; price: string; block?: number }
export type Holder = { address: string; balance: string; pct: number; isCreator: boolean }
export type Candle = { t: number; open: string; high: string; low: string; close: string }
type Config = { chainId: number; rpc: string; api?: string; sizes?: string[]; manager?: Hex; launchHook?: Hex; relayer: string | null; contracts: Contracts | null }
export type Info = { relayer: Hex; fees: { trade: bigint; enter: bigint; ride: bigint }; nextFerry: number; waiting: Record<string, number>; cap: bigint; exposure: bigint; feeBps: bigint; minRiders: bigint; ferries: bigint; paused: boolean; flowRoom?: bigint }
export type Ticket = { id: string; size: string; to: Hex; nullifiers: string[]; state: 'waiting' | 'left' | 'gone' }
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
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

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
  notes: Note[] = []; pocket: Note[] = []
  basis: Record<string, Basis> = disk.get('basis', {})
  tickets: Ticket[] = disk.get('tickets', []); rules: Rules | null = disk.get('rules', null)
  log: { at: number; text: string }[] = disk.get('log', [])
  step = ''; synced = false; syncError = ''; boxIndex = disk.get('box', 0); v = 0
  private subs = new Set<() => void>(); private agentBusy = false
  subscribe = (f: () => void) => { this.subs.add(f); return () => this.subs.delete(f) }
  bump() { this.v++; this.subs.forEach(f => f()) }

  async start() {
    const early = (globalThis as { __early?: { cfg?: Promise<unknown> } }).__early
    this.cfg = (early?.cfg && await early.cfg.catch(() => null)) || await (await fetch('/config.json')).json(); if (this.cfg.sizes?.length) SIZES = this.cfg.sizes
    const chain = defineChain({ id: this.cfg.chainId, name: 'Robinhood Chain', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [this.cfg.rpc] } } })
    this.pub = createPublicClient({ chain, transport: http(this.cfg.rpc) }) as PublicClient
    if (this.cfg.contracts) this.chain = new Chain(this.pub, this.cfg.contracts, this.cfg.chainId)
    this.bump(); void this.loadCoins(); void this.refresh(); void this.loadOurs()
    if (this.linked) void this.byAddress([this.linked]).then(([c]) => { if (c) { this.coin = c; this.bump() } })
    setInterval(() => { if (!document.hidden) void this.loadOurs() }, 15_000)
    setInterval(() => { if (!document.hidden) void this.loadCoins() }, 20_000); setInterval(() => void this.refresh(), 8_000); setInterval(() => void this.agent(), 12_000)
  }
  private direct?: ReturnType<typeof createMarket>
  /** Reads market data from this site's own feed. If the feed is busy or down, the same data is read straight from its sources on this device, so lists and charts keep working. */
  private async feed(path: string): Promise<{ ok: boolean; json: () => Promise<any> }> {
    const early = (globalThis as { __early?: { coins?: Promise<Response> | null } }).__early
    if (early?.coins && path === '/tokens?sort=trending&limit=100') { const p = early.coins; early.coins = null; try { const r = await p; if (r.ok) return r } catch { /* ask again below */ } }
    try { const r = await fetch(`${this.api}/api${path}`); if (r.ok || (r.status < 500 && r.status !== 429)) return r } catch { /* fall through to the sources */ }
    const { manager, launchHook } = this.cfg ?? {}; if (!manager || !launchHook) return { ok: false, json: async () => ({}) }
    this.direct ??= createMarket({ manager, launchHook })
    const u = new URL(path, 'http://x'), hit = await this.direct(u.pathname, u.searchParams).catch(() => null)
    return { ok: hit?.status === 200, json: async () => hit?.body ?? {} }
  }
  /** Where market data comes from. Empty means this site's own relayer. */
  private get api() { return this.cfg.api ?? '' }
  sort: Sort = 'trending'; page = 1; pages = 1; more = false; private head = 0
  private listOf(j: unknown) { return ((Array.isArray(j) ? j : (j as { tokens?: Coin[] }).tokens ?? Object.values(j as object).find(Array.isArray) ?? []) as Coin[]).filter(c => c.quote?.native && isAddress(c.address, { strict: false })).map(c => ({ ...c, ...this.factsBy.get(c.address.toLowerCase()) })) }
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
      this.head = native.length; this.coins = [...native, ...rest]; this.pages = Number((j as { pages?: number }).pages ?? 1); this.more = this.page < this.pages
      const cur = this.coin && this.coins.find(c => same(c.address, this.coin!.address)); if (cur) this.coin = cur; else if (!this.coin) this.coin = native[0] ?? null
    } catch { this.coinsError = 'Prices are not loading. Retrying.' }
    this.bump(); return this.coins
  }
  private async loadOurs() { if (!TOKEN.ca) return; const [c] = await this.byAddress([TOKEN.ca]); if (c) { this.ours = c; if (this.coin && isOurs(this.coin)) this.coin = c; this.bump() } }
  private paging = false
  async loadMore() {
    if (this.paging || !this.more) return; this.paging = true
    try {
      const r = await this.feed(`/tokens?sort=${this.sort}&limit=100&page=${this.page + 1}`); if (!r.ok) throw new Error()
      const j = await r.json(), add = this.listOf(j).filter(c => !this.coins.some(x => same(x.address, c.address)))
      this.page++; this.pages = Number((j as { pages?: number }).pages ?? this.pages); this.more = this.page < this.pages; this.coins = [...this.coins, ...add]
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
  get keys() { return this.accounts()?.main ?? null }
  get agentKeys() { return this.accounts()?.agent ?? null }
  private cache: { seed: Hex | null; main?: ReturnType<typeof deriveAccount>; agent?: ReturnType<typeof deriveAccount> } = { seed: null }
  accounts() {
    if (!this.seed) return null
    if (this.cache.seed !== this.seed) this.cache = { seed: this.seed, main: deriveAccount(this.seed), agent: deriveAccount(this.seed, 1) }
    return this.cache as Required<typeof this.cache>
  }
  async refresh() {
    if (!this.chain) return
    try { this.info = await this.call('/info'); if (this.info!.nextFerry < Date.now()) void this.call('/sail').catch(() => {}) } catch { this.info = null }
    this.bump()
    try {
      await this.chain.sync(); this.syncError = ''
      const a = this.accounts()
      if (a) { await this.chain.prepare(a.main.view); await this.chain.prepare(a.agent.view) }
      if (a && this.accounts() === a) {
        for (const t of this.tickets.filter(t => t.state === 'waiting')) if (t.nullifiers.some(n => this.chain!.spent.has(BigInt(n)))) t.state = 'left'
        disk.set('tickets', this.tickets)
        const held = new Set(this.tickets.filter(t => t.state === 'waiting').flatMap(t => t.nullifiers))
        const free = (v: View) => this.chain!.notes(v).filter(n => !held.size || !held.has(String(nullifierOf(n, v.nullKey))))
        this.notes = free(a.main.view); this.pocket = free(a.agent.view)
      }
      this.synced = true
    } catch { this.syncError = 'Robinhood Chain is not answering. Balances may be out of date.' }
    this.bump()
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
    this.synced = false; this.bump(); void this.refresh()
  }
  /** Closes the account in this tab. The passkey opens it again. */
  lock() { this.seed = null; session.set(null); this.notes = []; this.pocket = []; this.synced = false; this.bump() }
  forget() { session.set(null); this.hasPasskey = false; try { localStorage.removeItem('sorien.passkey') } catch { /* private mode */ } this.seed = null; this.notes = []; this.pocket = []; this.rules = null; this.tickets = []; this.log = []; for (const k of ['seed', 'rules', 'tickets', 'log', 'box', 'basis']) disk.set(k, null); this.basis = {}; this.boxIndex = 0; this.bump() }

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
    say('Syncing'); await this.refresh()
    if (!this.info) throw new Error('The relayer is not answering. Your balance is safe, try again in a minute.')
    const fee = path === '/board' ? this.info.fees.ride : this.info.fees.trade
    const notes = signer.view.account === this.accounts()!.agent.view.account ? this.pocket : this.notes
    // With `all`, the two biggest pieces leave whole. The amount is worked out here, so it always matches the latest fee.
    const top = notes.filter(n => same(n.token, token)).sort((a, b) => (a.amount > b.amount ? -1 : 1)).slice(0, 2), sum = top.reduce((t, n) => t + n.amount, 0n)
    if (all) { if (sum <= fee) throw new Error('What is left is less than the network fee'); action = { ...action, amount: sum - fee } }
    const inputs = all ? top : pickNotes(notes, token, action.amount + (same(token, ETH) ? fee : 0n))
    if (!inputs) throw new Error('Not enough in your shielded balance, counting the network fee')
    say('Making the proof on your device')
    const { proof, ext } = await prove({ chainId: this.cfg.chainId, vault: this.cfg.contracts!.vault, signer, tree: this.chain!.tree, token, inputs, action, relayer: this.info.relayer, relayFee: fee }, this.prover)
    say(path === '/board' ? 'Boarding' : 'Sending')
    const r = await this.call(path, { proof, ext }); return { r, nullifiers: proof.nullifiers.map(String) }
  }
  /** The vault spends two pieces of a balance at a time. Joins small pieces first when one action needs more. */
  private async gather(signer: Signer, need: bigint, say: (s: string) => void) {
    for (let i = 0; i < 12; i++) {
      const notes = (signer.view.account === this.accounts()!.agent.view.account ? this.pocket : this.notes).filter(n => same(n.token, ETH)).sort((a, b) => (a.amount > b.amount ? -1 : 1))
      if (pickNotes(notes, ETH, need) || notes.length < 3 || notes.reduce((t, n) => t + n.amount, 0n) < need) return
      say('Joining small pieces of your balance')
      await this.submit(signer, ETH, { kind: 'send', amount: 0n, to: signer.view }, '/relay', () => {}, true); await this.settle()
    }
  }
  private async settle() { const n = this.chain!.tree.size; for (let i = 0; i < 20; i++) { await this.refresh(); if (this.chain!.tree.size > n) return; await sleep(600) } }
  private run = async <T,>(f: (say: (s: string) => void) => Promise<T>): Promise<T> => {
    if (this.step) throw new Error('Wait for the current action to finish')
    const say = (s: string) => { this.step = s; this.bump() }; say('Starting')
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
    const min = async (a: bigint) => { const q = await this.quote(coin, buy, a); if (q === 0n) throw new Error('This trade is too small to cover its fees'); return (q * BigInt(Math.round((100 - slip) * 100))) / 10_000n }
    if (buy) { await this.gather(signer, amount + (this.info?.fees.trade ?? 0n), say); await this.submit(signer, ETH, { kind: 'swap', amount, tokenOut: coin, minOut: await min(amount), deadline: deadline(), maxFeeBps }, '/relay', say); await this.settle(); return }
    let left = amount
    while (left > 0n) {
      const ns = (signer.view.account === this.accounts()!.agent.view.account ? this.pocket : this.notes).filter(n => same(n.token, coin)).sort((a, b) => (a.amount > b.amount ? -1 : 1)).slice(0, 2)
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
  trade = (coin: Coin, buy: boolean, amount: bigint, slip: number) => this.run(async say => {
    if (buy && isFake(coin)) throw new Error(FAKE)
    const k = coin.address.toLowerCase(), c0 = this.balance(coin.address), h0 = this.balance(ETH)
    try { await this.swap(this.accounts()!.main.owner, coin.address, buy, amount, slip, say) } finally { this.record(k, this.balance(coin.address) - c0, this.balance(ETH) - h0) }
  })
  /** Updates what a coin cost you from how the balances moved. A sell takes its share of the cost and books the rest as profit or loss. */
  private record(k: string, dCoin: bigint, dEth: bigint) {
    const b = this.basis[k] ?? { cost: 0n, qty: 0n, realized: 0n }
    if (dCoin > 0n) { b.cost += dEth < 0n ? -dEth : 0n; b.qty += dCoin }
    else if (dCoin < 0n && b.qty > 0n) { if (b.out == null) { b.out = 0n; b.realized = 0n } /* older records kept no cost for what was sold */ const sold = -dCoin > b.qty ? b.qty : -dCoin, part = (b.cost * sold) / b.qty; b.cost -= part; b.qty -= sold; b.out += part; b.symbol = this.coins.find(c => c.address.toLowerCase() === k)?.symbol ?? b.symbol; b.realized += (dEth > 0n ? dEth : 0n) - part }
    else return
    if (b.qty === 0n) b.cost = 0n
    this.basis = { ...this.basis, [k]: b }; disk.set('basis', this.basis); this.bump()
  }
  /** Average entry in ETH per whole coin, if you hold any. */
  entry(a: Hex) { const b = this.basis[a.toLowerCase()]; return b && b.qty > 0n ? Number(b.cost) / Number(b.qty) : null }
  move = (toPocket: boolean, amount: bigint) => this.run(async say => {
    const a = this.accounts()!; const from = toPocket ? a.main.owner : a.agent.owner
    await this.gather(from, amount + (this.info?.fees.trade ?? 0n), say)
    await this.submit(from, ETH, { kind: 'send', amount, to: toPocket ? a.agent.view : a.main.view }, '/relay', say); await this.settle()
  })
  sendTo = (address: string, amount: bigint) => this.run(async say => {
    const to = parseAddress(address); if (!to) throw new Error('That is not a Sorien address. They start with sorien2. Older sorien1 addresses no longer work, so ask them for their new one.')
    await this.gather(this.accounts()!.main.owner, amount + (this.info?.fees.trade ?? 0n), say); await this.submit(this.accounts()!.main.owner, ETH, { kind: 'send', amount, to }, '/relay', say); await this.settle()
  })
  withdraw = (size: bigint, recipient: Hex, ferry: boolean) => this.run(async say => {
    const me = this.accounts()!.main.owner; await this.gather(me, size + (this.info?.fees.ride ?? 0n), say)
    const { r, nullifiers } = await this.submit(me, ETH, { kind: 'withdraw', amount: size, recipient }, ferry ? '/board' : '/relay', say)
    if (ferry) { this.tickets.unshift({ id: r.ticket, size: formatEther(size), to: recipient, nullifiers, state: 'waiting' }); disk.set('tickets', this.tickets); await this.refresh() } else await this.settle()
  })
  /** Takes out everything. Pieces worth less than the fee to join them stay behind. */
  withdrawAll = (recipient: Hex) => this.run(async say => {
    const me = this.accounts()!.main.owner
    for (let i = 0; i < 30; i++) {
      const fee = this.info?.fees.trade ?? 0n, n = this.notes.filter(n => same(n.token, ETH)).map(n => n.amount).sort((a, b) => (a > b ? -1 : 1))
      if (!(n[2] > fee)) break
      say('Joining small pieces of your balance'); await this.submit(me, ETH, { kind: 'send', amount: 0n, to: me.view }, '/relay', () => {}, true); await this.settle()
    }
    await this.submit(me, ETH, { kind: 'withdraw', amount: 0n, recipient }, '/relay', say, true); await this.settle()
  })
  get sorienAddress() { const a = this.accounts(); return a ? toAddress(a.main.view) : '' }

  // ---------- deposits ----------
  /** A refund wallet of its own for every deposit, so no wallet you use appears next to it on chain. */
  refundKey(i: number) { return privateKeyToAccount(keccak256(concat([this.seed!, toHex(`sorien.refund.${i}`)]))) }
  async box() {
    const v = this.accounts()!.main.view
    const used = (i: number) => SIZES.some(s => { const amt = BigInt(Math.round(Number(s) * 1e6)) * 10n ** 12n, c = complete(partialOf(v.account, depositBlinding(v, i)), amt, ETH); return this.chain!.leaves.some(l => l.commitment === c) })
    while (used(this.boxIndex)) this.boxIndex++
    disk.set('box', this.boxIndex)
    const i = this.boxIndex, refundTo = this.refundKey(i).address
    const address = await this.pub.readContract({ address: this.cfg.contracts!.gate, abi: gateAbi, functionName: 'boxAddress', args: [depositPartial(v, i), refundTo] })
    return { i, address, refundTo, balance: await this.pub.getBalance({ address }) }
  }
  enter = (i: number, size: bigint, tx?: string) => this.run(async say => {
    const v = this.accounts()!.main.view; say('Bringing it into the vault')
    await this.call('/enter', { partial: depositPartial(v, i), refundTo: this.refundKey(i).address, size, note: encryptNote({ amount: size, token: ETH, blinding: depositBlinding(v, i) }, v), tx })
    await this.settle()
  })
  refund = (i: number, to: Hex) => this.run(async say => {
    const account = this.refundKey(i), wallet = createWalletClient({ account, chain: this.pub.chain!, transport: http(this.cfg.rpc) })
    if ((await this.pub.getBalance({ address: account.address })) === 0n) throw new Error(`Send 0.005 ETH for gas to ${account.address} first, then try again`)
    say('Taking it back')
    await this.pub.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: this.cfg.contracts!.gate, abi: gateAbi, functionName: 'refund', args: [depositPartial(this.accounts()!.main.view, i), account.address] }) })
    const bal = await this.pub.getBalance({ address: account.address }), gas = await this.pub.estimateGas({ account, to, value: 1n }), price = await this.pub.getGasPrice()
    await this.pub.waitForTransactionReceipt({ hash: await wallet.sendTransaction({ to, value: bal - gas * price * 3n, gas: gas * 2n, gasPrice: price }) })
  })

  // ---------- agent ----------
  // It signs with the agent key only. The proof itself refuses withdrawals and sends from that key.
  setRules(r: Rules | null) { this.rules = r; disk.set('rules', r); this.bump(); void this.agent() }
  private say(text: string) { this.log = [{ at: Date.now(), text }, ...this.log].slice(0, 40); disk.set('log', this.log); this.bump() }
  /** ETH per whole coin, from a small live quote. */
  async price(coin: Hex) { const probe = 10n ** 16n; const out = await this.chain!.quote(coin, true, probe); return Number(probe) / Number(out) }
  private async agent() {
    const r = this.rules; if (!r?.on || this.agentBusy || this.step || !this.chain || !this.synced) return
    this.agentBusy = true
    try {
      const me = this.accounts()!.agent.agent, p = await this.price(r.coin), held = this.balance(r.coin, this.pocket)
      const avg = r.entries.length ? r.entries.reduce((a, b) => a + b, 0) / r.entries.length : 0
      const spend = BigInt(Math.round(Number(r.spend) * 1e6)) * 10n ** 12n
      if (held > 0n && avg && (p >= avg * r.profit || p <= avg * (1 - r.stop / 100))) {
        const won = p >= avg
        await this.run(say => this.swap(me, r.coin, false, held, 8, say))
        this.setRulesQuiet({ ...r, entries: [], ref: p }); this.say(won ? `Sold all ${r.symbol} at ${(p / avg).toFixed(2)}x` : `Stopped out of ${r.symbol}, down ${Math.round((1 - p / avg) * 100)}%`)
      } else if (r.bought < r.times && p <= r.ref * (1 - r.dip / 100) && this.balance(ETH, this.pocket) >= spend + (this.info?.fees.trade ?? 0n)) {
        await this.run(say => this.swap(me, r.coin, true, spend, 8, say))
        this.setRulesQuiet({ ...r, bought: r.bought + 1, entries: [...r.entries, p], ref: p }); this.say(`Bought ${r.spend} ETH of ${r.symbol} on a ${r.dip}% dip`)
      } else if (p > r.ref && !held) this.setRulesQuiet({ ...r, ref: p })
    } catch (e) { this.say(`Could not trade: ${(e as Error).message}`); await sleep(20_000) } finally { this.agentBusy = false }
  }
  private setRulesQuiet(r: Rules) { if (this.rules) { this.rules = { ...r, on: this.rules.on }; disk.set('rules', this.rules); this.bump() } }
}
const ERR: Record<string, string> = {
  TooLittle: 'The price moved too much. Try again or allow more slippage.', Spent: 'That balance was just used. Wait for it to update.', Paused: 'Trading is paused. You can still withdraw.',
  OverCap: 'The vault is full right now. Your deposit is safe at its address and you can take it back.', Expired: 'That took too long and expired. Nothing was spent.',
  TooFast: 'The vault lets only so much leave each hour, to keep everyone safe. Try a smaller amount, or the same again in a little while. Nothing was spent.',
}
export const store = new Store()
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
