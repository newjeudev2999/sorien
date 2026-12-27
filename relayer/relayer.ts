// The relayer brings deposits in, sends private trades, and runs the ferry.
// It can refuse or delay a request. It cannot change one, and it cannot move user funds.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { encodeFunctionData, getAddress, isAddress, type Hex, type PublicClient, type WalletClient } from 'viem'
import { gateAbi, routed, vaultAbi as abi2, vaultAbiV1, type Contracts } from '../app/src/zk/chain'
import { FIELD, ETH, ZERO, hashExt, type ExtData } from '../app/src/zk/core'
import type { ProofStruct } from '../app/src/zk/prove'
import { createHash, timingSafeEqual } from 'node:crypto'
import { createContest } from './contest'
import { createVolume } from './volume'
import type { ContestCfg } from '../app/src/contest'
import { Busy, json, unjson, type State, type Ticket } from './state'
export { json, unjson }

const MAX_FEE = 20_000_000_000_000_000n // the contract's own ceiling, 0.02 ETH
// Starting guesses. The relayer raises or lowers them as it sees real costs, since a rollup also charges for data.
const GAS = { trade: 5_200_000n, enter: 1_500_000n, ride: 5_200_000n }

type Opts = {
  pub: PublicClient; wallet: WalletClient; c: Contracts; origin?: string
  state: State; blocked?: Set<string>; ferryEveryMs: number; contest?: ContestCfg; /** Opens the volume page and the winners' list. Kept as a secret on the server. */ prizeKey?: string; /** The vault before this one, so its trades are counted too. */ before?: { vault: Hex; deployBlock: number }; now?: () => number
}
class Refuse extends Error { constructor(public status: number, m: string) { super(m) } }

export function createRelayer(o: Opts) {
  const { pub, wallet, c } = o, two = routed(c), vaultAbi = (two ? abi2 : vaultAbiV1) as typeof abi2
  const me = wallet.account!.address
  const now = o.now ?? Date.now
  const { state } = o

  // One transaction at a time, so nonces never clash.
  const send = (to: Hex, data: Hex): Promise<{ hash: Hex; gas: bigint }> => state.lock('send', 100, async () => {
    const gas = await pub.estimateGas({ account: me, to, data }) // reverts here before we spend anything
    const hash = await wallet.sendTransaction({ account: wallet.account!, chain: wallet.chain, to, data, gas: (gas * 12n) / 10n })
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 })
    if (r.status !== 'success') throw new Refuse(502, 'The transaction failed on chain')
    return { hash, gas: r.gasUsed }
  })
  const learn = (k: keyof typeof GAS, g: bigint) => state.lock('data', 20, async () => {
    const d = await state.read(), was = d.cost[k] ?? GAS[k]
    d.cost[k] = g > was ? g : (was * 9n + g) / 10n; await state.write(d)
  }).catch(() => {}) // a missed lesson is fine
  async function fees() {
    const [price, { cost }] = await Promise.all([pub.getGasPrice(), state.read()])
    const f = (k: keyof typeof GAS) => { const x = (price * (cost[k] ?? GAS[k]) * 13n) / 10n; return x > MAX_FEE ? MAX_FEE : x }
    return { trade: f('trade'), enter: f('enter'), ride: f('ride') }
  }
  const checkShape = (b: any): { proof: ProofStruct; ext: ExtData } => {
    const u = (x: unknown) => typeof x === 'bigint' && x >= 0n && x < 2n ** 256n
    const p = b?.proof, e = b?.ext
    const ok = p && e && [p.root, ...(p.nullifiers ?? []), ...(p.commitments ?? []), e.amount, e.minOut, e.legPartial, e.deadline, e.relayFee, e.maxFeeBps].every(u)
      && p.nullifiers?.length === 2 && p.commitments?.length === 2 && typeof p.proof === 'string' && /^0x[0-9a-f]{173888}$/i.test(p.proof) && [e.token, e.recipient, e.tokenOut, e.relayer].every((a: any) => isAddress(a, { strict: false }))
      && [e.note0, e.note1, e.legNote].every((n: any) => typeof n === 'string' && /^0x([0-9a-f]{2}){0,1244}$/i.test(n))
    if (!ok || (two ? typeof e.route !== 'string' || !/^0x([0-9a-f]{2}){0,1024}$/i.test(e.route) : e.route !== undefined)) throw new Refuse(400, 'Malformed request')
    if (getAddress(e.relayer) !== getAddress(me)) throw new Refuse(400, 'This was made for another relayer')
    return { proof: p, ext: e }
  }
  const simulate = async (proof: ProofStruct, ext: ExtData) => {
    try { await pub.simulateContract({ account: me, address: c.vault, abi: vaultAbi, functionName: 'transact', args: [proof, ext] as never }) }
    catch (err: any) { throw new Refuse(400, err?.cause?.data?.errorName ?? err?.shortMessage ?? 'Rejected by the vault') }
  }

  const contest = o.contest && two ? createContest({ pub, c, state, cfg: o.contest, now, refuse: (s, m) => new Refuse(s, m), simulate: async (proof, ext) => {
    const s = checkShape({ proof, ext: { ...ext, relayer: me } }); void s
    try { await pub.simulateContract({ account: me, address: c.vault, abi: vaultAbi, functionName: 'transact', args: [proof, ext] as never }); return 'ok' } catch (err: any) { return err?.walk?.((x: any) => x?.data?.errorName)?.data?.errorName ?? err?.cause?.data?.errorName ?? '' }
  } }) : null
  const volume = createVolume({ pub, now, window: o.contest, vaults: [...(o.before ? [{ vault: o.before.vault, from: BigInt(o.before.deployBlock) }] : []), { vault: c.vault, from: BigInt(c.deployBlock) }] })
  const sha = (x: string) => createHash('sha256').update(x).digest(), isBoss = (k: unknown) => !!o.prizeKey && o.prizeKey.length >= 16 && typeof k === 'string' && timingSafeEqual(sha(k), sha(o.prizeKey))
  const boss = (k: unknown) => { if (!isBoss(k)) throw new Refuse(403, o.prizeKey ? 'That key is not right' : 'No key is set on the server yet') }
  const closed = () => { throw new Refuse(404, 'There is no competition right now') }
  const routes: Record<string, (b: any) => Promise<unknown>> = {
    async 'GET /info'() {
      const waiting = new Map<string, number>(), { tickets, nextFerry } = await state.read()
      for (const t of tickets) if (t.state === 'waiting') waiting.set(String(t.ext.amount), (waiting.get(String(t.ext.amount)) ?? 0) + 1)
      const read = (f: any) => pub.readContract({ address: c.vault, abi: vaultAbi, functionName: f })
      const [cap, exposure, feeBps, minRiders, ferries, paused, flowRoom] = await Promise.all(['cap', 'exposure', 'feeBps', 'minRiders', 'ferries', 'paused', 'flowRoom'].map(read))
      // With nobody waiting, a ferry time that has passed means the boat is idle, so the clock shows the next slot and not zero.
      const t = now(), every = o.ferryEveryMs, due = !nextFerry ? t + every : nextFerry > t || waiting.size ? nextFerry : nextFerry + Math.ceil((t - nextFerry) / every) * every
      return { relayer: me, fees: await fees(), nextFerry: due, waiting: Object.fromEntries(waiting), cap, exposure, feeBps, minRiders, ferries, paused, flowRoom }
    },
    async 'POST /volume'(b) { boss(b?.key); return volume() },
    async 'POST /contest/winners'(b) { if (!contest) return closed(); boss(b?.key); return contest.winners() },
    'GET /contest': () => (contest ? contest.board() : closed()), 'POST /contest/me': b => (contest ? contest.me(b) : closed()), 'POST /contest/claim': b => (contest ? contest.claim(b) : closed()), 'POST /contest/hold': b => (contest ? contest.hold(b) : closed()),
    async 'POST /relay'(b) {
      const { proof, ext } = checkShape(b)
      if (ext.relayFee < ((await fees()).trade * 8n) / 10n) throw new Refuse(400, 'Gas moved. Try again.')
      await simulate(proof, ext)
      const { hash, gas } = await send(c.vault, encodeFunctionData({ abi: vaultAbi, functionName: 'transact', args: [proof, ext] as never }))
      await learn('trade', gas); return { tx: hash }
    },
    async 'POST /enter'(b) {
      const { partial, refundTo, size, note, tx } = b ?? {}
      if (typeof partial !== 'bigint' || partial >= FIELD || typeof size !== 'bigint' || !isAddress(refundTo ?? '', { strict: false }) || !/^0x([0-9a-f]{2}){0,1244}$/i.test(note ?? '')) throw new Refuse(400, 'Malformed request')
      const box = await pub.readContract({ address: c.gate, abi: gateAbi, functionName: 'boxAddress', args: [partial, refundTo] })
      const fee = (await fees()).enter
      const bal = await pub.getBalance({ address: box })
      if (bal < size + fee) throw new Refuse(409, 'The deposit has not arrived yet')
      if (o.blocked?.size) {
        // Basic screening: the wallet that paid this address. It looks one step back only.
        if (!/^0x[0-9a-f]{64}$/i.test(tx ?? '')) throw new Refuse(400, 'Send the deposit transaction hash')
        const t = await pub.getTransaction({ hash: tx })
        if (t.to?.toLowerCase() !== box.toLowerCase()) throw new Refuse(400, 'That transaction did not pay this address')
        if (o.blocked.has(t.from.toLowerCase())) throw new Refuse(403, 'We cannot accept this deposit. Your refund wallet can take it back.')
      }
      const { hash, gas } = await send(c.gate, encodeFunctionData({ abi: gateAbi, functionName: 'enter', args: [partial, refundTo, size, fee, note] }))
      await learn('enter', gas); return { tx: hash }
    },
    async 'POST /board'(b) {
      const { proof, ext } = checkShape(b)
      if (ext.token.toLowerCase() !== ETH.toLowerCase() || ext.tokenOut !== ZERO || ext.amount === 0n) throw new Refuse(400, 'Only ETH withdrawals take the ferry')
      if (ext.relayFee < ((await fees()).ride * 8n) / 10n) throw new Refuse(400, 'Gas moved. Try again.')
      const id = proof.nullifiers.map(String).sort().join('-')
      await simulate(proof, ext)
      return state.lock('data', 20, async () => {
        const d = await state.read()
        if (d.tickets.some(t => t.state === 'waiting' && t.proof.nullifiers.some(n => proof.nullifiers.includes(n)))) throw new Refuse(409, 'That balance is already on board')
        if (d.tickets.filter(t => t.state === 'waiting').length >= 200) throw new Refuse(503, 'The ferry is full. Try again later.')
        await state.keepProof(id, proof.proof)
        d.tickets.push({ id, proof: { ...proof, proof: '0x' }, ext, at: now(), state: 'waiting' }); d.nextFerry ||= now() + o.ferryEveryMs
        await state.write(d); return { ticket: id, nextFerry: d.nextFerry }
      })
    },
    async 'POST /ticket'(b) {
      const { tickets, nextFerry } = await state.read(), t = tickets.find(t => t.id === b?.ticket)
      if (!t) throw new Refuse(404, 'No such ticket')
      return { state: t.state, tx: t.tx, nextFerry }
    },
    // Anyone may knock. It leaves only when it is time.
    async 'GET /sail'() {
      const { nextFerry } = await state.read()
      return { left: nextFerry && now() >= nextFerry ? (await sail(true)).length : 0 }
    },
  }

  const chainId = wallet.chain!.id
  const pubOf = ({ proof: p, ext: e }: Ticket) => [p.root, FIELD - e.amount - e.relayFee, BigInt(e.token), hashExt(chainId, c.vault, e), ...p.nullifiers, ...p.commitments, 0n, 0n]
  const mark = (ids: string[], f: (t: Ticket) => void) => state.lock('data', 20, async () => { const d = await state.read(); for (const t of d.tickets) if (ids.includes(t.id)) f(t); await state.write(d) })
  const sail = (onlyIfDue = false) => state.lock('sail', 310, async () => {
    const started = now(), out: Hex[] = []
    const due = await state.lock('data', 20, async () => {
      const d = await state.read(); if (onlyIfDue && now() < d.nextFerry) return false
      d.nextFerry = now() + o.ferryEveryMs
      // Forget finished tickets after a day. Nothing about a rider is kept longer than needed.
      d.tickets = d.tickets.filter(t => t.state === 'waiting' || now() - t.at < 86_400_000); await state.write(d); return true
    })
    if (!due) return out
    const { tickets } = await state.read(), min = Number(await pub.readContract({ address: c.vault, abi: vaultAbi, functionName: 'minRiders' }))
    for (const size of new Set(tickets.filter(t => t.state === 'waiting').map(t => t.ext.amount))) {
      const crew: Ticket[] = [], same = tickets.filter(t => t.state === 'waiting' && t.ext.amount === size)
      if (same.length < min) continue
      for (const t of same) {
        const proof = t.in ? '0x' : await state.proof(t.id)
        if (!proof) { await mark([t.id], x => { x.state = 'gone' }); continue }
        try { await simulate({ ...t.proof, proof }, t.ext); crew.push(t) } catch (e) { if (/Spent/.test(String(e))) { await mark([t.id], x => { x.state = 'gone' }); await state.keepProof(t.id, null) } }
      }
      for (let i = 0; i < crew.length;) {
        // Boats of at most 20, and never leave fewer than the minimum behind for the last one.
        const left = crew.length - i
        let take = left <= 20 ? left : left - 20 >= min ? 20 : left - min
        // The vault's speed limit decides how many can leave this hour. The rest wait for the next ferry.
        const room = await pub.readContract({ address: c.vault, abi: vaultAbi, functionName: 'flowRoom' }) as bigint
        take = Math.min(take, Number(room / size))
        if (take < min) break
        const boat = crew.slice(i, i + take); i += take
        if (boat.length < min) break
        // Shuffled, so the order people boarded does not show on chain.
        for (let k = boat.length - 1; k > 0; k--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (k + 1);[boat[k], boat[j]] = [boat[j], boat[k]] }
        // One proof nearly fills a transaction, so everyone checks in first, then all leave in one.
        let g = 0n, n = 0n
        for (const t of boat) if (!t.in) {
          if (now() - started > 200_000) { await state.lock('data', 20, async () => { const d = await state.read(); d.nextFerry = now(); await state.write(d) }); return out } // carry on in the next call
          g += (await send(c.vault, encodeFunctionData({ abi: vaultAbi, functionName: 'checkIn', args: [pubOf(t), await state.proof(t.id)] as never }))).gas; n++; await mark([t.id], x => { x.in = true })
        }
        const { hash, gas } = await send(c.vault, encodeFunctionData({ abi: vaultAbi, functionName: 'ferry', args: [boat.map(t => t.proof), boat.map(t => t.ext)] as never }))
        await mark(boat.map(t => t.id), t => { t.state = 'left'; t.tx = hash }); for (const t of boat) await state.keepProof(t.id, null)
        if (n) await learn('ride', g / n + gas / BigInt(boat.length))
        out.push(hash)
      }
    }
    return out
  })

  const body = (req: IncomingMessage) => new Promise<string>((ok, no) => {
    let s = ''; req.on('data', d => { s += d; if (s.length > 400_000) { no(new Refuse(413, 'Too big')); req.destroy() } }); req.on('end', () => ok(s)); req.on('error', no)
  })
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const h = { 'access-control-allow-origin': o.origin ?? '*', 'access-control-allow-headers': 'content-type', 'content-type': 'application/json' }
    if (req.method === 'OPTIONS') { res.writeHead(204, h).end(); return }
    try {
      const f = routes[`${req.method} ${(req.url ?? '').split('?')[0].replace(/^\/api(?=\/)/, '')}`]
      if (!f) throw new Refuse(404, 'Not found')
      const raw = req.method === 'POST' ? await body(req) : ''
      let b; try { b = raw ? unjson(raw) : undefined } catch { throw new Refuse(400, 'Malformed request') }
      const out = json(await f(b))
      res.writeHead(200, { ...h, 'cache-control': req.method === 'GET' && /\/contest(\?|$)/.test(req.url ?? '') ? 'public, s-maxage=30, stale-while-revalidate=120' : 'no-store' }).end(out)
    } catch (e: any) {
      if (e instanceof Busy) e = new Refuse(503, 'The relayer is busy. Try again in a minute.')
      // No request details are logged. They could tie a person to a trade.
      if (!(e instanceof Refuse)) console.error('relayer error:', e?.shortMessage ?? e?.name)
      res.writeHead(e instanceof Refuse ? e.status : 500, h).end(json({ error: e instanceof Refuse ? e.message : 'The relayer could not send this. Nothing was taken.' }))
    }
  }
  const server = createServer(handle); server.keepAliveTimeout = 65_000
  return { server, handle, sail, me }
}
