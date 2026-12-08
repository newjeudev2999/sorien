// Must match stark/stark.c and contracts/src/SorienVault.sol exactly. Poseidon here is a hash over a prime field. No curve is involved.
import { poseidon2 } from 'poseidon-lite'
import nacl from 'tweetnacl'
import { bytesToHex, concat, encodeAbiParameters, getAddress, hexToBytes, keccak256, pad, toBytes, toHex, type Hex } from 'viem'

export const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n
export const LEVELS = 20
export const HYPE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE' as Hex
export const ZERO = '0x0000000000000000000000000000000000000000' as Hex
export const ZERO_LEAF = BigInt(keccak256(toBytes('sorien.vault.empty'))) % FIELD
const b32 = (n: bigint) => pad(toHex(n), { size: 32 })
export const randomField = () => BigInt(bytesToHex(crypto.getRandomValues(new Uint8Array(31))))

// ---------- accounts ----------

/** What any spender of an account needs to see and spend its notes. The agent gets this plus its own key. */
export type View = { ownerPub: bigint; agentPub: bigint; nullKey: bigint; account: bigint; noteKey: Uint8Array; encSecret: Uint8Array; encPublic: Uint8Array }
export type Signer = { view: View; key: bigint; agent: boolean }

const derive = (seed: Hex, tag: string) => keccak256(concat([seed, toHex(tag)]))

/** One 32-byte seed gives the main account (index 0) and every agent pocket (index 1 and up). */
export function deriveAccount(seed: Hex, index = 0): { view: View; owner: Signer; agent: Signer } {
  const t = (s: string) => BigInt(derive(seed, `sorien.${s}.${index}`)) % FIELD
  const ownerKey = t('owner'), agentKey = t('agent'), nullKey = t('null')
  const ownerPub = poseidon2([ownerKey, 1n]), agentPub = poseidon2([agentKey, 1n])
  const enc = nacl.box.keyPair.fromSecretKey(hexToBytes(derive(seed, `sorien.view.${index}`)))
  const view: View = { ownerPub, agentPub, nullKey, account: poseidon2([poseidon2([ownerPub, agentPub]), nullKey]), noteKey: hexToBytes(derive(seed, `sorien.notes.${index}`)), encSecret: enc.secretKey, encPublic: enc.publicKey }
  return { view, owner: { view, key: ownerKey, agent: false }, agent: { view, key: agentKey, agent: true } }
}

export const toAddress = (v: Pick<View, 'account' | 'encPublic'>) => 'sorien1' + b32(v.account).slice(2) + bytesToHex(v.encPublic).slice(2)
export function parseAddress(a: string): { account: bigint; encPublic: Uint8Array } | null {
  const m = /^sorien1([0-9a-f]{64})([0-9a-f]{64})$/.exec(a.trim().toLowerCase())
  if (!m) return null
  const account = BigInt('0x' + m[1])
  return account < FIELD ? { account, encPublic: hexToBytes(('0x' + m[2]) as Hex) } : null
}

// ---------- notes ----------

export type Note = { amount: bigint; token: Hex; blinding: bigint; account: bigint; index?: number }
export const partialOf = (account: bigint, blinding: bigint) => poseidon2([account, blinding])
export const complete = (partial: bigint, amount: bigint, token: Hex) => poseidon2([poseidon2([partial, amount]), BigInt(token)])
export const commitmentOf = (n: Note) => complete(partialOf(n.account, n.blinding), n.amount, n.token)
export const nullifierOf = (n: Note, nullKey: bigint) => poseidon2([poseidon2([commitmentOf(n), nullKey]), BigInt(n.index ?? 0)])

// Notes to yourself are locked with a secret key only you have. Notes to someone else use their X25519 key, which is a curve:
// if curves fall, old private sends could be read, though never spent. Both kinds look the same on chain.
export function encryptNote(n: Pick<Note, 'amount' | 'token' | 'blinding'>, to: { noteKey?: Uint8Array; encPublic: Uint8Array }): Hex {
  const nonce = crypto.getRandomValues(new Uint8Array(24))
  const plain = hexToBytes(concat([b32(n.amount), n.token, b32(n.blinding)]))
  const eph = nacl.box.keyPair()
  if (to.noteKey) return bytesToHex(new Uint8Array([...eph.publicKey, ...nonce, ...nacl.secretbox(plain, nonce, to.noteKey)]))
  return bytesToHex(new Uint8Array([...eph.publicKey, ...nonce, ...nacl.box(plain, nonce, to.encPublic, eph.secretKey)]))
}
export function decryptNote(data: Hex, v: View): Pick<Note, 'amount' | 'token' | 'blinding'> | null {
  const raw = hexToBytes(data)
  if (raw.length !== 156) return null
  const p = nacl.secretbox.open(raw.slice(56), raw.slice(32, 56), v.noteKey) ?? nacl.box.open(raw.slice(56), raw.slice(32, 56), raw.slice(0, 32), v.encSecret)
  if (!p) return null
  const h = bytesToHex(p).slice(2)
  return { amount: BigInt('0x' + h.slice(0, 64)), token: getAddress(('0x' + h.slice(64, 104)) as Hex), blinding: BigInt('0x' + h.slice(104)) }
}

// ---------- one-time deposit addresses ----------

const DEPOSIT_TAG = BigInt(keccak256(toBytes('sorien.deposit'))) % FIELD
/** Recoverable from the seed, so a deposit can always be found again on another device. */
export const depositBlinding = (v: View, i: number) => poseidon2([poseidon2([v.nullKey, DEPOSIT_TAG]), BigInt(i)])
export const depositPartial = (v: View, i: number) => partialOf(v.account, depositBlinding(v, i))

// ---------- Merkle tree ----------

export class Tree {
  zeros: bigint[] = []
  layers: bigint[][] = Array.from({ length: LEVELS + 1 }, () => [])
  constructor(leaves: bigint[] = []) {
    let z = ZERO_LEAF
    for (let i = 0; i <= LEVELS; i++) { this.zeros.push(z); z = poseidon2([z, z]) }
    for (const l of leaves) this.insert(l)
  }
  get size() { return this.layers[0].length }
  get root() { return this.layers[LEVELS][0] ?? this.zeros[LEVELS] }
  insert(leaf: bigint) {
    let i = this.size
    this.layers[0].push(leaf)
    for (let l = 0; l < LEVELS; l++) {
      const left = this.layers[l][i & ~1], right = this.layers[l][i | 1] ?? this.zeros[l]
      i >>= 1
      this.layers[l + 1][i] = poseidon2([left, right])
    }
  }
  path(i: number) {
    return Array.from({ length: LEVELS }, (_, l) => { const s = this.layers[l][i ^ 1] ?? this.zeros[l]; i >>= 1; return s })
  }
}

// ---------- external data ----------

export type ExtData = {
  token: Hex; amount: bigint; recipient: Hex; tokenOut: Hex; minOut: bigint; legPartial: bigint; deadline: bigint
  relayer: Hex; relayFee: bigint; maxFeeBps: bigint; note0: Hex; note1: Hex; legNote: Hex
}
export const EXT_TUPLE = {
  type: 'tuple', name: 'e', components: [
    { name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'recipient', type: 'address' },
    { name: 'tokenOut', type: 'address' }, { name: 'minOut', type: 'uint256' }, { name: 'legPartial', type: 'uint256' },
    { name: 'deadline', type: 'uint256' }, { name: 'relayer', type: 'address' }, { name: 'relayFee', type: 'uint256' },
    { name: 'maxFeeBps', type: 'uint256' }, { name: 'note0', type: 'bytes' }, { name: 'note1', type: 'bytes' }, { name: 'legNote', type: 'bytes' },
  ],
} as const
export const hashExt = (chainId: number, vault: Hex, e: ExtData) =>
  BigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }, EXT_TUPLE], [BigInt(chainId), vault, e]))) % FIELD
