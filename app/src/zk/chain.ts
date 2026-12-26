// Everything that reads the chain. Shared by the terminal, the relayer and the tests.
import { getAddress, type Hex, type PublicClient } from 'viem'
import { EXT_TUPLE, ETH, Tree, commitmentOf, complete, decryptNote, NOTE_BYTES, depositBlinding, depositPartial, nullifierOf, type Note, type View } from './core'

const key = { type: 'tuple', components: [{ name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }] } as const
const proof = { type: 'tuple', name: 'p', components: [{ name: 'root', type: 'uint256' }, { name: 'nullifiers', type: 'uint256[2]' }, { name: 'commitments', type: 'uint256[2]' }, { name: 'proof', type: 'bytes' }] } as const
const view = (name: string, type: string, inputs: { type: string; name: string }[] = []) => ({ type: 'function', name, stateMutability: 'view', inputs, outputs: [{ type }] }) as const
export const vaultAbi = [
  { type: 'function', name: 'transact', stateMutability: 'nonpayable', inputs: [proof, EXT_TUPLE], outputs: [] },
  { type: 'function', name: 'checkIn', stateMutability: 'nonpayable', inputs: [{ name: 'pub', type: 'uint256[10]' }, { name: 'proof', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'ferry', stateMutability: 'nonpayable', inputs: [{ ...proof, type: 'tuple[]' }, { ...EXT_TUPLE, type: 'tuple[]' }], outputs: [] },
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
export const gateAbi = [
  { type: 'function', name: 'boxAddress', stateMutability: 'view', inputs: [{ name: 'p', type: 'uint256' }, { name: 'r', type: 'address' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'enter', stateMutability: 'nonpayable', inputs: [{ name: 'p', type: 'uint256' }, { name: 'r', type: 'address' }, { name: 'size', type: 'uint256' }, { name: 'relayFee', type: 'uint256' }, { name: 'note', type: 'bytes' }], outputs: [] },
  { type: 'function', name: 'refund', stateMutability: 'nonpayable', inputs: [{ name: 'p', type: 'uint256' }, { name: 'r', type: 'address' }], outputs: [] },
] as const
export const adapterAbi = [
  { type: 'function', name: 'quote', stateMutability: 'nonpayable', inputs: [{ name: 'token', type: 'address' }, { name: 'buying', type: 'bool' }, { name: 'amountIn', type: 'uint256' }], outputs: [{ type: 'uint256' }] },
  { type: 'error', name: 'NoPool', inputs: [{ name: 'token', type: 'address' }] },
] as const

export type Contracts = { vault: Hex; gate: Hex; adapter: Hex; deployBlock: number }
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
    while (k.boxes.length < deposits) { const i = k.boxes.length; k.boxes.push({ blinding: depositBlinding(v, i), partial: depositPartial(v, i) }); yield }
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

  /** What a trade pays before our fees, straight from the pool the coin trades in. */
  async quote(token: Hex, buy: boolean, amountIn: bigint): Promise<bigint> {
    const { result } = await this.pub.simulateContract({ address: this.c.adapter, abi: adapterAbi, functionName: 'quote', args: [token, buy, amountIn] })
    return result
  }
}
export const balances = (notes: Note[]) => notes.reduce((m, n) => m.set(n.token, (m.get(n.token) ?? 0n) + n.amount), new Map<Hex, bigint>())
