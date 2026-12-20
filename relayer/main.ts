import { createPublicClient, createWalletClient, defineChain, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { createRelayer } from './relayer'
import { fileState } from './state'

const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`Set ${k}`); return v }
const rpc = need('RPC_URL')
const chain = defineChain({ id: Number(process.env.CHAIN_ID ?? 4663), name: 'Robinhood Chain', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } })
const account = privateKeyToAccount(need('RELAYER_PRIVATE_KEY') as Hex)
const { server, sail, me } = createRelayer({
  pub: createPublicClient({ chain, transport: http(rpc) }) as never,
  wallet: createWalletClient({ chain, account, transport: http(rpc) }),
  c: { vault: need('VAULT') as Hex, gate: need('GATE') as Hex, adapter: need('ADAPTER') as Hex, deployBlock: 0 },
  origin: need('APP_ORIGIN'),
  state: fileState(process.env.TICKETS_FILE ?? './tickets.json'),
  blocked: new Set((process.env.BLOCKED_WALLETS ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean)),
  ferryEveryMs: Number(process.env.FERRY_MINUTES ?? 60) * 60_000,
})
setInterval(() => { sail(true).catch(e => console.error('ferry did not leave:', e?.shortMessage ?? e?.name)) }, 60_000)
server.listen(Number(process.env.PORT ?? 8787), () => console.log('relayer up as', me))
