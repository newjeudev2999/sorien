// What the relayer must remember between requests: who is waiting for the ferry, and whose turn it is to send.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Hex } from 'viem'
import type { ExtData } from '../app/src/zk/core'
import type { ProofStruct } from '../app/src/zk/prove'

export type Ticket = { id: string; proof: ProofStruct; ext: ExtData; at: number; state: 'waiting' | 'left' | 'gone'; in?: boolean; tx?: Hex }
export type Data = { tickets: Ticket[]; nextFerry: number; cost: Partial<Record<'trade' | 'enter' | 'ride', bigint>> }
export interface State {
  read(): Promise<Data>
  /** Only call while holding the lock named 'data'. */
  write(d: Data): Promise<void>
  proof(id: string): Promise<Hex | null>
  keepProof(id: string, p: Hex | null): Promise<void>
  /** Anything else worth keeping, by name. */
  get(key: string): Promise<unknown>
  put(key: string, v: unknown): Promise<void>
  lock<T>(name: string, seconds: number, f: () => Promise<T>): Promise<T>
}
export class Busy extends Error {}
export const json = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))
export const unjson = (s: string) => JSON.parse(s, (_, v) => (typeof v === 'string' && /^\d{1,80}n$/.test(v) ? BigInt(v.slice(0, -1)) : v))
const empty = (): Data => ({ tickets: [], nextFerry: 0, cost: {} })

/** One process with a disk. */
export function fileState(file: string): State {
  let all: { data: Data; proofs: Record<string, Hex>; kv?: Record<string, unknown> } = existsSync(file) ? unjson(readFileSync(file, 'utf8')) : { data: empty(), proofs: {} }
  const save = () => { writeFileSync(file + '.tmp', json(all)); renameSync(file + '.tmp', file) }
  const lines = new Map<string, Promise<unknown>>()
  return {
    read: async () => unjson(json(all.data)), write: async d => { all.data = unjson(json(d)); save() },
    proof: async id => all.proofs[id] ?? null, keepProof: async (id, p) => { if (p) all.proofs[id] = p; else delete all.proofs[id]; save() },
    get: async key => unjson(json(all.kv?.[key] ?? null)), put: async (key, v) => { (all.kv ??= {})[key] = unjson(json(v)); save() },
    lock(name, _s, f) { const run = (lines.get(name) ?? Promise.resolve()).then(f); lines.set(name, run.catch(() => {})); return run },
  }
}

/** Many short-lived servers sharing one Redis, over Upstash's web API. */
export function redisState(url: string, token: string, prefix = 'sorien'): State {
  const run = async (...cmd: (string | number)[]) => {
    const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(cmd) })
    const j = await r.json() as { result?: any; error?: string }
    if (!r.ok || j.error) throw new Error('storage: ' + (j.error ?? r.status)); return j.result
  }
  const k = (x: string) => `${prefix}:${x}`
  return {
    read: async () => { const s = await run('GET', k('data')); return s ? unjson(s) : empty() }, write: async d => { await run('SET', k('data'), json(d)) },
    proof: id => run('GET', k('proof:' + id)), keepProof: async (id, p) => { await (p ? run('SET', k('proof:' + id), p) : run('DEL', k('proof:' + id))) },
    get: async key => { const s = await run('GET', k(key)); return s ? unjson(s) : null }, put: async (key, v) => { await run('SET', k(key), json(v)) },
    async lock(name, seconds, f) {
      const key = k('lock:' + name), me = crypto.randomUUID(), until = Date.now() + 50_000
      while (await run('SET', key, me, 'NX', 'PX', seconds * 1000) !== 'OK') { if (Date.now() > until) throw new Busy(); await new Promise(r => setTimeout(r, 250 + Math.random() * 250)) }
      // Only remove the lock if it is still ours.
      try { return await f() } finally { await run('EVAL', "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0", 1, key, me).catch(() => {}) }
    },
  }
}
