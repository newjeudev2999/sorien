// The relayer brings deposits in, sends private trades, and runs the ferry.
// It can refuse or delay a request. It cannot change one, and it cannot move user funds.
import { createServer, type IncomingMessage } from 'node:http'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { encodeFunctionData, getAddress, isAddress, type Hex, type PublicClient, type WalletClient } from 'viem'
import { gateAbi, vaultAbi, type Contracts } from '../app/src/zk/chain'
import { FIELD, HYPE, ZERO, hashExt, type ExtData } from '../app/src/zk/core'
import type { ProofStruct } from '../app/src/zk/prove'

const MAX_FEE = 20_000_000_000_000_000n // the contract's own ceiling, 0.02 HYPE
// Starting guesses. The relayer raises or lowers them as it sees real costs, since a rollup also charges for data.
const GAS = { trade: 5_200_000n, enter: 1_500_000n, ride: 5_200_000n }
export const json = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))
export const unjson = (s: string) => JSON.parse(s, (_, v) => (typeof v === 'string' && /^\d{1,80}n$/.test(v) ? BigInt(v.slice(0, -1)) : v))

type Ticket = { id: string; proof: ProofStruct; ext: ExtData; at: number; state: 'waiting' | 'left' | 'gone'; in?: boolean; tx?: Hex }
type Opts = {
  pub: PublicClient; wallet: WalletClient; c: Contracts; origin?: string
  file: string; blocked?: Set<string>; ferryEveryMs: number; now?: () => number
}
class Refuse extends Error { constructor(public status: number, m: string) { super(m) } }

export function createRelayer(o: Opts) {
  const { pub, wallet, c } = o
  const me = wallet.account!.address
  const now = o.now ?? Date.now
  let tickets: Ticket[] = existsSync(o.file) ? unjson(readFileSync(o.file, 'utf8')) : []
  const save = () => { writeFileSync(o.file + '.tmp', json(tickets)); renameSync(o.file + '.tmp', o.file) }
  let nextFerry = now() + o.ferryEveryMs

  // One transaction at a time, so nonces never clash.
  let line: Promise<unknown> = Promise.resolve()
  const cost = { ...GAS }, learn = (k: keyof typeof GAS, g: bigint) => { cost[k] = g > cost[k] ? g : (cost[k] * 9n + g) / 10n }
  let lastGas = 0n
  const send = (to: Hex, data: Hex, kind?: keyof typeof GAS): Promise<Hex> => {
    const run = line.then(async () => {
      const gas = await pub.estimateGas({ account: me, to, data }) // reverts here before we spend anything
      const hash = await wallet.sendTransaction({ account: wallet.account!, chain: wallet.chain, to, data, gas: (gas * 12n) / 10n })
      const r = await pub.waitForTransactionReceipt({ hash })
      if (r.status !== 'success') throw new Refuse(502, 'The transaction failed on chain')
      lastGas = r.gasUsed; if (kind) learn(kind, r.gasUsed)
      return hash
    })
    line = run.catch(() => {})
    return run
  }
  async function fees() {
    const price = await pub.getGasPrice()
    const f = (g: bigint) => { const x = (price * g * 13n) / 10n; return x > MAX_FEE ? MAX_FEE : x }
    return { trade: f(cost.trade), enter: f(cost.enter), ride: f(cost.ride) }
  }
  const checkShape = (b: any): { proof: ProofStruct; ext: ExtData } => {
    const u = (x: unknown) => typeof x === 'bigint' && x >= 0n && x < 2n ** 256n
    const p = b?.proof, e = b?.ext
    const ok = p && e && [p.root, ...(p.nullifiers ?? []), ...(p.commitments ?? []), e.amount, e.minOut, e.legPartial, e.deadline, e.relayFee, e.maxFeeBps].every(u)
      && p.nullifiers?.length === 2 && p.commitments?.length === 2 && typeof p.proof === 'string' && /^0x[0-9a-f]{162752}$/i.test(p.proof) && [e.token, e.recipient, e.tokenOut, e.relayer].every((a: any) => isAddress(a, { strict: false }))
      && [e.note0, e.note1, e.legNote].every((n: any) => typeof n === 'string' && /^0x([0-9a-f]{2}){0,200}$/i.test(n))
    if (!ok) throw new Refuse(400, 'Malformed request')
    if (getAddress(e.relayer) !== getAddress(me)) throw new Refuse(400, 'This was made for another relayer')
    return { proof: p, ext: e }
  }
  const simulate = async (proof: ProofStruct, ext: ExtData) => {
    try { await pub.simulateContract({ account: me, address: c.vault, abi: vaultAbi, functionName: 'transact', args: [proof, ext] as never }) }
    catch (err: any) { throw new Refuse(400, err?.cause?.data?.errorName ?? err?.shortMessage ?? 'Rejected by the vault') }
  }

  const routes: Record<string, (b: any) => Promise<unknown>> = {
    async 'GET /info'() {
      const waiting = new Map<string, number>()
      for (const t of tickets) if (t.state === 'waiting') waiting.set(String(t.ext.amount), (waiting.get(String(t.ext.amount)) ?? 0) + 1)
      const read = (f: any) => pub.readContract({ address: c.vault, abi: vaultAbi, functionName: f })
      const [cap, exposure, feeBps, minRiders, ferries, paused] = await Promise.all(['cap', 'exposure', 'feeBps', 'minRiders', 'ferries', 'paused'].map(read))
      return { relayer: me, fees: await fees(), nextFerry, waiting: Object.fromEntries(waiting), cap, exposure, feeBps, minRiders, ferries, paused }
    },
    async 'POST /relay'(b) {
      const { proof, ext } = checkShape(b)
      if (ext.relayFee < ((await fees()).trade * 8n) / 10n) throw new Refuse(400, 'Gas moved. Try again.')
      await simulate(proof, ext)
      return { tx: await send(c.vault, encodeFunctionData({ abi: vaultAbi, functionName: 'transact', args: [proof, ext] as never }), 'trade') }
    },
    async 'POST /enter'(b) {
      const { partial, refundTo, size, note, tx } = b ?? {}
      if (typeof partial !== 'bigint' || partial >= FIELD || typeof size !== 'bigint' || !isAddress(refundTo ?? '', { strict: false }) || !/^0x([0-9a-f]{2}){0,200}$/i.test(note ?? '')) throw new Refuse(400, 'Malformed request')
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
      return { tx: await send(c.gate, encodeFunctionData({ abi: gateAbi, functionName: 'enter', args: [partial, refundTo, size, fee, note] }), 'enter') }
    },
    async 'POST /board'(b) {
      const { proof, ext } = checkShape(b)
      if (ext.token.toLowerCase() !== HYPE.toLowerCase() || ext.tokenOut !== ZERO || ext.amount === 0n) throw new Refuse(400, 'Only HYPE withdrawals take the ferry')
      if (ext.relayFee < ((await fees()).ride * 8n) / 10n) throw new Refuse(400, 'Gas moved. Try again.')
      const id = proof.nullifiers.map(String).sort().join('-')
      const clash = tickets.some(t => t.state === 'waiting' && t.proof.nullifiers.some(n => proof.nullifiers.includes(n)))
      if (clash) throw new Refuse(409, 'That balance is already on board')
      await simulate(proof, ext)
      tickets.push({ id, proof, ext, at: now(), state: 'waiting' }); save()
      return { ticket: id, nextFerry }
    },
    async 'POST /ticket'(b) {
      const t = tickets.find(t => t.id === b?.ticket)
      if (!t) throw new Refuse(404, 'No such ticket')
      return { state: t.state, tx: t.tx, nextFerry }
    },
  }

  const chainId = wallet.chain!.id
  const pubOf = ({ proof: p, ext: e }: Ticket) => [p.root, FIELD - e.amount - e.relayFee, BigInt(e.token), hashExt(chainId, c.vault, e), ...p.nullifiers, ...p.commitments, 0n, 0n]
  async function sail(): Promise<Hex[]> {
    nextFerry = now() + o.ferryEveryMs
    const min = Number(await pub.readContract({ address: c.vault, abi: vaultAbi, functionName: 'minRiders' }))
    const out: Hex[] = []
    for (const size of new Set(tickets.filter(t => t.state === 'waiting').map(t => t.ext.amount))) {
      const crew: Ticket[] = []
      for (const t of tickets.filter(t => t.state === 'waiting' && t.ext.amount === size)) {
        try { await simulate(t.proof, t.ext); crew.push(t) } catch (e) { if (/Spent/.test(String(e))) t.state = 'gone' }
      }
      for (let i = 0; i < crew.length;) {
        // Boats of at most 20, and never leave fewer than the minimum behind for the last one.
        const left = crew.length - i
        const take = left <= 20 ? left : left - 20 >= min ? 20 : left - min
        const boat = crew.slice(i, i + take); i += take
        if (boat.length < min) break
        // Shuffled, so the order people boarded does not show on chain.
        for (let k = boat.length - 1; k > 0; k--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (k + 1);[boat[k], boat[j]] = [boat[j], boat[k]] }
        // One proof nearly fills a transaction, so everyone checks in first, then all leave in one.
        let g = 0n, n = 0n
        for (const t of boat) if (!t.in) { await send(c.vault, encodeFunctionData({ abi: vaultAbi, functionName: 'checkIn', args: [pubOf(t), t.proof.proof] as never })); g += lastGas; n++; t.in = true; save() }
        const tx = await send(c.vault, encodeFunctionData({ abi: vaultAbi, functionName: 'ferry', args: [boat.map(t => ({ ...t.proof, proof: '0x' })), boat.map(t => t.ext)] as never }))
        if (n) learn('ride', g / n + lastGas / BigInt(boat.length))
        for (const t of boat) { t.state = 'left'; t.tx = tx; t.proof = { ...t.proof, proof: '0x' } }
        out.push(tx)
      }
    }
    // Forget finished tickets after a day. Nothing about a rider is kept longer than needed.
    tickets = tickets.filter(t => t.state === 'waiting' || now() - t.at < 86_400_000); save()
    return out
  }

  const body = (req: IncomingMessage) => new Promise<string>((ok, no) => {
    let s = ''; req.on('data', d => { s += d; if (s.length > 200_000) { no(new Refuse(413, 'Too big')); req.destroy() } }); req.on('end', () => ok(s)); req.on('error', no)
  })
  const server = createServer(async (req, res) => {
    const h = { 'access-control-allow-origin': o.origin ?? '*', 'access-control-allow-headers': 'content-type', 'content-type': 'application/json' }
    if (req.method === 'OPTIONS') { res.writeHead(204, h).end(); return }
    try {
      const f = routes[`${req.method} ${(req.url ?? '').split('?')[0]}`]
      if (!f) throw new Refuse(404, 'Not found')
      const raw = req.method === 'POST' ? await body(req) : ''
      let b; try { b = raw ? unjson(raw) : undefined } catch { throw new Refuse(400, 'Malformed request') }
      const out = json(await f(b))
      res.writeHead(200, h).end(out)
    } catch (e: any) {
      // No request details are logged. They could tie a person to a trade.
      if (!(e instanceof Refuse)) console.error('relayer error:', e?.shortMessage ?? e?.name)
      res.writeHead(e instanceof Refuse ? e.status : 500, h).end(json({ error: e instanceof Refuse ? e.message : 'The relayer could not send this. Nothing was taken.' }))
    }
  })
  server.keepAliveTimeout = 65_000
  return { server, sail, tickets: () => tickets, me }
}
