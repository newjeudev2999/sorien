import type { Hex } from 'viem'

/** One trade, broken into uneven pieces and spread over time. It lives on this device only. Amounts are in wei, of ETH when buying and of the coin when selling. */
export type Quiet = {
  id: number; who: string; coin: Hex; symbol: string; buy: boolean; mins: number
  pieces: bigint[]; /** Wait before each piece, in ms. The first one goes straight away. */ gaps: number[]
  done: number; spent: bigint; got: bigint
  /** What one unit cost when it started, and how much worse than that (0.25 is 25%) is still fine. */ base: number; cap: number
  next: number; fails: number; state: 'on' | 'paused' | 'done'; note?: string
  /** A piece that has been sent but not yet seen in the balance. It is never sent again until it has shown up or can no longer land. */ flight?: { had: bigint; eth: bigint; at: number }
}
/** A trade carries a 3 minute deadline on chain. After this long, one that has not shown up never will. */
export const GONE = 240_000
/** Past this, the tab was shut or the device slept. Prices have moved on, so it asks before carrying on. */
export const LATE = 600_000

const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32
/** Uneven pieces that add up to exactly the total. They are cut to round-looking amounts, the kind people type, and the last one takes whatever is left over. */
export function split(total: bigint, n: number, r = rnd): bigint[] {
  if (n < 2) return [total]
  const w = Array.from({ length: n }, () => .55 + r() * .9), sum = w.reduce((a, b) => a + b, 0)
  let unit = 1n; while (unit * 400n * BigInt(n) <= total) unit *= 10n // the average piece is 40 to 400 units
  const out: bigint[] = []; let left = total
  for (let i = 0; i < n - 1; i++) { let p = (total * BigInt(Math.round((w[i] / sum) * 1e6)) / 1_000_000n / unit) * unit; if (p < 1n) p = 1n; out.push(p); left -= p }
  return left > 0n ? [...out, left] : [total]
}
/** Uneven waits that add up to the whole stretch. */
export function waits(ms: number, n: number, r = rnd): number[] {
  const w = Array.from({ length: Math.max(0, n - 1) }, () => .4 + r() * 1.2), sum = w.reduce((a, b) => a + b, 0)
  return [0, ...w.map(x => Math.round((x / sum) * ms))]
}
/** The worst price, as cost per unit, that this order will still take. */
export const limit = (q: Pick<Quiet, 'buy' | 'base' | 'cap'>) => (q.buy ? q.base * (1 + q.cap) : q.base / (1 - q.cap))
