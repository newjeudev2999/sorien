// Everything that reads the chain. Shared by the terminal, the relayer and the tests.
import { getAddress, type Hex, type PublicClient } from 'viem'
import { EXT_TUPLE, HYPE, Tree, commitmentOf, complete, decryptNote, NOTE_BYTES, depositBlinding, depositPartial, nullifierOf, type Note, type View } from './core'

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
  { type: 'function', name: 'keyOf', stateMutability: 'view', inputs: [{ name: 't', type: 'address' }], outputs: [key] },
  view('router', 'address'),
] as const
const routerAbi = [{ type: 'function', name: 'quoteExactIn', stateMutability: 'nonpayable', inputs: [{ ...key, name: 'key' }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' }], outputs: [{ type: 'uint256' }] }] as const

export type Contracts = { vault: Hex; gate: Hex; adapter: Hex; deployBlock: number }
export type Leaf = { commitment: bigint; index: number; token: Hex; amount: bigint; note: Hex }

export class Chain {
  tree = new Tree()
  leaves: Leaf[] = []
  spent = new Set<bigint>()
  private next: bigint
  private busy: Promise<void> | null = null
  constructor(public pub: PublicClient, public c: Contracts, public chainId: number, private step = 5000n) { this.next = BigInt(c.deployBlock) }

  sync() { return (this.busy ??= this.run().finally(() => { this.busy = null })) }
  private async run() {
    const head = await this.pub.getBlockNumber({ cacheTime: 0 })
    while (this.next <= head) {
      const to = this.next + this.step - 1n < head ? this.next + this.step - 1n : head
      const logs = await this.pub.getContractEvents({ address: this.c.vault, abi: vaultAbi, fromBlock: this.next, toBlock: to })
      for (const l of logs) {
        if (l.eventName === 'NewCommitment') {
          const a = l.args as { commitment: bigint; index: bigint; token: Hex; amount: bigint; note: Hex }
          if (Number(a.index) !== this.tree.size) throw new Error('Missed a vault event. Reload to sync again.')
          this.tree.insert(a.commitment)
          this.leaves.push({ ...a, index: Number(a.index) })
        } else if (l.eventName === 'NewNullifier') this.spent.add((l.args as { nullifier: bigint }).nullifier)
      }
      this.next = to + 1n
    }
  }

  /** Unspent notes of an account. Notes are checked against the tree, so a bad message cannot fake a balance. */
  notes(v: View, deposits = 200): Note[] {
    const boxes = Array.from({ length: deposits }, (_, i) => ({ blinding: depositBlinding(v, i), partial: depositPartial(v, i) }))
    const out: Note[] = []
    for (const l of this.leaves) {
      let n: Note | null = null
      const d = l.note.length === 2 + 2 * NOTE_BYTES ? decryptNote(l.note, v) : null
      if (d) n = { ...d, amount: l.amount > 0n ? l.amount : d.amount, token: l.amount > 0n ? getAddress(l.token) : d.token, account: v.account, index: l.index }
      if ((!n || commitmentOf(n) !== l.commitment) && l.amount > 0n && l.token.toLowerCase() === HYPE.toLowerCase()) {
        const b = boxes.find(b => complete(b.partial, l.amount, l.token) === l.commitment)
        n = b ? { amount: l.amount, token: HYPE, blinding: b.blinding, account: v.account, index: l.index } : null
      }
      if (n && n.amount > 0n && commitmentOf(n) === l.commitment && !this.spent.has(nullifierOf(n, v.nullKey))) out.push(n)
    }
    return out
  }

  /** What a trade pays before our fees, straight from Montra's own router. */
  async quote(token: Hex, buy: boolean, amountIn: bigint): Promise<bigint> {
    const [k, router] = await Promise.all([
      this.pub.readContract({ address: this.c.adapter, abi: adapterAbi, functionName: 'keyOf', args: [token] }),
      this.pub.readContract({ address: this.c.adapter, abi: adapterAbi, functionName: 'router' }),
    ])
    const { result } = await this.pub.simulateContract({ address: router as Hex, abi: routerAbi, functionName: 'quoteExactIn', args: [k as never, buy, amountIn] })
    return result
  }
}
export const balances = (notes: Note[]) => notes.reduce((m, n) => m.set(n.token, (m.get(n.token) ?? 0n) + n.amount), new Map<Hex, bigint>())
