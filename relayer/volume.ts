// How much has been traded through Sorien. Every trade is public on chain, so this only adds them up. It knows nothing about who made them.
import type { Hex, PublicClient } from 'viem'
import { ETH } from '../app/src/zk/core'
import type { Volume } from '../app/src/contest'
const trade = { type: 'event', name: 'Trade', inputs: [{ name: 'tokenIn', type: 'address', indexed: true }, { name: 'tokenOut', type: 'address', indexed: true }, { name: 'amountIn', type: 'uint256' }, { name: 'amountOut', type: 'uint256' }] } as const
const DAY = 86_400_000

export function createVolume(o: { pub: PublicClient; vaults: { vault: Hex; from: bigint }[]; window?: { start: number | null; end: number | null }; now?: () => number }) {
  const now = o.now ?? Date.now, seen = new Map<string, { eth: number; buy: boolean; coin: string; t: number }>(), times = new Map<bigint, number>(), next = o.vaults.map(v => v.from)
  let last: { at: number; v: Volume } | null = null, busy: Promise<Volume> | null = null
  const clock = async (b: bigint) => { let t = times.get(b); if (t == null) times.set(b, t = Number((await o.pub.getBlock({ blockNumber: b })).timestamp) * 1000); return t }
  async function logs(address: Hex, from: bigint, to: bigint): Promise<any[]> {
    try { return await o.pub.getContractEvents({ address, abi: [trade], eventName: 'Trade', fromBlock: from, toBlock: to }) as any[] }
    catch (e) { if (to - from < 5000n) throw e; const mid = (from + to) / 2n; return [...await logs(address, from, mid), ...await logs(address, mid + 1n, to)] }
  }
  async function read(): Promise<Volume> {
    const head = await o.pub.getBlockNumber({ cacheTime: 0 })
    for (const [i, v] of o.vaults.entries()) {
      if (head < next[i]) continue; const ls = await logs(v.vault, next[i], head)
      for (let k = 0; k < ls.length; k += 20) await Promise.all(ls.slice(k, k + 20).map(async l => { const a = l.args, buy = a.tokenIn.toLowerCase() === ETH.toLowerCase(); seen.set(l.transactionHash + l.logIndex, { eth: Number(buy ? a.amountIn : a.amountOut) / 1e18, buy, coin: (buy ? a.tokenOut : a.tokenIn).toLowerCase(), t: await clock(l.blockNumber) }) }))
      next[i] = head > 60n + v.from ? head - 60n : v.from // the newest blocks are read twice, in case a node was behind
    }
    const all = [...seen.values()], t = now(), sum = (f: (x: (typeof all)[number]) => boolean) => { const p = all.filter(f); return { eth: p.reduce((s, x) => s + x.eth, 0), trades: p.length } }, w = o.window
    const days = new Map<number, number>(); for (const x of all) { const d = Math.floor(x.t / DAY) * DAY; days.set(d, (days.get(d) ?? 0) + x.eth) }
    const today = Math.floor(t / DAY) * DAY, coins = new Map<string, number>(); for (const x of all) coins.set(x.coin, (coins.get(x.coin) ?? 0) + x.eth)
    return { total: sum(() => true), day: sum(x => x.t > t - DAY), week: sum(x => x.t > t - 7 * DAY), contest: w?.start && w.end && t >= w.start ? sum(x => x.t >= w.start! && x.t < w.end!) : null, days: Array.from({ length: 14 }, (_, i) => today - (13 - i) * DAY).map(d => ({ d, eth: days.get(d) ?? 0 })), coins: [...coins].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([address, eth]) => ({ address, eth })), updated: t }
  }
  return async () => { if (last && now() - last.at < 30_000) return last.v; const v = await (busy ??= read().finally(() => { busy = null })); last = { at: now(), v }; return v }
}
