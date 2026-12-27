// Everything that reads the chain. Shared by the terminal, the relayer and the tests.
import { encodeAbiParameters, getAddress, keccak256, type Hex, type PublicClient } from 'viem'
import { REHEARSAL } from './rehearsal'
import { EXT_TUPLE, EXT_TUPLE_V1, ETH, Tree, commitmentOf, complete, decryptNote, NOTE_BYTES, depositBlinding, depositPartial, nullifierOf, type Note, type View } from './core'

const proof = { type: 'tuple', name: 'p', components: [{ name: 'root', type: 'uint256' }, { name: 'nullifiers', type: 'uint256[2]' }, { name: 'commitments', type: 'uint256[2]' }, { name: 'proof', type: 'bytes' }] } as const
const view = (name: string, type: string, inputs: { type: string; name: string }[] = []) => ({ type: 'function', name, stateMutability: 'view', inputs, outputs: [{ type }] }) as const
const moves = <T extends typeof EXT_TUPLE | typeof EXT_TUPLE_V1>(ext: T) => [
  { type: 'function', name: 'transact', stateMutability: 'nonpayable', inputs: [proof, ext], outputs: [] },
  { type: 'function', name: 'ferry', stateMutability: 'nonpayable', inputs: [{ ...proof, type: 'tuple[]' }, { ...ext, type: 'tuple[]' }], outputs: [] },
] as const
const rest_ = [
  { type: 'function', name: 'checkIn', stateMutability: 'nonpayable', inputs: [{ name: 'pub', type: 'uint256[10]' }, { name: 'proof', type: 'bytes' }], outputs: [] },
  ...(['cap', 'exposure', 'feeBps', 'minRiders', 'ferries', 'root', 'nextIndex', 'flowRoom', 'flowCap'] as const).map(n => ({ type: 'function', name: n, stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] }) as const),
  { type: 'function', name: 'paused', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'nullifierSpent', stateMutability: 'view', inputs: [{ name: 'n', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'event', name: 'NewCommitment', inputs: [{ name: 'commitment', type: 'uint256', indexed: true }, { name: 'index', type: 'uint256' }, { name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'note', type: 'bytes' }] },
  { type: 'event', name: 'NewNullifier', inputs: [{ name: 'nullifier', type: 'uint256', indexed: true }] },
  ...['Paused', 'OverCap', 'UnknownRoot', 'Spent', 'InvalidProof', 'BadExtData', 'Expired', 'BadAmount', 'SendFailed'].map(name => ({ type: 'error', name, inputs: [] }) as const),
  { type: 'error', name: 'TooLittle', inputs: [{ name: 'got', type: 'uint256' }, { name: 'minOut', type: 'uint256' }] },
  { type: 'error', name: 'TooFewRiders', inputs: [{ name: 'riders', type: 'uint256' }] },
  { type: 'error', name: 'TooFast', inputs: [{ name: 'roomNow', type: 'uint256' }] },
] as const
export const vaultAbi = [...moves(EXT_TUPLE), ...rest_] as const
export const vaultAbiV1 = [...moves(EXT_TUPLE_V1), ...rest_] as const
export const gateAbi = [
  { type: 'function', name: 'boxAddress', stateMutability: 'view', inputs: [{ name: 'p', type: 'uint256' }, { name: 'r', type: 'address' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'enter', stateMutability: 'nonpayable', inputs: [{ name: 'p', type: 'uint256' }, { name: 'r', type: 'address' }, { name: 'size', type: 'uint256' }, { name: 'relayFee', type: 'uint256' }, { name: 'note', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'refund', stateMutability: 'nonpayable', inputs: [{ name: 'p', type: 'uint256' }, { name: 'r', type: 'address' }], outputs: [] },
] as const
export const adapterAbi = [
  { type: 'function', name: 'quote', stateMutability: 'nonpayable', inputs: [{ name: 'token', type: 'address' }, { name: 'buying', type: 'bool' }, { name: 'amountIn', type: 'uint256' }], outputs: [{ type: 'uint256' }] },
  { type: 'error', name: 'NoPool', inputs: [{ name: 'token', type: 'address' }] },
] as const

/** Version 2 takes a route with each trade. The first vault says nothing about its version. */
export type Contracts = { vault: Hex; gate: Hex; adapter: Hex; deployBlock: number; version?: number }
export const routed = (c: Contracts) => (c.version ?? 1) >= 2
export type Hop = { /** 0 is a v4 pool, 1 a v3 pool, 2 a launch curve. */ venue: 0 | 1 | 2; to: Hex; fee: number; tickSpacing: number; hooks: Hex }
export type Venues = { manager: Hex; v3: Hex; weth: Hex; curves: Hex; /** Today's launch hook, then the older one. */ hooks: Hex[]; pairs: Hex[]; v3Fees: number[] }
const NIL: Hex = '0x0000000000000000000000000000000000000000'
export const VENUES: Venues = {
  manager: '0x8366a39cc670b4001a1121b8f6a443a643e40951', v3: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa', weth: '0x0bd7d308f8e1639fab988df18a8011f41eacad73', curves: '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e',
  hooks: ['0xb496109611aafb4f4b3792fff19f7bc80e5d65cc', '0xe5e702641ea86f4ae6cc3cdaed2b886f976be044'], v3Fees: [100, 500, 3000, 10000],
  pairs: ['0x5fc5360d0400a0fd4f2af552add042d716f1d168', '0x4a0e65a3eccec6dbe60ae065f2e7bb85fae35eea', '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec'],
}
const KEY = [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }] as const
const HOPS = [{ type: 'tuple[]', components: [{ name: 'venue', type: 'uint8' }, { name: 'to', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }] }] as const
export const encodeRoute = (hops: Hop[]) => encodeAbiParameters(HOPS, [hops])
/** The same pools in the other direction, ending in ETH. */
export const back = (hops: Hop[]): Hop[] => hops.map((h, i) => ({ ...h, to: i ? hops[i - 1].to : NIL })).reverse()
const venueAbi = [
  { type: 'function', name: 'extsload', stateMutability: 'view', inputs: [{ name: 's', type: 'bytes32' }], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'getPool', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }, { name: 'b', type: 'address' }, { name: 'f', type: 'uint24' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'liquidity', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
  { type: 'function', name: 'getLaunchedToken', stateMutability: 'view', inputs: [{ name: 't', type: 'address' }], outputs: [{ type: 'tuple', components: [{ name: 'token', type: 'address' }, { name: 'curve', type: 'address' }, { name: 'deployer', type: 'address' }, { name: 'creatorFeeRecipient', type: 'address' }, { name: 'pairToken', type: 'address' }, { name: 'graduationThreshold', type: 'uint256' }, { name: 'poolFee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'creatorTaxBps', type: 'uint16' }, { name: 'buybackEnabled', type: 'bool' }, { name: 'phase', type: 'uint8' }, { name: 'sweptQuote', type: 'uint256' }, { name: 'sweptTokens', type: 'uint256' }, { name: 'sweptAt', type: 'uint256' }, { name: 'exists', type: 'bool' }] }] },
] as const
const rehearsalAbi = [{ type: 'function', name: 'rehearse', stateMutability: 'nonpayable', inputs: [{ name: 'adapter', type: 'address' }, { name: 'token', type: 'address' }, { name: 'buying', type: 'bool' }, { name: 'amount', type: 'uint256' }, { name: 'route', type: 'bytes' }], outputs: [{ type: 'uint256' }] }] as const
export type Leaf = { commitment: bigint; index: number; token: Hex; amount: bigint; note: Hex }

type Scan = { deposits: number; at: number; boxes: { blinding: bigint; partial: bigint }[]; bySum: Map<string, Map<bigint, bigint>>; mine: { note: Note; nullifier: bigint }[] }
const rest = () => new Promise<void>(r => setTimeout(r))

export class Chain {
  tree = new Tree()
  leaves: Leaf[] = []
  spent = new Set<bigint>()
  private next: bigint
  /** How many blocks to ask for at once. It starts with everything, because the vault's own history is short even when the chain's is not. */
  private span = 1n << 60n
  private busy: Promise<void> | null = null
  /** Block of the newest leaf. If an answer skips one, reading starts again from here. */
  private lastLeaf: bigint
  /** What sets this vault's deposit addresses apart from another's. */
  get domain() { return routed(this.c) ? this.c.vault : undefined }
  constructor(public pub: PublicClient, public c: Contracts, public chainId: number, private step = 5000n) { this.next = this.lastLeaf = BigInt(c.deployBlock) }

  sync() { return (this.busy ??= this.run().finally(() => { this.busy = null })) }
  private async run() {
    const head = await this.pub.getBlockNumber({ cacheTime: 0 }); let gaps = 0
    while (this.next <= head) {
      const to = this.next + this.span - 1n < head ? this.next + this.span - 1n : head
      let logs
      // A node that finds the range too wide says no, so the next ask is a quarter of it.
      try { logs = await this.pub.getContractEvents({ address: this.c.vault, abi: vaultAbi, fromBlock: this.next, toBlock: to }); this.span *= this.span < 1n << 60n ? 2n : 1n }
      catch (e) { const asked = to - this.next + 1n; if (asked <= this.step) throw e; this.span = asked / 4n > this.step ? asked / 4n : this.step; continue }
      let t = performance.now(), gap = false
      for (const l of logs) {
        if (performance.now() - t > 5) { await rest(); t = performance.now() }
        if (l.eventName === 'NewCommitment') {
          const a = l.args as { commitment: bigint; index: bigint; token: Hex; amount: bigint; note: Hex }
          if (Number(a.index) < this.tree.size) continue // read before
          if (Number(a.index) > this.tree.size) { gap = true; break }
          this.tree.insert(a.commitment); if (l.blockNumber != null) this.lastLeaf = l.blockNumber
          this.leaves.push({ ...a, index: Number(a.index) })
        } else if (l.eventName === 'NewNullifier') this.spent.add((l.args as { nullifier: bigint }).nullifier)
      }
      // A server that is a little behind can answer without the newest events and not say so. A skipped one is read again.
      if (gap) { if (++gaps > 3) throw new Error('The vault history has a gap'); this.next = this.lastLeaf; await new Promise(r => setTimeout(r, 400)); continue }
      this.next = to + 1n
    }
    // The last minute or so is read twice for the same reason. Nothing is counted twice.
    const again = this.next - 900n; this.next = again > this.lastLeaf ? again : this.lastLeaf
  }

  // What each account owns, worked out once per leaf. Leaves never change, so only new ones are looked at again.
  private known = new Map<bigint, Scan>()
  private *scan(v: View, deposits: number): Generator<void> {
    let k = this.known.get(v.account); if (!k || k.deposits !== deposits) this.known.set(v.account, k = { deposits, at: 0, boxes: [], bySum: new Map(), mine: [] })
    while (k.boxes.length < deposits) { const i = k.boxes.length; k.boxes.push({ blinding: depositBlinding(v, i, this.domain), partial: depositPartial(v, i, this.domain) }); yield }
    while (k.at < this.leaves.length) {
      const l = this.leaves[k.at]; let n: Note | null = null
      const d = l.note.length === 2 + 2 * NOTE_BYTES ? decryptNote(l.note, v) : null
      if (d) n = { ...d, amount: l.amount > 0n ? l.amount : d.amount, token: l.amount > 0n ? getAddress(l.token) : d.token, account: v.account, index: l.index }
      if ((!n || commitmentOf(n) !== l.commitment) && l.amount > 0n && l.token.toLowerCase() === ETH.toLowerCase()) {
        // Deposits come in a few fixed sizes, so every box is worked out once per size and then looked up.
        const id = String(l.amount); let m = k.bySum.get(id)
        if (!m) { m = new Map(); for (const b of k.boxes) { const c = complete(b.partial, l.amount, l.token); if (!m.has(c)) m.set(c, b.blinding); yield } k.bySum.set(id, m); if (this.leaves[k.at] !== l) continue } // someone else finished this leaf while we were paused
        const blinding = m.get(l.commitment); n = blinding !== undefined ? { amount: l.amount, token: ETH, blinding, account: v.account, index: l.index } : null
      }
      if (n && n.amount > 0n && commitmentOf(n) === l.commitment) k.mine.push({ note: n, nullifier: nullifierOf(n, v.nullKey) })
      k.at++; yield
    }
  }
  private scanning: Promise<void> = Promise.resolve()
  /** Does the scan in slices of a few milliseconds, so a page that is drawing never stops. */
  prepare(v: View, deposits = 200) {
    return (this.scanning = this.scanning.catch(() => {}).then(async () => { const g = this.scan(v, deposits); let t = performance.now(); while (!g.next().done) if (performance.now() - t > 5) { await rest(); t = performance.now() } }))
  }
  /** Whether an account has ever held anything, spent or not. Call prepare first. */
  used(v: View) { return (this.known.get(v.account)?.mine.length ?? 0) > 0 }
  /** Unspent notes of an account. Notes are checked against the tree, so a bad message cannot fake a balance. */
  notes(v: View, deposits = 200): Note[] {
    const g = this.scan(v, deposits); while (!g.next().done); // whatever prepare() has not already done
    return this.known.get(v.account)!.mine.filter(m => !this.spent.has(m.nullifier)).map(m => ({ ...m.note }))
  }

  /** The notes this account got from trades, by leaf. Deposits are left out on purpose, because naming one would tie it to the account. */
  legs(v: View, from: number): { i: number; b: bigint }[] {
    const k = this.known.get(v.account); if (!k) return []; const boxes = new Set(k.boxes.map(b => b.blinding)), traded = new Map(this.leaves.map(l => [l.index, l.amount > 0n]))
    return k.mine.filter(m => m.note.index! >= from && traded.get(m.note.index!) && !boxes.has(m.note.blinding)).map(m => ({ i: m.note.index!, b: m.note.blinding }))
  }

  /** What a trade pays before our fees, straight from the pool the coin trades in. */
  async quote(token: Hex, buy: boolean, amountIn: bigint): Promise<bigint> {
    if (routed(this.c)) return (await this.best(token, buy, amountIn)).out
    const { result } = await this.pub.simulateContract({ address: this.c.adapter, abi: adapterAbi, functionName: 'quote', args: [token, buy, amountIn] })
    return result
  }

  // ---------- finding a way to trade a coin ----------

  /** Assets a coin is known to trade against, from the price feed. The usual ones are tried anyway. */
  hints = new Map<string, Hex>()
  venues: Venues = VENUES
  private ways = new Map<string, { at: number; list: Promise<Hop[][]> }>()
  private picked = new Map<string, Hex>()
  /** Every route from ETH to a coin that exists right now. Looked up on the chain, never guessed, and remembered for half a minute. */
  routes(token: Hex) {
    const k = token.toLowerCase(), had = this.ways.get(k); if (had && Date.now() - had.at < 30_000) return had.list
    const list = this.look(token); this.ways.set(k, { at: Date.now(), list }); list.catch(() => this.ways.delete(k)); return list
  }
  private async look(token: Hex): Promise<Hop[][]> {
    // The feed usually says what a coin trades against. The whole list is only tried when that leads nowhere.
    const hint = this.hints.get(token.toLowerCase())?.toLowerCase() as Hex | undefined, near = await this.search(token, hint ? [hint] : []); if (near.length) return near
    return this.search(token, this.venues.pairs.filter(x => x !== hint && x !== token.toLowerCase()))
  }
  private async search(token: Hex, pairs: Hex[]): Promise<Hop[][]> {
    const V = this.venues, t = token.toLowerCase() as Hex
    const read = (address: Hex, functionName: string, args: unknown[] = []) => this.pub.readContract({ address, abi: venueAbi, functionName, args } as never) as Promise<any>
    const open = async (a: Hex, b: Hex, hook: Hex, fee = 0, tick = 200) => { const [x, y] = a < b ? [a, b] : [b, a]; return BigInt(await read(V.manager, 'extsload', [keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [keccak256(encodeAbiParameters(KEY, [x, y, fee, tick, hook])), 6n]))])) !== 0n }
    // The deepest ordinary pool between two assets, ETH unless told otherwise.
    const v3 = async (to: Hex, from: Hex = V.weth): Promise<Hop | null> => {
      const found = (await Promise.all(V.v3Fees.map(async fee => { const p = await read(V.v3, 'getPool', [from, to, fee]) as Hex; return BigInt(p) ? { fee, depth: await read(p, 'liquidity') as bigint } : null }))).filter(x => x && x.depth > 0n) as { fee: number; depth: bigint }[]
      const top = found.sort((a, b) => (a.depth < b.depth ? 1 : -1))[0]; return top ? { venue: 1, to, fee: top.fee, tickSpacing: 0, hooks: NIL } : null
    }
    const maybe = <T,>(p: Promise<T>, no: T) => p.catch(e => { if (/revert/i.test(String((e as Error)?.message))) return no; throw e })
    // Some pairs, mostly stocks, trade against dollars and not ETH, so the way in is ETH, dollars, stock.
    const reach = async (x: Hex): Promise<Hop[] | null> => {
      const one = await maybe(v3(x), null); if (one) return [one]
      const [usd] = V.pairs; if (!usd || usd === x) return null
      const [a, b, ...plain] = await Promise.all([maybe(v3(usd), null), maybe(v3(x, usd), null), ...([[500, 5], [500, 10], [3000, 60], [100, 1], [10000, 200]] as const).map(async ([fee, tickSpacing]) => ((await maybe(open(usd < x ? usd : x, usd < x ? x : usd, NIL, fee, tickSpacing), false)) ? { venue: 0, to: x, fee, tickSpacing, hooks: NIL } as Hop : null))])
      const then = b ?? plain.find(Boolean); return a && then ? [a, then] : null
    }
    const [launch, direct, ...hooked] = await Promise.all([
      maybe(read(V.curves, 'getLaunchedToken', [token]), null), maybe(reach(t), null),
      ...V.hooks.flatMap(hook => [NIL, ...pairs].map(async pair => ((await maybe(open(pair, t, hook), false)) ? { pair, hop: { venue: 0, to: t, fee: 0, tickSpacing: 200, hooks: hook } as Hop } : null))),
    ])
    const ends = hooked.filter(Boolean) as { pair: Hex; hop: Hop }[]
    if (launch?.exists && launch.phase === 0) ends.push({ pair: launch.pairToken.toLowerCase(), hop: { venue: 2, to: t, fee: 0, tickSpacing: 0, hooks: NIL } })
    if (launch?.exists && launch.phase === 2 && !ends.some(e => e.pair === launch.pairToken.toLowerCase())) ends.push({ pair: launch.pairToken.toLowerCase(), hop: { venue: 0, to: t, fee: launch.poolFee, tickSpacing: launch.tickSpacing, hooks: V.hooks[1] } })
    const out: Hop[][] = direct ? [direct] : []
    for (const e of ends) { if (e.pair === NIL) { out.push([e.hop]); continue } const first = await maybe(reach(e.pair), null); if (first) out.push([...first, e.hop]) }
    return out
  }
  /** Runs the trade along every route without sending anything, and keeps the one that pays most. */
  private async best(token: Hex, buy: boolean, amount: bigint): Promise<{ out: bigint; route: Hex }> {
    const ways = await this.routes(token); if (!ways.length) throw new Error('There is no pool to trade this coin in yet')
    const tries = await Promise.allSettled(ways.map(async w => {
      const route = encodeRoute(buy ? w : back(w))
      const { result } = await this.pub.simulateContract({ address: this.c.vault, abi: rehearsalAbi, functionName: 'rehearse', args: [this.c.adapter, token, buy, amount, route], account: NIL, gas: 40_000_000n, stateOverride: [{ address: this.c.vault, code: REHEARSAL, ...(buy ? { balance: amount * 2n } : {}) }] } as never) as { result: bigint }
      return { out: result, route }
    }))
    const good = tries.flatMap(x => (x.status === 'fulfilled' ? [x.value] : [])).sort((a, b) => (a.out < b.out ? 1 : -1))[0]
    if (!good) throw (tries[0] as PromiseRejectedResult).reason
    this.picked.set(token.toLowerCase() + buy, good.route); return good
  }
  /** The route the last quote for this coin chose. */
  async route(token: Hex, buy: boolean): Promise<Hex> {
    const k = token.toLowerCase() + buy, had = this.picked.get(k); if (had) return had
    const [w] = await this.routes(token); if (!w) throw new Error('There is no pool to trade this coin in yet'); return encodeRoute(buy ? w : back(w))
  }
}
export const balances = (notes: Note[]) => notes.reduce((m, n) => m.set(n.token, (m.get(n.token) ?? 0n) + n.amount), new Map<Hex, bigint>())
