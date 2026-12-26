// The relayer as a Vercel Function. scripts/vercel.mjs bundles this file with the contract addresses in app/public/config.json.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import cfg from '../app/public/config.json'
import { createMarket, poolIdOf } from '../app/src/market'
import { createChainFeed } from './chainfeed'
import { createRelayer, json } from './relayer'
import { redisState } from './state'

const env = (...names: string[]) => names.map(n => process.env[n]?.trim()).find(Boolean)
// Vercel puts a prefix of your choice in front of storage settings.
const ending = (...ends: string[]) => Object.keys(process.env).filter(k => ends.some(e => k.endsWith(e))).map(k => process.env[k]?.trim()).find(Boolean)
const kvUrl = ending('KV_REST_API_URL', 'REDIS_REST_URL'), kvToken = ending('KV_REST_API_TOKEN', 'REDIS_REST_TOKEN')
const feed = createChainFeed({ rpc: cfg.rpc, manager: cfg.manager, poolId: t => poolIdOf(t, cfg.launchHook), kv: kvUrl && kvToken ? { url: kvUrl, token: kvToken } : undefined })
const market = createMarket({ manager: cfg.manager, launchHook: cfg.launchHook, rpc: cfg.rpc, vault: cfg.contracts?.vault, geckoKey: env('COINGECKO_DEMO_KEY', 'COINGECKO_API_KEY') }, fetch, feed)
let missing: string[] = []
let relayer: ReturnType<typeof createRelayer> | null = null
function start() {
  const contracts = cfg.contracts as any, url = ending('KV_REST_API_URL', 'REDIS_REST_URL'), token = ending('KV_REST_API_TOKEN', 'REDIS_REST_TOKEN')
  let key = env('RELAYER_PRIVATE_KEY'); if (key && !key.startsWith('0x')) key = '0x' + key
  missing = [!contracts && 'contracts', !(url && token) && 'Redis storage', !key && 'RELAYER_PRIVATE_KEY'].filter(Boolean) as string[]
  if (!contracts || !url || !token || !key) return null
  if (!/^0x[0-9a-f]{64}$/i.test(key)) { missing = ['a valid RELAYER_PRIVATE_KEY']; return null }
  const chain = defineChain({ id: cfg.chainId, name: 'Robinhood Chain', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [cfg.rpc] } } })
  return createRelayer({
    pub: createPublicClient({ chain, transport: http(cfg.rpc) }) as never, wallet: createWalletClient({ chain, account: privateKeyToAccount(key as Hex), transport: http(cfg.rpc) }),
    c: contracts, origin: 'null', state: redisState(url, token, `sorien:${contracts.vault}`), // same site only, so no other origin is allowed
    blocked: new Set((env('BLOCKED_WALLETS') ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean)), ferryEveryMs: Number(env('FERRY_MINUTES') ?? 60) * 60_000,
  })
}
export default async (req: IncomingMessage, res: ServerResponse) => {
  // Prices and charts are public and the same for everyone, so they are answered first and kept briefly at the edge.
  const u = new URL(req.url ?? '/', 'http://localhost'), hit = req.method === 'GET' ? await market(u.pathname.replace(/^\/api(?=\/)/, ''), u.searchParams) : null
  if (hit?.to) return void res.writeHead(302, { location: hit.to, 'cache-control': `public, s-maxage=${hit.ttl}, max-age=86400` }).end()
  if (hit) return void res.writeHead(hit.status, { 'content-type': 'application/json', 'cache-control': hit.ttl ? `public, s-maxage=${hit.ttl}, stale-while-revalidate=${hit.stale ?? 900}` : 'no-store' }).end(JSON.stringify(hit.body))
  relayer ??= start()
  if (!relayer) return void res.writeHead(503, { 'content-type': 'application/json' }).end(json({ error: 'Private trading is not open yet', missing, found: Object.keys(process.env).filter(k => /REDIS|KV_|UPSTASH|STORAGE/.test(k)) }))
  await relayer.handle(req, res)
}
