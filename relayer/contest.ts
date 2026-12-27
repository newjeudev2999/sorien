// The volume contest. People prove which trades are theirs, and nothing else.
// A trade is public on chain, but not whose it is. The owner shows the one random number inside the note that trade made, and only they have it.
// It cannot spend anything, and it says nothing about any other note, deposit or balance.
import { getAddress, keccak256, toHex, type Hex, type PublicClient } from 'viem'
import { poseidon2 } from 'poseidon-lite/poseidon2'
import { vaultAbi, type Contracts } from '../app/src/zk/chain'
import { ETH, FIELD, complete, parseAddress, partialOf } from '../app/src/zk/core'
import type { ContestCfg } from '../app/src/contest'
import type { State } from './state'

type Deal = { /** The leaf the trade made. */ i: number; c: bigint; ours: boolean; eth: bigint; got: bigint; token: Hex; /** The coin traded, which way, and how much of it. */ coin: string; buy: boolean; size: bigint; t: number; block: bigint }
type Hold = { n: bigint; from: number; block: bigint; until?: number }
type Entrant = { name: string; key: Hex; at: number; claims: number[]; holds: Hold[] }
type Book = { who: Record<string, Entrant> }
export type Row = { rank: number; name: string; id: string; volume: number; boost: number; prize: number }
const tradeEvent = { type: 'event', name: 'Trade', inputs: [{ name: 'tokenIn', type: 'address', indexed: true }, { name: 'tokenOut', type: 'address', indexed: true }, { name: 'amountIn', type: 'uint256' }, { name: 'amountOut', type: 'uint256' }] } as const, abi = [...vaultAbi, tradeEvent] as const
class No extends Error { constructor(public status: number, m: string) { super(m) } }

/** Volume is shown to two figures, so nobody can add up public trades and match the total to a name. */
export const blur = (x: number) => { if (!(x > 0)) return 0; const k = 10 ** (Math.floor(Math.log10(x)) - 1); return Math.floor(x / k + 1e-9) * k }
const idOf = (account: string) => keccak256(toHex('sorien.contest.' + account)).slice(2, 10)

export function createContest(o: { pub: PublicClient; c: Contracts; state: State; cfg: ContestCfg; simulate: (proof: any, ext: any) => Promise<string>; refuse: (status: number, m: string) => Error; now?: () => number }) {
  const { pub, c, state, cfg } = o, now = o.now ?? Date.now, token = () => cfg.token.toLowerCase(), HOLD = cfg.holdHours * 3_600_000, GRACE = 86_400_000
  const no = (s: number, m: string) => o.refuse(s, m) as No
  const read = async (): Promise<Book> => ((await state.get('contest')) as Book | null) ?? { who: {} }
  const phase = () => (!cfg.start || !cfg.end || now() < cfg.start ? 'soon' : now() < cfg.end ? 'live' : 'over')

  // ---------- the vault's own history ----------
  const deals = new Map<number, Deal>(), times = new Map<bigint, number>(); let next = BigInt(c.deployBlock), busy: Promise<void> | null = null, fresh = 0
  const clock = async (b: bigint) => { let t = times.get(b); if (t == null) times.set(b, t = Number((await pub.getBlock({ blockNumber: b })).timestamp) * 1000); return t }
  async function logs(from: bigint, to: bigint): Promise<any[]> {
    try { return await pub.getContractEvents({ address: c.vault, abi, fromBlock: from, toBlock: to }) as any[] }
    catch (e) { if (to - from < 5000n) throw e; const mid = (from + to) / 2n; return [...await logs(from, mid), ...await logs(mid + 1n, to)] }
  }
  const sync = () => (now() - fresh < 5000 ? Promise.resolve() : (busy ??= (async () => {
    const head = await pub.getBlockNumber({ cacheTime: 0 }); if (head < next) return
    const byTx = new Map<string, any[]>(); for (const l of await logs(next, head)) byTx.set(l.transactionHash, [...(byTx.get(l.transactionHash) ?? []), l])
    const found: [any, any][] = []
    for (const ls of byTx.values()) { const t = ls.find(l => l.eventName === 'Trade'), leg = ls.find(l => l.eventName === 'NewCommitment' && l.args.amount > 0n); if (t && leg) found.push([t, leg]) }
    for (let i = 0; i < found.length; i += 20) await Promise.all(found.slice(i, i + 20).map(async ([t, leg]) => {
      const a = t.args as { tokenIn: Hex; tokenOut: Hex; amountIn: bigint; amountOut: bigint }, buy = a.tokenIn.toLowerCase() === ETH.toLowerCase(), i = Number(leg.args.index)
      deals.set(i, { i, c: leg.args.commitment, ours: (buy ? a.tokenOut : a.tokenIn).toLowerCase() === token(), eth: buy ? a.amountIn : a.amountOut, got: leg.args.amount, token: leg.args.token, coin: (buy ? a.tokenOut : a.tokenIn).toLowerCase(), buy, size: buy ? a.amountOut : a.amountIn, t: await clock(t.blockNumber), block: t.blockNumber })
    }))
    // The last few blocks are read again next time, in case a node was a little behind. A trade is kept once either way.
    next = head > 60n + BigInt(c.deployBlock) ? head - 60n : BigInt(c.deployBlock); fresh = now()
  })().finally(() => { busy = null })))
  const counts = (d: Deal) => !!cfg.start && !!cfg.end && d.t >= cfg.start && d.t < cfg.end

  /** A hold ends the moment its note is spent. The chain says when. */
  async function endHolds(b: Book) {
    const open = Object.values(b.who).flatMap(w => w.holds.filter(h => !h.until)); if (!open.length) return false
    const from = open.reduce((m, h) => (h.block < m ? h.block : m), open[0].block); let hit = false
    for (let i = 0; i < open.length; i += 100) {
      const part = open.slice(i, i + 100), ls = await pub.getContractEvents({ address: c.vault, abi: vaultAbi, eventName: 'NewNullifier', args: { nullifier: part.map(h => h.n) } as never, fromBlock: from }) as any[]
      for (const l of ls) for (const h of part) if (h.n === l.args.nullifier) { h.until = await clock(l.blockNumber); hit = true }
    }
    return hit
  }
  const multiplier = (w: Entrant, d: Deal) => (!d.ours ? 1 : w.holds.some(h => d.t >= h.from + HOLD && d.t <= (h.until ?? Infinity)) ? cfg.heldBoost : cfg.tradeBoost)
  /** How much of each trade counts. Going in and straight back out of a coin is matched up, newest first, and that part adds nothing either way. */
  function flips(ds: Deal[]): number[] {
    const part = ds.map(() => 1); if (!cfg.flipMinutes) return part
    const ms = cfg.flipMinutes * 60_000, order = ds.map((_, k) => k).sort((a, b) => ds[a].t - ds[b].t || ds[a].i - ds[b].i), left = ds.map(d => d.size)
    for (const [n, k] of order.entries()) for (let j = n - 1; j >= 0 && left[k] > 0n; j--) {
      const o = order[j]; if (ds[k].t - ds[o].t >= ms) break; if (ds[o].coin !== ds[k].coin || ds[o].buy === ds[k].buy || left[o] === 0n) continue
      const x = left[o] < left[k] ? left[o] : left[k]; left[o] -= x; left[k] -= x
    }
    return ds.map((d, k) => (d.size > 0n ? Number(left[k]) / Number(d.size) : 1))
  }
  function score(w: Entrant) {
    let plain = 0, total = 0, trades = 0, boost = 1; const ds = w.claims.map(i => deals.get(i)).filter((d): d is Deal => !!d && counts(d)), kept = flips(ds)
    for (const [k, d] of ds.entries()) { const e = (Number(d.eth) / 1e18) * kept[k], m = multiplier(w, d); plain += e; total += e * m; trades++; if (m > boost) boost = m }
    return { plain, total, trades, boost }
  }
  const prize = (rank: number) => cfg.prizes.find(p => rank >= p.from && rank <= p.to)?.usd ?? 0
  async function table() {
    await sync(); let b = await read()
    if (await endHolds(b)) b = await state.lock('contest', 20, async () => { const f = await read(); await endHolds(f); await state.put('contest', f); return f })
    return Object.entries(b.who).map(([a, w]) => ({ a, w, ...score(w) })).filter(x => x.total > 0).sort((x, y) => y.total - x.total || x.w.at - y.w.at)
  }
  let shown: { at: number; v: any } | null = null
  /** What everyone sees. It moves every few minutes, not with each trade, so a jump can't be matched to a trade that just happened. */
  async function board() {
    if (shown && now() - shown.at < (phase() === 'live' ? cfg.everyMs : 60_000) && shown.v.phase === phase()) return shown.v
    const base = { phase: phase(), start: cfg.start, end: cfg.end, prizes: cfg.prizes, pot: cfg.prizes.reduce((s, p) => s + p.usd * (p.to - p.from + 1), 0), tradeBoost: cfg.tradeBoost, heldBoost: cfg.heldBoost, holdHours: cfg.holdHours, holdMin: cfg.holdMin, ...(cfg.flipMinutes ? { flipMinutes: cfg.flipMinutes } : {}) }
    if (base.phase === 'soon') { shown = { at: now(), v: { ...base, rows: [], people: 0, since: null, updated: now() } }; return shown.v }
    const t = await table(), first = [...deals.values()].filter(counts).reduce((m, d) => Math.min(m, d.i), Infinity)
    const v = { ...base, people: t.length, since: Number.isFinite(first) ? first : null, updated: now(), rows: t.slice(0, 100).map((x, i): Row => ({ rank: i + 1, name: x.w.name, id: idOf(x.a), volume: blur(x.total), boost: x.boost, prize: prize(i + 1) })) }
    shown = { at: now(), v }; return v
  }

  // ---------- joining ----------
  const clean = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16)
  const hash = (k: Hex) => keccak256(k)
  const who = (b: any) => { const p = typeof b?.address === 'string' && b.address.length < 2200 ? parseAddress(b.address) : null; if (!p || !/^0x[0-9a-f]{64}$/i.test(b?.key ?? '')) throw no(400, 'Malformed request'); return { id: String(p.account), account: p.account, key: hash(b.key) } }
  /** Adds trades to an entry. The first one that checks out is what opens it, so nobody can sit on an account that isn't theirs. */
  async function claim(b: any) {
    const me = who(b); if (phase() === 'soon') throw no(400, 'The competition has not started yet'); if (cfg.end && now() > cfg.end + GRACE) throw no(400, 'The competition is over')
    const list = Array.isArray(b.claims) ? b.claims.slice(0, 400) : []; if (list.some((x: any) => !Number.isInteger(x?.i) || typeof x?.b !== 'bigint' || x.b < 0n || x.b >= FIELD)) throw no(400, 'Malformed request')
    await sync()
    const mine = list.filter((x: any) => { const d = deals.get(x.i); return d && counts(d) && complete(partialOf(me.account, x.b), d.got, getAddress(d.token)) === d.c }).map((x: any) => x.i as number)
    await state.lock('contest', 20, async () => {
      const book = await read(); let w = book.who[me.id]
      if (w && w.key !== me.key) throw no(403, 'This account is already entered from somewhere else')
      if (!w) { if (!mine.length) throw no(409, 'Make one trade first, then you’re in'); w = book.who[me.id] = { name: '', key: me.key, at: now(), claims: [], holds: [] }; await state.put('contest:to:' + me.id, b.address) }
      const name = clean(b.name); if (name) { if (Object.entries(book.who).some(([a, x]) => a !== me.id && x.name.toLowerCase() === name.toLowerCase())) throw no(409, 'That name is taken'); w.name = name } else if (!w.name) w.name = 'Nobody ' + (parseInt(idOf(me.id).slice(0, 4), 16) % 9000 + 1000)
      const had = new Set(w.claims); for (const i of mine) if (!had.has(i)) { w.claims.push(i); had.add(i) }
      await state.put('contest', book)
    })
    return mineOf(me.id)
  }
  /** Shows that this account still holds enough of our coin, and since when. The proof is a real one, for a trade that can never go through, so it is only ever checked. */
  async function hold(b: any) {
    const me = who(b), { i, blinding, amount, inner, proof, ext } = b ?? {}; if (phase() === 'soon') throw no(400, 'The competition has not started yet')
    if (!Number.isInteger(i) || i < 1 || [blinding, amount, inner].some(x => typeof x !== 'bigint' || x < 0n || x >= FIELD)) throw no(400, 'Malformed request')
    const bk = await read(), w = bk.who[me.id]; if (!w) throw no(409, 'Make one trade first, then you’re in'); if (w.key !== me.key) throw no(403, 'This account is already entered from somewhere else')
    await sync()
    const leaf = await leafAt(i), n = poseidon2([inner, BigInt(i)]) as bigint, blank = poseidon2([b.blank ?? 0n, 0n]) as bigint
    if (!leaf || complete(partialOf(me.account, blinding), amount, getAddress(cfg.token)) !== leaf.c) throw no(400, 'That balance could not be checked')
    // Exactly two notes go into a proof. One is the held note, and the other has to be the empty one, so nothing else can stand in for it.
    const ns = proof?.nullifiers?.map(String) ?? []; if (ns.length !== 2 || !ns.includes(String(n)) || !ns.includes(String(blank)) || n === blank) throw no(400, 'That proof does not match')
    if (String(ext?.token).toLowerCase() !== token() || typeof ext?.amount !== 'bigint' || ext.amount < BigInt(cfg.holdMin) * 10n ** 18n) throw no(400, `Hold at least ${Number(cfg.holdMin).toLocaleString('en-US')} SORI`)
    const said = await o.simulate(proof, ext); if (said !== 'TooLittle') throw no(400, 'That proof does not check out')
    await state.lock('contest', 20, async () => { const f = await read(), x = f.who[me.id]; if (x && !x.holds.some(h => h.n === n)) { x.holds.push({ n, from: leaf.t, block: leaf.block }); await state.put('contest', f) } })
    return mineOf(me.id)
  }
  async function leafAt(i: number) {
    const d = deals.get(i); if (d) return { c: d.c, t: d.t, block: d.block }
    const l = (await logs(BigInt(c.deployBlock), await pub.getBlockNumber({ cacheTime: 0 }))).find(l => l.eventName === 'NewCommitment' && Number(l.args.index) === i); return l ? { c: l.args.commitment as bigint, t: await clock(l.blockNumber), block: l.blockNumber as bigint } : null
  }
  async function mineOf(id: string) {
    const t = await table(), k = t.findIndex(x => x.a === id), w = (await read()).who[id]; if (!w) return { in: false }
    const s = score(w), live = w.holds.filter(h => !h.until)
    return { in: true, name: w.name, id: idOf(id), rank: k < 0 ? null : k + 1, prize: k < 0 ? 0 : prize(k + 1), volume: s.total, plain: s.plain, trades: s.trades, claimed: w.claims.length, heldSince: live.length ? Math.min(...live.map(h => h.from)) : null }
  }
  /** Who to pay, and where. Only for whoever runs the contest, and only once late trades can no longer be added. */
  async function winners() {
    if (phase() !== 'over') throw no(409, 'The competition is still running'); if (now() < cfg.end! + GRACE) throw no(409, 'People have a day to add their last trades. Come back then.')
    const n = Math.max(...cfg.prizes.map(p => p.to)), t = (await table()).slice(0, n)
    return Promise.all(t.map(async (x, i) => ({ rank: i + 1, name: x.w.name, volume: x.total, prize: prize(i + 1), address: String(await state.get('contest:to:' + x.a) ?? '') })))
  }
  return { board, claim, hold, winners, async me(b: any) { const m = who(b), w = (await read()).who[m.id]; if (!w || w.key !== m.key) return { in: false }; return mineOf(m.id) } }
}
