// The whole product with real proofs: deposit, trade, agent, ferry, and people trying to cheat.
import assert from 'node:assert/strict'
import { formatEther as fe, parseEther as pe, type Hex } from 'viem'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { Chain, balances, encodeRoute, gateAbi, vaultAbi } from '../app/src/zk/chain'
import { ETH, deriveAccount, depositBlinding, depositPartial, encryptNote, parseAddress, toAddress, type Signer } from '../app/src/zk/core'
import { readFileSync } from 'node:fs'
import { pickNotes, prove, type Action, type Prover } from '../app/src/zk/prove'
import { loadProver } from '../app/src/zk/wasm'
import { json, unjson } from '../relayer/relayer'
import { stack } from './stack'
const Z = new URL('../app/public/zk/', import.meta.url).pathname
let art: Prover
const ok = (s: string) => console.log('  ok  ' + s)
async function main() {
  art = await loadProver(readFileSync(Z + 'sorien.wasm'))
  const bad = privateKeyToAccount(generatePrivateKey())
  const s = await stack(8599, 8787, { blocked: new Set([bad.address.toLowerCase()]) })
  const chain = new Chain(s.pub as never, s.c, 31337); chain.venues = s.venues
  const call = async (path: string, b?: unknown) => { const r = await fetch(s.url + path, b ? { method: 'POST', body: json(b) } : undefined); const j = unjson(await r.text()); if (!r.ok) throw new Error(j.error); return j }
  const info = () => call('/info')
  const user = () => deriveAccount(generatePrivateKey())
  const refund = privateKeyToAccount(generatePrivateKey()).address
  const box = (u: ReturnType<typeof user>, i: number) => s.pub.readContract({ address: s.c.gate, abi: gateAbi, functionName: 'boxAddress', args: [depositPartial(u.view, i, s.c.vault), refund] })
  async function deposit(u: ReturnType<typeof user>, i: number, size: string) {
    const f = (await info()).fees.enter as bigint
    const hash = await s.w[1].sendTransaction({ to: await box(u, i), value: pe(size) + f * 2n }); await s.pub.waitForTransactionReceipt({ hash })
    return call('/enter', { partial: depositPartial(u.view, i, s.c.vault), refundTo: refund, size: pe(size), note: encryptNote({ amount: pe(size), token: ETH, blinding: depositBlinding(u.view, i, s.c.vault) }, u.view), tx: hash })
  }
  async function act(signer: Signer, token: Hex, action: Action, o: { fee?: bigint; tamper?: any; path?: string; force?: boolean } = {}) {
    await chain.sync()
    if (action.kind === 'swap' && !action.route) action = { ...action, route: await chain.route(token === ETH ? action.tokenOut : token, token === ETH) }
    const i = await info(), relayFee = o.fee ?? (o.path === '/board' ? i.fees.ride : i.fees.trade)
    const need = action.amount + (token === ETH ? relayFee : 0n)
    const inputs = pickNotes(chain.notes(signer.view), token, need); if (!inputs) throw new Error('Not enough balance')
    const t = await prove({ chainId: 31337, vault: s.c.vault, signer, tree: chain.tree, token, inputs, action, relayer: i.relayer, relayFee, tamper: o.tamper, force: o.force }, art)
    return { t, go: () => call(o.path ?? '/relay', { proof: t.proof, ext: t.ext }) }
  }
  const bal = async (u: { view: any }, t: Hex) => { await chain.sync(); return balances(chain.notes(u.view)).get(t) ?? 0n }
  const dl = () => BigInt(Math.floor(Date.now() / 1000) + 600)
  const buy = (tokenOut: Hex, amt: string): Action => ({ kind: 'swap', amount: pe(amt), tokenOut, minOut: 1n, deadline: dl(), maxFeeBps: 50n })
  const reverts = async (p: () => Promise<unknown>, re: RegExp, m: string) => { await assert.rejects(p, (e: Error) => { assert.match(String(e.message), re); return true }); ok(m) }
  const [CAT] = s.coins

  console.log('\nDeposits')
  const a = user()
  await deposit(a, 0, '1'); assert.equal(await bal(a, ETH), pe('1')); ok('1 ETH came in through a one-time address')
  const onHand = await s.pub.getTransaction({ hash: (await deposit(a, 1, '1')).tx }); assert.equal(onHand.from.toLowerCase(), s.relayer.me.toLowerCase()); ok('the vault transaction is sent by the relayer')
  await s.w[1].sendTransaction({ to: bad.address, value: pe('3') })
  const { createWalletClient, http } = await import('viem'); const { foundry } = await import('viem/chains')
  const bw = createWalletClient({ chain: foundry, transport: http(s.rpc), account: bad }); const b1 = user()
  const bh = await bw.sendTransaction({ to: await box(b1, 0), value: pe('1.1') }); await s.pub.waitForTransactionReceipt({ hash: bh })
  await reverts(() => call('/enter', { partial: depositPartial(b1.view, 0, s.c.vault), refundTo: refund, size: pe('1'), note: '0x', tx: bh }), /cannot accept/, 'a blocked wallet is refused')

  console.log('\nPrivate trading')
  let x = await act(a.owner, ETH, buy(CAT, '0.5')); const q = await chain.quote(CAT, true, (pe('0.5') * 9950n) / 10000n)
  const r1 = await x.go(); const cats = await bal(a, CAT); assert.equal(cats, q); ok(`bought ${Math.round(Number(fe(cats)))} LONGCAT for 0.5 ETH at the quoted price`)
  const rc = await s.pub.getTransactionReceipt({ hash: r1.tx }); console.log(`      gas used: ${rc.gasUsed}, transaction size: ${((await s.pub.getTransaction({ hash: r1.tx })).input.length - 2) / 2} bytes`); assert((await s.pub.getTransaction({ hash: r1.tx })).input.length / 2 < 94_000) // Arbitrum sequencers refuse transactions over 95,000 bytes
  const tx = await s.pub.getTransaction({ hash: r1.tx }); const hay = (tx.input + json(rc.logs)).toLowerCase()
  assert(!hay.includes(s.w[1].account.address.slice(2).toLowerCase())); ok("the funder's wallet appears nowhere in the trade")
  await reverts(() => x.go(), /Spent/, 'the same trade cannot be sent twice')
  x = await act(a.owner, CAT, { kind: 'swap', amount: cats / 2n, tokenOut: ETH, minOut: 1n, deadline: dl(), maxFeeBps: 50n }); await x.go(); assert.equal(await bal(a, CAT), cats - cats / 2n); ok('sold half, ETH came back to the private balance')
  x = await act(a.owner, ETH, buy(CAT, '0.1')); x.t.ext.minOut = 0n; await reverts(() => x.go(), /InvalidProof/, 'the relayer cannot change a trade')

  x = await act(a.owner, ETH, buy(CAT, '0.1')); x.t.ext.route = encodeRoute([{ venue: 1, to: CAT, fee: 500, tickSpacing: 0, hooks: ETH }]); await reverts(() => x.go(), /InvalidProof/, 'the relayer cannot change the route')

  console.log('\nEvery kind of pool')
  for (const [name, coin] of [['a dollar in a v3 pool', s.others.usd], ['a coin on its launch curve', s.others.egg], ['a coin paired with dollars', s.others.pair]] as const) {
    const said = await chain.quote(coin, true, (pe('0.1') * 9950n) / 10000n); x = await act(a.owner, ETH, buy(coin, '0.1')); await x.go(); const got = await bal(a, coin); assert.equal(got, said)
    const back = await chain.quote(coin, false, got), had = await bal(a, ETH), i = await info(); x = await act(a.owner, coin, { kind: 'swap', amount: got, tokenOut: ETH, minOut: 1n, deadline: dl(), maxFeeBps: 50n }); await x.go()
    assert.equal(await bal(a, coin), 0n); assert.equal(await bal(a, ETH) - had, back - (back * 50n) / 10000n - i.fees.trade); ok(`${name}: bought and sold at exactly the quoted price`)
  }

  console.log('\nAgent pocket')
  const seed = generatePrivateKey(), pocket = deriveAccount(seed, 1)
  x = await act(a.owner, ETH, { kind: 'send', amount: pe('0.6'), to: parseAddress(toAddress(pocket.view))! }); await x.go(); assert.equal(await bal(pocket, ETH), pe('0.6')); ok('moved 0.6 ETH into a pocket, privately')
  x = await act(pocket.agent, ETH, buy(CAT, '0.2')); await x.go(); assert(await bal(pocket, CAT) > 0n); ok('the agent bought with only its own key')
  const thief = s.w[1].account.address
  await reverts(() => act(pocket.agent, ETH, { kind: 'withdraw', amount: pe('0.1'), recipient: thief }), /cannot be proven/, 'the agent cannot withdraw')
  await reverts(() => act(pocket.agent, ETH, { kind: 'send', amount: pe('0.1'), to: parseAddress(toAddress(user().view))! }), /cannot be proven/, 'the agent cannot send to someone else')
  const mule = user()
  await reverts(() => act(pocket.agent, ETH, buy(CAT, '0.1'), { tamper: (w: any) => { w.outAccount[0] = mule.view.account } }), /cannot be proven/, 'the agent cannot route change to another account')
  await reverts(() => act(pocket.agent, ETH, buy(CAT, '0.1'), { tamper: (w: any) => { w.legPartial = 12345n } }), /cannot be proven/, 'the agent cannot route the coins it buys to another account')
  x = await act(pocket.owner, CAT, { kind: 'swap', amount: await bal(pocket, CAT), tokenOut: ETH, minOut: 1n, deadline: dl(), maxFeeBps: 50n }); await x.go(); ok('the owner can step in and sell')
  const all = chain.notes(pocket.view); await chain.sync()
  const f = (await info()).fees.trade as bigint; const ns = chain.notes(pocket.view).filter(n => n.token === ETH); const sum = ns.slice(0, 2).reduce((t, n) => t + n.amount, 0n)
  x = await act(pocket.owner, ETH, { kind: 'send', amount: sum - f, to: parseAddress(toAddress(a.view))! }, { fee: f }); await x.go(); ok('the owner emptied the pocket back to the main balance'); void all

  console.log('\nForgery')
  await reverts(() => act(a.owner, ETH, { kind: 'withdraw', amount: pe('0.1'), recipient: thief }, { tamper: (w: any) => { w.inAmount[0] += pe('5'); w.outAmount[0] += pe('5') } }), /cannot be proven/, 'a balance cannot be made up')
  await reverts(() => act({ ...a.owner, key: 5n }, ETH, { kind: 'withdraw', amount: pe('0.1'), recipient: thief }), /cannot be proven/, 'the wrong key cannot spend')

  console.log('\nForged proofs, with the prover told to ignore its own checks')
  const forged = async (signer: Signer, action: Action, m: string, tamper?: any) => { const t = await act(signer, ETH, action, { tamper, force: true }); await reverts(() => t.go(), /InvalidProof/, m) }
  await forged({ ...a.owner, key: 5n }, { kind: 'withdraw', amount: pe('0.1'), recipient: thief }, 'the vault refuses a wrong key')
  await forged({ ...a.agent }, { kind: 'withdraw', amount: pe('0.1'), recipient: thief }, 'the vault refuses an agent withdrawal')
  await forged(a.owner, { kind: 'withdraw', amount: pe('0.1'), recipient: thief }, 'the vault refuses a made-up balance', (w: any) => { w.inAmount[0] += pe('5'); w.outAmount[0] += pe('5') })
  const good = await act(a.owner, ETH, { kind: 'withdraw', amount: pe('0.1'), recipient: thief }); const raw = good.t.proof.proof
  for (const at of [40, 2100, 4200, 5000, 6300, 70000, 120000, 162700]) { good.t.proof.proof = (raw.slice(0, at) + (raw[at] === '0' ? '1' : '0') + raw.slice(at + 1)) as Hex; await assert.rejects(() => good.go(), /InvalidProof/) } ok('changing any part of a good proof breaks it')

  console.log('\nFerry')
  const crew = [a, user(), user(), user()]; const to = crew.map(() => privateKeyToAccount(generatePrivateKey()).address)
  for (const u of crew.slice(1)) await deposit(u, 0, '1')
  for (const i of [0, 1]) { const t = await act(crew[i].owner, ETH, { kind: 'withdraw', amount: pe('0.5'), recipient: to[i] }, { path: '/board' }); await t.go() }
  assert.equal((await s.relayer.sail()).length, 0); ok('two riders wait, the ferry needs three')
  const again = await act(crew[1].owner, ETH, { kind: 'withdraw', amount: pe('0.5'), recipient: to[1] }, { path: '/board' }); await reverts(() => again.go(), /already on board/, 'the same balance cannot board twice')
  let ticket = ''
  for (const i of [2, 3]) { const t = await act(crew[i].owner, ETH, { kind: 'withdraw', amount: pe('0.5'), recipient: to[i] }, { path: '/board' }); ticket = (await t.go()).ticket }
  const [boat] = await s.relayer.sail()
  for (const t of to) assert.equal(await s.pub.getBalance({ address: t }), pe('0.5')); ok('four equal withdrawals left in one transaction')
  console.log(`      gas used: ${(await s.pub.getTransactionReceipt({ hash: boat })).gasUsed}`)
  assert.equal((await call('/ticket', { ticket })).state, 'left'); ok('the ticket says it left')

  console.log('\nRecovery')
  const fresh = new Chain(s.pub as never, s.c, 31337); await fresh.sync()
  assert.equal(balances(fresh.notes(a.view)).get(ETH), await bal(a, ETH)); assert.equal(fresh.tree.root, await s.pub.readContract({ address: s.c.vault, abi: vaultAbi, functionName: 'root' })); ok('a new device finds the same balance from the recovery key')
  const relayBal = await s.pub.getBalance({ address: s.relayer.me }); console.log(`      relayer balance: ${fe(relayBal)} ETH (started with 10000)`); assert(relayBal >= pe('10000')); ok('the relayer earned back its gas')
  console.log('\nAll good\n'); process.exit(0)
}
main().catch(e => { console.error('\nFAILED', e); process.exit(1) })
