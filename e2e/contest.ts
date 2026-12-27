// The contest scorer with real proofs: honest volume, the six hour hold, and people trying to cheat.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseEther as pe, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { Chain, gateAbi } from '../app/src/zk/chain'
import { ETH, deriveAccount, depositBlinding, depositPartial, encryptNote, toAddress, type Note } from '../app/src/zk/core'
import { pickNotes, prove, type Action } from '../app/src/zk/prove'
import { loadProver } from '../app/src/zk/wasm'
import type { ContestCfg } from '../app/src/contest'
import { json, unjson } from '../relayer/relayer'
import { stack } from './stack'
const ok = (s: string) => console.log('  ok  ' + s), near = (a: number, b: number, m: string) => { assert(Math.abs(a - b) < 1e-9, `${m}: ${a} is not ${b}`); ok(m) }
async function main() {
  const run = await loadProver(readFileSync(new URL('../app/public/zk/', import.meta.url).pathname + 'sorien.wasm'))
  let skew = 0; const now = () => Date.now() + skew, cfg: ContestCfg = { start: null, end: null, token: '0x' as Hex, tradeBoost: 1.5, heldBoost: 1.7, holdHours: 6, holdMin: '1000', everyMs: 0, prizes: [{ from: 1, to: 1, usd: 500 }, { from: 2, to: 2, usd: 300 }] }
  const s = await stack(8599, 8787, { contest: cfg, now, prizeKey: 'a-long-enough-test-key' }), [CAT, , BLOB] = s.coins; cfg.token = CAT
  // The scorer read its rules when it started, so the coin is set on the same object and picked up below.
  const chain = new Chain(s.pub as never, s.c, 31337); chain.venues = s.venues
  const call = async (p: string, b?: unknown) => { const r = await fetch(s.url + p, b ? { method: 'POST', body: json(b) } : undefined), j = unjson(await r.text()); if (!r.ok) throw new Error(j.error); return j }
  const refuse = async (p: () => Promise<unknown>, re: RegExp, m: string) => { await assert.rejects(p, (e: Error) => { assert.match(e.message, re); return true }); ok(m) }
  const pass = async (h: number) => { skew += h * 3_600_000; await s.pub.request({ method: 'evm_increaseTime', params: [h * 3600] } as never); await s.pub.request({ method: 'evm_mine', params: [] } as never) }
  const refund = privateKeyToAccount(generatePrivateKey()).address
  const user = async (eth: string[]) => {
    const u = deriveAccount(generatePrivateKey()), card = { address: toAddress(u.view), key: generatePrivateKey() }
    for (const [i, z] of eth.entries()) { const box = await s.pub.readContract({ address: s.c.gate, abi: gateAbi, functionName: 'boxAddress', args: [depositPartial(u.view, i, s.c.vault), refund] }), tx = await s.w[1].sendTransaction({ to: box, value: pe(z) + pe('0.02') }); await s.pub.waitForTransactionReceipt({ hash: tx }); await call('/enter', { partial: depositPartial(u.view, i, s.c.vault), refundTo: refund, size: pe(z), note: encryptNote({ amount: pe(z), token: ETH, blinding: depositBlinding(u.view, i, s.c.vault) }, u.view), tx }) }
    const notes = async (t: Hex) => { await chain.sync(); return chain.notes(u.view).filter(n => n.token.toLowerCase() === t.toLowerCase()) }
    const trade = async (coin: Hex, buy: boolean, amount: bigint) => { await chain.sync(); const i = await call('/info'), token = buy ? ETH : coin, action: Action = { kind: 'swap', amount, tokenOut: buy ? coin : ETH, minOut: 1n, deadline: BigInt(Math.floor(now() / 1000) + 600), maxFeeBps: 50n, route: await chain.route(coin, buy) }, inputs = pickNotes(chain.notes(u.view), token, amount + (buy ? i.fees.trade : 0n))!
      const t = await prove({ chainId: 31337, vault: s.c.vault, signer: u.owner, tree: chain.tree, token, inputs, action, relayer: i.relayer, relayFee: i.fees.trade }, run), before = chain.leaves.length; await call('/relay', { proof: t.proof, ext: t.ext }); await chain.sync(); return chain.leaves.slice(before).find(l => l.amount > 0n)!.amount }
    const claims = async (from = 0) => { await chain.sync(); chain.notes(u.view); return chain.legs(u.view, from) }
    const claim = async (extra = {}) => { await new Promise(r => setTimeout(r, 0)); skew += 6000; return call('/contest/claim', { ...card, claims: await claims(), ...extra }) }
    const holdBody = async (n: Note, amount = 1000n * 10n ** 18n, inputs = [n]) => { const r = await prove({ chainId: 31337, vault: s.c.vault, signer: u.owner, tree: chain.tree, token: CAT, inputs, routed: true, action: { kind: 'swap', amount, tokenOut: ETH, minOut: 1n << 200n, deadline: BigInt(Math.floor(now() / 1000) + 600), maxFeeBps: 50n, route: await chain.route(CAT, false) } }, run); return { ...card, i: n.index, blinding: n.blinding, amount: n.amount, inner: r.inner[0], blank: r.inner[1], proof: r.proof, ext: r.ext } }
    return { u, card, notes, trade, claims, claim, holdBody }
  }
  const eth = (x: bigint) => Number(x) / 1e18

  console.log('\nBefore it opens')
  const a = await user(['1', '1']), b = await user(['1'])
  await a.trade(BLOB, true, pe('0.1')); assert.equal((await call('/contest')).phase, 'soon'); await refuse(() => a.claim(), /not started/, 'nobody can enter before the start')
  await pass(1); cfg.start = now() - 1000; cfg.end = now() + 14 * 86_400_000; await pass(.01)

  console.log('\nHonest volume')
  await refuse(() => a.claim({ name: 'Early' }), /one trade first/, 'a trade from before the start does not count')
  await a.trade(BLOB, true, pe('0.2')); let m = await a.claim({ name: 'Ada' }); near(m.volume, .2, 'a normal trade counts once'); assert.equal(m.name, 'Ada')
  await a.trade(CAT, true, pe('0.2')); m = await a.claim(); near(m.volume, .2 + .3, 'a SORI trade counts 1.5 times'); near(m.plain, .4, 'the plain volume is kept apart')
  const got = await a.trade(BLOB, false, (await a.notes(BLOB))[0].amount); m = await a.claim(); near(m.volume, .5 + eth(got), 'a sell adds what it paid out'); m = await a.claim(); near(m.volume, .5 + eth(got), 'sending the same trades again adds nothing')
  const dep = chain.leaves.filter(l => l.amount > 0n && l.token.toLowerCase() === ETH.toLowerCase()).map(l => l.index), legs = (await a.claims()).map(l => l.i), sold = chain.leaves.find(l => l.amount === got)!.index
  assert(!legs.some(i => dep.includes(i) && i !== sold)); ok('deposits are never named')

  console.log('\nThe six hour hold')
  const held = (await a.notes(CAT))[0], body = await a.holdBody(held); await refuse(() => call('/relay', { proof: body.proof, ext: body.ext }), /./, 'the hold proof can never be sent as a trade')
  await refuse(() => call('/contest/hold', { ...body, inner: body.inner + 1n }), /does not match/, 'a made-up nullifier is refused')
  await refuse(() => call('/contest/hold', { ...body, blinding: body.blinding + 1n }), /could not be checked/, 'a balance that is not theirs is refused')
  await refuse(async () => call('/contest/hold', { ...body, proof: { ...body.proof, proof: body.proof.proof.slice(0, -4) + (body.proof.proof.endsWith('0000') ? '1111' : '0000') } }), /check out/, 'a broken proof is refused')
  await refuse(async () => call('/contest/hold', await a.holdBody(held, 999n * 10n ** 18n)), /at least/, 'a hold under the minimum is refused')
  m = await call('/contest/hold', body); assert(m.heldSince); ok('a real hold is accepted, and its start time comes from the chain')
  let was = m.volume; await a.trade(CAT, true, pe('0.1')); m = await a.claim(); near(m.volume - was, .15, 'still 1.5 times before six hours are up')
  await pass(6.1); was = m.volume; await a.trade(CAT, true, pe('0.1')); m = await a.claim(); near(m.volume - was, .17, '1.7 times after six hours')
  was = m.volume; await a.trade(BLOB, true, pe('0.1')); m = await a.claim(); near(m.volume - was, .1, 'other coins are still counted once')
  was = m.volume; const out = await a.trade(CAT, false, held.amount); m = await a.claim(); near(m.volume - was, 1.7 * eth(out), 'selling the held piece still gets 1.7 times'); assert.equal(m.heldSince, null); ok('and that ends the hold')
  was = m.volume; await a.trade(CAT, true, pe('0.05')); m = await a.claim(); near(m.volume - was, .075, 'back to 1.5 times after selling')

  console.log('\nGoing round in circles')
  cfg.flipMinutes = 10; m = await a.claim(); assert(m.volume <= was + .075 + 1e-9); was = m.volume; const plain0 = m.plain
  const c1 = await a.trade(BLOB, true, pe('0.1')); await a.trade(BLOB, false, c1); m = await a.claim(); near(m.volume, was, 'in and straight back out adds nothing')
  const c2 = await a.trade(BLOB, true, pe('0.1')); await a.trade(BLOB, false, c2 / 2n); m = await a.claim(); near(m.volume, was + .05, 'selling half back leaves the other half counted')
  await pass(.2); const o2 = await a.trade(BLOB, false, c2 / 4n); m = await a.claim(); near(m.volume, was + .05 + eth(o2), 'after ten minutes a sell counts again'); assert(m.plain > plain0)
  delete cfg.flipMinutes

  console.log('\nCheating')
  await refuse(async () => b.claim({ claims: await a.claims() }), /one trade first/, 'someone else’s trades cannot be claimed')
  await refuse(async () => call('/contest/claim', { ...a.card, key: b.card.key, claims: await a.claims() }), /already entered/, 'an entry cannot be taken over')
  await b.trade(CAT, true, pe('0.3')); await refuse(() => b.claim({ name: 'ada' }), /taken/, 'two people cannot share a name'); let mb = await b.claim()
  near(mb.volume, .45, 'a second person gets their own score'); assert.match(mb.name, /^Nobody \d{4}$/)
  // b sells the old piece, then tries to pass it off as still held by putting it in as the empty note beside a new one.
  const old = (await b.notes(CAT))[0]; await b.trade(CAT, false, old.amount); await b.trade(CAT, true, pe('0.1')); const now2 = (await b.notes(CAT))[0], f = await b.holdBody(now2)
  await refuse(() => call('/contest/hold', { ...f, i: old.index, blinding: old.blinding, amount: old.amount }), /does not match/, 'a piece already sold cannot be passed off as held')
  const again = await prove({ chainId: 31337, vault: s.c.vault, signer: b.u.owner, tree: chain.tree, token: CAT, inputs: [now2, { ...old, amount: 0n }], routed: true, action: { kind: 'swap', amount: 1000n * 10n ** 18n, tokenOut: ETH, minOut: 1n << 200n, deadline: BigInt(Math.floor(now() / 1000) + 600), maxFeeBps: 50n, route: await chain.route(CAT, false) } }, run)
  await refuse(() => call('/contest/hold', { ...f, i: old.index, blinding: old.blinding, amount: old.amount, inner: again.inner[1], blank: again.inner[0], proof: again.proof, ext: again.ext }), /does not match/, 'not even slipped in beside a real one')

  console.log('\nThe board')
  skew += 61_000; const v = await call('/contest'); assert.equal(v.phase, 'live'); assert.equal(v.rows[0].name, 'Ada'); assert.equal(v.rows[0].prize, 500); assert.equal(v.rows[1].prize, 300); ok('ranked, with prizes')
  assert(v.rows.every((r: any) => String(+r.volume.toPrecision(2)) === String(+r.volume.toPrecision(12)))); const raw = json(v); assert(!raw.includes(a.card.address.slice(0, 40)) && !raw.includes(String(a.u.view.account))); ok('volumes are rounded, and no account shows')
  cfg.end = now() - 1000; const was2 = (await a.claim()).volume; await pass(.1); await a.trade(BLOB, true, pe('0.1')); near((await a.claim()).volume, was2, 'trades after the end do not count')
  await refuse(() => call('/contest/winners', { key: 'nope' }), /not right/, 'nobody sees the winners without the key'); await refuse(() => call('/contest/winners', { key: 'a-long-enough-test-key' }), /a day/, 'and not before late trades are in')
  await pass(25); const w = await call('/contest/winners', { key: 'a-long-enough-test-key' }); assert.equal(w[0].name, 'Ada'); assert.equal(w[0].prize, 500); assert.equal(w[0].address, a.card.address); ok('then it says who to pay, and where')
  skew += 60_000; await refuse(() => call('/volume', { key: 'nope' }), /not right/, 'the volume page is closed without the key'); await refuse(() => call('/volume'), /Not found/, 'and cannot simply be read'); const vol = await call('/volume', { key: 'a-long-enough-test-key' }), vb = await s.pub.getContractEvents({ address: s.c.vault, abi: [{ type: 'event', name: 'Trade', inputs: [{ name: 'tokenIn', type: 'address', indexed: true }, { name: 'tokenOut', type: 'address', indexed: true }, { name: 'amountIn', type: 'uint256' }, { name: 'amountOut', type: 'uint256' }] }] as const, fromBlock: 0n }) as any[]
  assert.equal(vol.total.trades, vb.length); near(vol.total.eth, vb.reduce((t, l) => t + eth(l.args.tokenIn.toLowerCase() === ETH.toLowerCase() ? l.args.amountIn : l.args.amountOut), 0), 'total volume matches the chain'); near(vol.coins.reduce((t: number, c: any) => t + c.eth, 0), vol.total.eth, 'and so do the coins')
  console.log('\nAll good'); process.exit(0)
}
main().catch(e => { console.error(e); process.exit(1) })
