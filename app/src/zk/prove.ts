import { bytesToHex, hexToBytes, pad, toHex, type Hex } from 'viem'
import { poseidon2 } from 'poseidon-lite/poseidon2'
import { FIELD, ETH, LEVELS, ZERO, commitmentOf, encryptNote, hashExt, nullifierOf, partialOf, randomField, type ExtData, type Note, type Signer, type Tree } from './core'

export type ProofStruct = {
  root: bigint; nullifiers: readonly [bigint, bigint]; commitments: readonly [bigint, bigint]; proof: Hex
}
/** Runs stark/stark.c. Takes 10 public values, 59 private ones and 32 random bytes. Returns an empty array if the statement is false. */
export type Prover = (input: Uint8Array, force?: boolean) => Promise<Uint8Array>
export type Action =
  | { kind: 'swap'; amount: bigint; tokenOut: Hex; minOut: bigint; deadline: bigint; maxFeeBps: bigint; route?: Hex }
  | { kind: 'withdraw'; amount: bigint; recipient: Hex }
  | { kind: 'send'; amount: bigint; to: { account: bigint; encPublic: Uint8Array; kemPublic: Uint8Array; noteKey?: Uint8Array } }

export type Request = {
  chainId: number; vault: Hex; signer: Signer; tree: Tree
  token: Hex; inputs: Note[]; action: Action
  relayer?: Hex; relayFee?: bigint
  /** False for the first vault, which had one way to trade and no field for a route. */
  routed?: boolean
  /** Tests only. */
  tamper?: (w: Record<string, any>) => void; force?: boolean
}

/** Picks one or two notes that cover `need`. The contract spends at most two at a time. */
export function pickNotes(notes: Note[], token: Hex, need: bigint): Note[] | null {
  const mine = notes.filter(n => n.token.toLowerCase() === token.toLowerCase()).sort((a, b) => (a.amount < b.amount ? -1 : 1))
  const one = mine.find(n => n.amount >= need)
  if (one) return [one]
  for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length; j++) if (mine[i].amount + mine[j].amount >= need) return [mine[i], mine[j]]
  return null
}

export async function prove(r: Request, run: Prover): Promise<{ proof: ProofStruct; ext: ExtData; pub: bigint[]; /** One step short of each nullifier. Showing one says which leaf it belongs to, and nothing more. */ inner: bigint[] }> {
  const { view } = r.signer, { action } = r
  const relayFee = r.relayFee ?? 0n
  const isEth = r.token.toLowerCase() === ETH.toLowerCase()
  const swap = action.kind === 'swap'
  const amount = action.kind === 'send' ? 0n : action.amount
  const leaving = amount + (isEth ? relayFee : 0n)
  const sumIn = r.inputs.reduce((t, n) => t + n.amount, 0n)
  const sent = action.kind === 'send' ? action.amount : 0n
  const change = sumIn - leaving - sent
  if (change < 0n) throw new Error('Not enough balance')
  if (!isEth && !swap && relayFee > 0n) throw new Error('Relayed coin withdrawals are not supported. Sell to ETH first.')

  const note = (amt: bigint, account: bigint): Note => ({ amount: amt, token: r.token, blinding: randomField(), account })
  const outs = [note(sent, action.kind === 'send' ? action.to.account : view.account), note(change, view.account)]
  const encTo = [action.kind === 'send' ? action.to : view, view]
  // Put the two notes in a random order, so position says nothing about which one is change.
  if (crypto.getRandomValues(new Uint8Array(1))[0] & 1) { outs.reverse(); encTo.reverse() }
  const inputs = [...r.inputs]
  while (inputs.length < 2) inputs.push({ ...note(0n, view.account), index: 0 })

  const legBlinding = randomField()
  const ext: ExtData = {
    token: leaving > 0n ? r.token : ZERO,
    amount,
    recipient: action.kind === 'withdraw' ? action.recipient : ZERO,
    tokenOut: swap ? action.tokenOut : ZERO,
    minOut: swap ? action.minOut : 0n,
    legPartial: swap ? partialOf(view.account, legBlinding) : 0n,
    deadline: swap ? action.deadline : 0n,
    relayer: relayFee > 0n ? r.relayer ?? ZERO : ZERO,
    relayFee,
    maxFeeBps: swap ? action.maxFeeBps : 0n,
    note0: encryptNote(outs[0], encTo[0]),
    note1: encryptNote(outs[1], encTo[1]),
    // The result of a swap is only known on chain, so its note carries amount 0 and is completed from the event.
    legNote: swap ? encryptNote({ amount: 0n, token: action.tokenOut, blinding: legBlinding }, view) : '0x',
    ...(r.routed === false ? {} : { route: swap ? action.route ?? '0x' : '0x' }),
  }
  const witness: Record<string, any> = {
    root: r.tree.root,
    publicAmount: leaving === 0n ? 0n : FIELD - leaving,
    publicToken: BigInt(ext.token),
    extDataHash: hashExt(r.chainId, r.vault, ext),
    nullifiers: inputs.map(n => nullifierOf(n, view.nullKey)),
    commitments: outs.map(commitmentOf),
    isSwap: swap ? 1n : 0n,
    legPartial: ext.legPartial,
    token: BigInt(r.token),
    signKey: r.signer.key, signedByAgent: r.signer.agent ? 1n : 0n,
    ownerPub: view.ownerPub, agentPub: view.agentPub, nullKey: view.nullKey,
    inAmount: inputs.map(n => n.amount), inBlinding: inputs.map(n => n.blinding), inIndex: inputs.map(n => BigInt(n.index ?? 0)),
    inPath: inputs.map(n => (n.amount > 0n ? r.tree.path(n.index!) : Array<bigint>(LEVELS).fill(0n))),
    outAmount: outs.map(n => n.amount), outAccount: outs.map(n => n.account), outBlinding: outs.map(n => n.blinding),
    legBlinding,
  }
  r.tamper?.(witness)
  const w = witness
  const pub: bigint[] = [w.root, w.publicAmount, w.publicToken, w.extDataHash, ...w.nullifiers, ...w.commitments, w.isSwap, w.legPartial]
  const priv: bigint[] = [w.signKey, w.signedByAgent, w.ownerPub, w.agentPub, w.nullKey, w.token, ...w.inAmount, ...w.inBlinding, ...w.inIndex, ...w.inPath.flat(), ...w.outAmount, ...w.outAccount, ...w.outBlinding, w.legBlinding]
  if (pub.length !== 10 || priv.length !== 59) throw new Error('Bad proof input')
  const input = new Uint8Array(70 * 32);[...pub, ...priv].forEach((x, i) => input.set(hexToBytes(pad(toHex(x), { size: 32 })), 32 * i)); input.set(crypto.getRandomValues(new Uint8Array(32)), 69 * 32)
  const out = await run(input, r.force)
  if (!out.length) throw new Error('This cannot be proven')
  return { ext, pub, inner: inputs.map(n => poseidon2([commitmentOf(n), view.nullKey])), proof: { root: w.root, nullifiers: w.nullifiers, commitments: w.commitments, proof: bytesToHex(out) } }
}
