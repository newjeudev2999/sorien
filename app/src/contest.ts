/** The contest's rules. They live in config.json, so the site and the scorer always agree. Without dates it is announced but not open. */
export type ContestCfg = {
  start: number | null; end: number | null
  /** Our coin, its boost, and the bigger one for people who have held it for a while. */
  token: `0x${string}`; tradeBoost: number; heldBoost: number; holdHours: number; /** Whole coins. */ holdMin: string
  /** Buying and selling the same coin back within this many minutes adds nothing. Leave it out to count everything. */ flipMinutes?: number
  prizes: { from: number; to: number; usd: number }[]
  /** How often the public board moves. */ everyMs: number
}
export type Board = { phase: 'soon' | 'live' | 'over'; start: number | null; end: number | null; prizes: ContestCfg['prizes']; pot: number; tradeBoost: number; heldBoost: number; holdHours: number; holdMin: string; flipMinutes?: number; people: number; since: number | null; updated: number; rows: { rank: number; name: string; id: string; volume: number; boost: number; prize: number }[] }
export type Me = { in: false } | { in: true; name: string; id: string; rank: number | null; prize: number; volume: number; plain: number; trades: number; claimed: number; heldSince: number | null }
type Sum = { eth: number; trades: number }
export type Volume = { total: Sum; day: Sum; week: Sum; contest: Sum | null; days: { d: number; eth: number }[]; coins: { address: string; eth: number }[]; updated: number }
export type Winner = { rank: number; name: string; volume: number; prize: number; address: string }
