// Serves the built site against a local chain, with a stand-in for Montra's price API.
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { formatEther, parseAbi, parseEther, type Hex } from 'viem'
import { stack } from './stack'
const DIST = new URL('../app/dist', import.meta.url).pathname
const csp = JSON.parse(readFileSync(new URL('../app/vercel.json', import.meta.url).pathname, 'utf8')).headers[0].headers[0].value.replace('connect-src', 'connect-src http://127.0.0.1:*')
const s = await stack(8600, 8788); const sym = ['LONGCAT', 'UNSEEN', 'BLOB'], name = ['Long cat', 'unseen', 'Blob'], HYPEUSD = 60
const q = async (a: Hex, buy: boolean, x: bigint) => (await s.pub.readContract({ address: s.montra, abi: s.montraAbi, functionName: 'quote', args: [a, buy, x] })) as bigint
const price = async (a: Hex) => 0.0099 / Number(formatEther(await q(a, true, parseEther('0.01'))))
const start = new Map<string, number>(); for (const c of s.coins) start.set(c.toLowerCase(), await price(c))
const tokens = () => Promise.all(s.coins.map(async (address, i) => { const p = await price(address); return { address: address.toLowerCase(), name: name[i], symbol: sym[i], imageUrl: null, price: String(p), priceUsd: p * HYPEUSD, marketCapUsd: p * HYPEUSD * 1e9, volume24hUsd: [209800, 250400, 93800][i], change24hPct: [(p / start.get(address.toLowerCase())! - 1) * 100 + 12.4, -25.3, -0.6][i], holders: [3376, 3980, 4203][i], quote: { native: true, usd: HYPEUSD } } }))
const type: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.json': 'application/json' }
createServer(async (req, res) => {
  const u = new URL(req.url!, 'http://x'); const J = (x: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(x))
  if (u.pathname === '/config.json') return J({ chainId: 31337, rpc: s.rpc, api: 'http://127.0.0.1:4173', relayer: s.url, contracts: s.c })
  if (u.pathname === '/api/tokens') { const t = await tokens(), f = u.searchParams.get('search')?.toLowerCase(); return J({ total: 3, page: 1, pages: 1, tokens: f ? t.filter(x => (x.symbol + x.name + x.address).toLowerCase().includes(f)) : t }) }
  const m = /^\/api\/tokens\/(0x\w+)\/candles/.exec(u.pathname)
  if (m) { const now = await price(m[1] as Hex); let p = now, seed = 7 + parseInt(m[1].slice(2, 6), 16); const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); const t0 = Math.floor(Date.now() / 900000) * 900000; const c = Array.from({ length: 120 }, (_, i) => { const close = p, open = p * (1 + (r() - 0.47) * 0.06), high = Math.max(open, close) * (1 + r() * 0.02), low = Math.min(open, close) * (1 - r() * 0.02); p = open; return { t: t0 - i * 900000, open: String(open), high: String(high), low: String(low), close: String(close) } }).reverse(); return J({ interval: '15m', candles: c }) }
  if (u.pathname === '/dev/send') { const h = await s.w[1].sendTransaction({ to: u.searchParams.get('to') as Hex, value: BigInt(u.searchParams.get('v')!) }); await s.pub.waitForTransactionReceipt({ hash: h }); return J({ h }) }
  if (u.pathname === '/dev/whale') {
    // A whale buys 60 HYPE of the first coin, or sells everything it holds.
    const coin = s.coins[0], me = s.w[0].account.address, sell = u.searchParams.get('sell') === '1'
    const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)'])
    const key = { currency0: '0x0000000000000000000000000000000000000000', currency1: coin, fee: 0x800000, tickSpacing: 200, hooks: s.montra }
    const amountIn = sell ? await s.pub.readContract({ address: coin, abi: erc, functionName: 'balanceOf', args: [me] }) : parseEther('60')
    if (sell) await s.pub.waitForTransactionReceipt({ hash: await s.w[0].writeContract({ address: coin, abi: erc, functionName: 'approve', args: [s.montra, amountIn] }) })
    await s.pub.waitForTransactionReceipt({ hash: await s.w[0].writeContract({ address: s.montra, abi: s.montraAbi, functionName: 'swapExactIn', args: [{ key, zeroForOne: !sell, amountIn, minAmountOut: 0n, recipient: me, deadline: 9999999999n }], value: sell ? 0n : amountIn } as never) })
    return J({})
  }
  if (u.pathname === '/dev/sail') return J({ n: (await s.relayer.sail()).length })
  const f = u.pathname === '/' || !existsSync(DIST + u.pathname) ? '/index.html' : u.pathname
  res.writeHead(200, { 'content-type': type[extname(f)] ?? 'application/octet-stream', 'content-security-policy': csp }).end(readFileSync(DIST + f))
}).listen(4173, () => console.log('READY http://127.0.0.1:4173'))
