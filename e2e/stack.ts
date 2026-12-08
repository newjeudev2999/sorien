// A complete local Sorien: chain, fake Montra, contracts and relayer.
import { execSync, spawn } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { createPublicClient, createWalletClient, http, parseEther, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'
import { createRelayer } from '../relayer/relayer'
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
  const M = art('MockMontra')
  const h = await w[0].deployContract({ abi: M.abi, bytecode: M.bytecode.object })
  const montra = (await pub.waitForTransactionReceipt({ hash: h })).contractAddress!
  const coins: Hex[] = []
  for (const s of ['LONGCAT', 'UNSEEN', 'BLOB']) {
    const sim = await pub.simulateContract({ account: w[0].account, address: montra, abi: M.abi, functionName: 'launch', args: [s], value: parseEther('200') })
    await pub.waitForTransactionReceipt({ hash: await w[0].writeContract(sim.request as never) }); coins.push(sim.result as Hex)
  }
  const out = execSync(`forge script script/Deploy.s.sol --rpc-url ${rpc} --broadcast --slow --offline --use ${process.env.SOLC ?? '0.8.28'}`, { cwd: ROOT + 'contracts', encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DEPLOYER_PRIVATE_KEY: K[0], RELAYER: w[2].account.address, REGISTRY: montra, MIN_RIDERS: '3', CAP: String(parseEther('12')) } })
  const d = Object.fromEntries([...out.matchAll(/DEPLOYED (\w+) (0x\w{40})/g)].map(m => [m[1], m[2]])) as Record<string, Hex>
  const c = { vault: d.vault, gate: d.gate, adapter: d.adapter, deployBlock: 0 }
  const file = `/tmp/sorien-tickets-${port}.json`; rmSync(file, { force: true })
  const relayer = createRelayer({ pub: pub as never, wallet: w[2], c, file, ferryEveryMs: 3_600_000, ...extra })
  await new Promise<void>(r => relayer.server.listen(relayPort, r))
  return { pub, w, c, coins, montra, relayer, rpc, url: `http://127.0.0.1:${relayPort}`, montraAbi: M.abi, anvil }
}
