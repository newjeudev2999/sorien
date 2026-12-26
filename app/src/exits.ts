import type { Hex } from 'viem'

export type Leg = { /** Sell when a coin is worth this many times what you paid. */ x: number; pct: number; amt: bigint; done: boolean; got: bigint }
/** When to sell a coin you hold. It lives on this device only. Prices are ETH per coin. */
export type Exit = {
  id: number; who: string; coin: Hex; symbol: string; /** What each coin cost, or the price on the day if we never saw you buy it. */ entry: number; paid: boolean
  qty: bigint; left: bigint; legs: Leg[]; /** 0.3 sells the rest once it is down 30%. 0 is off. */ stop: number; /** The stop climbs as the price does, and never comes back down. */ follow: boolean; peak: number
  got: bigint; state: 'on' | 'paused' | 'done'; /** The stop went off, so everything left is being sold whatever the price does next. */ out?: boolean
  seen: number; fails: number; note?: string
  /** A sell that was sent and has not shown up in the balance yet. */ flight?: { leg: number; had: bigint; eth: bigint; at: number }
}
/** How long before a sell that has not shown up is tried again. The same pieces of balance can't be spent twice, so only one of them can ever land. */
export const RETRY = 45_000

export const stopAt = (p: Pick<Exit, 'stop' | 'follow' | 'peak' | 'entry'>) => (p.stop > 0 ? (p.follow ? Math.max(p.peak, p.entry) : p.entry) * (1 - p.stop) : 0)
export const nextLeg = (p: Pick<Exit, 'legs'>) => p.legs.findIndex(l => !l.done && l.amt > 0n)
/** Cuts a balance into the shares asked for. When they come to 100%, the last one takes every last bit. */
export function cut(held: bigint, legs: { x: number; pct: number }[]): Leg[] {
  const s = [...legs].sort((a, b) => a.x - b.x), sum = s.reduce((t, l) => t + l.pct, 0); let used = 0n
  return s.map((l, i) => { const amt = sum >= 100 && i === s.length - 1 ? held - used : (held * BigInt(Math.round(l.pct * 100))) / 10_000n; used += amt; return { x: l.x, pct: l.pct, amt, done: false, got: 0n } })
}
/** The plan after a sell has landed. `moved` is what really left the balance, which can be less than was asked for. */
export function sold(p: Exit, leg: number, moved: bigint, eth: bigint, dust: bigint): Exit {
  const left = p.left > moved ? p.left - moved : 0n, got = p.got + eth
  let legs = p.legs
  if (leg >= 0) { const l = legs[leg], rest = l.amt > moved ? l.amt - moved : 0n, crumb = rest <= dust; legs = legs.map((q, i) => (i === leg ? { ...q, amt: crumb ? q.amt : rest, done: crumb, got: q.got + eth } : q)) }
  const open = legs.some(l => !l.done && l.amt > 0n), end = left <= dust || (!p.out && !open && !p.stop)
  return { ...p, legs, left, got, flight: undefined, fails: 0, note: undefined, state: end ? 'done' : p.state }
}
/** After selling some by hand, what is left is shared out again so the plan never tries to sell more than you hold. */
export function shrink(p: Exit, held: bigint): Exit {
  if (held >= p.left) return p
  return { ...p, left: held, legs: p.legs.map(l => (l.done ? l : { ...l, amt: (l.amt * held) / p.left })) }
}
