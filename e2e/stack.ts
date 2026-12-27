// A complete local Sorien: chain, stand-in pools, contracts and relayer.
import { execSync, spawn } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { createPublicClient, createWalletClient, getAddress, http, parseEther, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'
import { ZERO } from '../app/src/zk/core'
import { createRelayer } from '../relayer/relayer'
import { fileState, redisState } from '../relayer/state'
import { createServer } from 'node:http'
const ROOT = new URL('..', import.meta.url).pathname
export const K = ['0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a'] as Hex[]
export async function stack(port = 8599, relayPort = 8787, extra: object = {}) {
  const rpc = `http://127.0.0.1:${port}`
  const anvil = spawn('anvil', ['--port', String(port), '--silent', '--gas-price', '20000000', '--block-base-fee-per-gas', '0'], { stdio: 'ignore' })
  process.on('exit', () => anvil.kill())
  const transport = http(rpc)
  const pub = createPublicClient({ chain: foundry, transport, pollingInterval: 50 })
  for (let i = 0; i < 50; i++) { try { await pub.getChainId(); break } catch { await new Promise(r => setTimeout(r, 100)) } }
  const w = K.map(k => createWalletClient({ chain: foundry, transport, account: privateKeyToAccount(k) }))
  const art = (n: string, f = n) => JSON.parse(readFileSync(`${ROOT}contracts/out/${f}.sol/${n}.json`, 'utf8'))
  const M = art('MockPools')
  const h = await w[0].deployContract({ abi: M.abi, bytecode: M.bytecode.object })
  const pools = (await pub.waitForTransactionReceipt({ hash: h })).contractAddress!
  const coins: Hex[] = []
  for (const s of ['LONGCAT', 'UNSEEN', 'BLOB']) {
    const sim = await pub.simulateContract({ account: w[0].account, address: pools, abi: M.abi, functionName: 'launch', args: [s], value: parseEther('200') })
    await pub.waitForTransactionReceipt({ hash: await w[0].writeContract(sim.request as never) }); coins.push(sim.result as Hex)
  }
  // The other places Pons coins trade: a v3 pool, a launch curve, and a coin paired with something that isn't ETH.
  const put = async (n: string, f = n, args: unknown[] = []) => { const a = art(n, f); return { abi: a.abi, address: (await pub.waitForTransactionReceipt({ hash: await w[0].deployContract({ abi: a.abi, bytecode: a.bytecode.object, args }) })).contractAddress! } }
  const act = async (c: { abi: any; address: Hex }, fn: string, args: unknown[], value = 0n) => { const sim = await pub.simulateContract({ account: w[0].account, address: c.address, abi: c.abi, functionName: fn, args, value }); await pub.waitForTransactionReceipt({ hash: await w[0].writeContract(sim.request as never) }); return sim.result as any }
  const weth = await put('MockWETH', 'MockVenues'), v3 = await put('MockV3Factory', 'MockVenues'), curves = await put('MockCurves', 'MockVenues'), usd = await put('MockCoin', 'MockPools', ['USD']), big = parseEther('1000')
  const pool = await act(v3, 'open', [usd.address, weth.address, 500]) as Hex; await act(weth, 'deposit', [], big); await act(weth, 'transfer', [pool, big]); await act(usd, 'transfer', [pool, big * 3000n])
  const [egg] = await act(curves, 'launch', ['EGG', ZERO], parseEther('50')) as Hex[], [pair, pairCurve] = await act(curves, 'launch', ['PAIR', usd.address]) as Hex[]; await act(usd, 'transfer', [pairCurve, big])
  const venues = { manager: pools, v3: v3.address, weth: weth.address, curves: curves.address, hooks: [pools, ZERO] as Hex[], pairs: [usd.address], v3Fees: [500, 3000] }
  const out = execSync(`forge script script/Deploy.s.sol --rpc-url ${rpc} --broadcast --slow --offline --use ${process.env.SOLC ?? '0.8.28'}`, { cwd: ROOT + 'contracts', encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DEPLOYER_PRIVATE_KEY: K[0], RELAYER: w[2].account.address, MANAGER: pools, V3_FACTORY: v3.address, WETH: weth.address, CURVE_FACTORY: curves.address, CHUNKS: [parseEther('0.1'), parseEther('0.5'), parseEther('1')].join(','), FLOW_FLOOR: String(parseEther('5')), MIN_RIDERS: '3', FEE_BPS: '50', CAP: String(parseEther('12')) } })
  const d = Object.fromEntries([...out.matchAll(/DEPLOYED (\w+) (0x\w{40})/g)].map(m => [m[1], m[2]])) as Record<string, Hex>
  const c = { vault: d.vault, gate: d.gate, adapter: d.adapter, deployBlock: 0, version: 2 }
  const file = `/tmp/sorien-tickets-${port}.json`; rmSync(file, { force: true })
  const relayer = createRelayer({ pub: pub as never, wallet: w[2], c, state: process.env.STATE === 'file' ? fileState(file) : redisState(await fakeRedis(relayPort + 100), 'x'), ferryEveryMs: 3_600_000, ...extra })
  await new Promise<void>(r => relayer.server.listen(relayPort, r))
  return { pub, w, c, coins, others: { usd: getAddress(usd.address), egg: getAddress(egg), pair: getAddress(pair) }, venues, pools, relayer, rpc, url: `http://127.0.0.1:${relayPort}`, poolsAbi: M.abi, anvil }
}

/** The few Upstash commands the relayer uses, kept in memory. */
function fakeRedis(port: number): Promise<string> {
  const m = new Map<string, { v: string; until: number }>(), get = (k: string) => { const x = m.get(k); return x && x.until > Date.now() ? x.v : null }
  const run = ([c, k, v, ...o]: any[]) => {
    if (c === 'GET') return get(k)
    if (c === 'DEL') return m.delete(k) ? 1 : 0
    if (c === 'SET') { if (o[0] === 'NX' && get(k) !== null) return null; m.set(k, { v, until: o[1] === 'PX' ? Date.now() + o[2] : Infinity }); return 'OK' }
    if (c === 'EVAL') { const [key, mine] = o; return get(key) === mine && m.delete(key) ? 1 : 0 }
    throw new Error('unknown command ' + c)
  }
  const s = createServer((q, r) => { let b = ''; q.on('data', d => { b += d }); q.on('end', () => { if (q.headers.authorization !== 'Bearer x') return r.writeHead(401).end('{"error":"auth"}'); r.end(JSON.stringify({ result: run(JSON.parse(b)) })) }) })
  s.keepAliveTimeout = 65_000; return new Promise(ok => s.listen(port, () => ok(`http://127.0.0.1:${port}`)))
}
