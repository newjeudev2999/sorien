// Makes a real proof for the contract tests, and checks that a false statement is refused.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const rq = createRequire(new URL('../app/package.json', import.meta.url)); const { poseidon2: H } = rq('poseidon-lite')
const { instance: { exports: w } } = await WebAssembly.instantiate(readFileSync(new URL('sorien.wasm', import.meta.url)))
const P = 21888242871839275222246405745257275088548364400416034343698204186575808495617n
const R = () => BigInt('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(31))).toString('hex'))
const sk = R(), op = H([sk, 1n]), ap = H([R(), 1n]), nk = R(), acct = H([H([op, ap]), nk]), tok = 0xeeeen
const com = (a, b, t, ac = acct) => H([H([H([ac, b]), a]), t])
const b0 = R(), c0 = com(1000n, b0, tok), idx = 5n, sib = Array.from({ length: 20 }, R); let h = c0; sib.forEach((s, l) => { h = (idx >> BigInt(l)) & 1n ? H([s, h]) : H([h, s]) }); const root = h
const b1 = R(), c1 = com(0n, b1, tok), nul = (c, i) => H([H([c, nk]), i])
const oc = [R(), acct], ob = [R(), R()], oa = [300n, 600n], lb = 0n
const pub = [root, P - 100n, tok, 12345n, nul(c0, idx), nul(c1, 0n), com(oa[0], ob[0], tok, oc[0]), com(oa[1], ob[1], tok, oc[1]), 0n, 0n]
const wit = [sk, 0n, op, ap, nk, tok, 1000n, 0n, b0, b1, idx, 0n, ...sib, ...Array(20).fill(0n), ...oa, ...oc, ...ob, lb]
const run = (p, w_, force = 0) => { const m = new Uint8Array(w.memory.buffer), at = w.in_ptr(); [...p, ...w_, R()].forEach((x, i) => m.set(Buffer.from(x.toString(16).padStart(64, '0'), 'hex'), at + 32 * i)); const t = performance.now(); const n = w.prove(force); return { n, ms: performance.now() - t, out: Buffer.from(w.memory.buffer, w.out_ptr(), n) } }
let r = run(pub, wit); console.log('honest', r.n, Math.round(r.ms) + 'ms', 'mem', w.memory.buffer.byteLength >> 20, 'MB'); if (r.n) { writeFileSync(new URL('../contracts/test/proof.json', import.meta.url), JSON.stringify({ pub: pub.map(String), proof: '0x' + r.out.toString('hex') })) }
r = run(pub, wit); console.log('again', r.n, Math.round(r.ms) + 'ms')
const bad = [...wit]; bad[6] = 1001n; console.log('lie', run(pub, bad).n)
