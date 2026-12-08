// The relayer as a Vercel Function. scripts/vercel.mjs bundles this file with the contract addresses in app/public/config.json.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import cfg from '../app/public/config.json'
import { createRelayer, json } from './relayer'
import { redisState } from './state'

const env = (...names: string[]) => names.map(n => process.env[n]?.trim()).find(Boolean)
let relayer: ReturnType<typeof createRelayer> | null = null
function start() {
  const contracts = cfg.contracts as any, url = env('KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL'), token = env('KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN')
  let key = env('RELAYER_PRIVATE_KEY'); if (key && !key.startsWith('0x')) key = '0x' + key
  if (!contracts || !url || !token || !key) return null
  const chain = defineChain({ id: cfg.chainId, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [cfg.rpc] } } })
  return createRelayer({
    pub: createPublicClient({ chain, transport: http(cfg.rpc) }) as never, wallet: createWalletClient({ chain, account: privateKeyToAccount(key as Hex), transport: http(cfg.rpc) }),
    c: contracts, origin: 'null', state: redisState(url, token, `sorien:${contracts.vault}`), // same site only, so no other origin is allowed
    blocked: new Set((env('BLOCKED_WALLETS') ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean)), ferryEveryMs: Number(env('FERRY_MINUTES') ?? 60) * 60_000,
  })
}
export default async (req: IncomingMessage, res: ServerResponse) => {
  relayer ??= start()
  if (!relayer) return void res.writeHead(503, { 'content-type': 'application/json' }).end(json({ error: 'Private trading is not open yet' }))
  await relayer.handle(req, res)
}
