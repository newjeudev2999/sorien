// Is any cell of the proof table free that should not be?  node audit.mjs <audit.wasm>
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const rq = createRequire(new URL('../app/package.json', import.meta.url)); const { poseidon2: H } = rq('poseidon-lite')
const { instance: { exports: w } } = await WebAssembly.instantiate(readFileSync(process.argv[2]))
const P = 21888242871839275222246405745257275088548364400416034343698204186575808495617n
const R = () => BigInt('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(31))).toString('hex'))
const sk = R(), op = H([R(), 1n]), ap = H([sk, 1n]), nk = R(), acct = H([H([op, ap]), nk]), tok = 0xeeeen // an agent signs
const com = (a, b) => H([H([H([acct, b]), a]), tok]), nul = (c, i) => H([H([c, nk]), i])
// two real inputs in one tree: leaf 5 and leaf 4 (siblings)
const b = [R(), R()], am = [1000n, 500n], c = [com(am[0], b[0]), com(am[1], b[1])], up = Array.from({ length: 19 }, R)
let h = H([c[1], c[0]]); up.forEach((s, l) => { h = l % 2 ? H([s, h]) : H([h, s]) }); const hi = up.reduce((a, _, l) => a + (l % 2 ? 2n << BigInt(l) : 0n), 0n)
const idx = [hi + 1n, hi], sib = [[c[1], ...up], [c[0], ...up]], ob = [R(), R()], oa = [300n, 1100n], lb = R()
const pub = [h, P - 100n, tok, 12345n, nul(c[0], idx[0]), nul(c[1], idx[1]), com(oa[0], ob[0]), com(oa[1], ob[1]), 1n, H([acct, lb])]
const wit = [sk, 1n, op, ap, nk, tok, ...am, ...b, ...idx, ...sib.flat(), ...oa, acct, acct, ...ob, lb]
const m = new Uint8Array(w.memory.buffer);[...pub, ...wit, R()].forEach((x, i) => m.set(Buffer.from(x.toString(16).padStart(64, '0'), 'hex'), w.in_ptr() + 32 * i))
const e = w.honest(); if (e) { console.log('HONEST TABLE BREAKS A RULE at row', e - 1); process.exit(1) }
console.log('honest table breaks no rule')
const name = ['s0', 's1', 's2', 'a', 'b', 'index', 'bit', 'shared', 'range']; const I = i => 3 + 25 * i, O = j => 53 + 3 * j
// cells that are meant to be free
const usedSlots = new Set([0, 1, 2, 7, 8, 10, 11, 12, 13, 14, 63]); const inRange = r => [0, 1].some(j => r >= 64 * O(j) + 10 && r <= 64 * O(j) + 74)
let free = 0, wrong = 0
for (let c = 0; c < 9; c++) for (let r = 0; r < 4096; r++) {
  const hit = w.probe(c, r, 1, 1), pad = r >= 3840, ok = pad ? true : c === 8 ? hit === (inRange(r) ? 1 : 0) : hit === 1
  if (!hit) free++; if (!ok) { wrong++; if (wrong < 20) console.log('UNEXPECTED', name[c], 'block', r >> 6, 'row', r & 63, 'noticed:', hit) }
}
console.log(`single cells: ${36864 - free} changes caught, ${free} free (padding and unused range cells), ${wrong} unexpected`)
// whole-block changes, which the "stays the same" rules cannot see
const need = { 5: new Set(), 6: new Set([28, 53]) }; for (const i of [0, 1]) { need[5].add(I(i) + 4); for (let k = 5; k < 25; k++) { need[5].add(I(i) + k); need[6].add(I(i) + k) } }
let w2 = 0; for (const c of [3, 4, 5, 6]) for (let k = 0; k < 60; k++) { const hit = w.probe(c, 64 * k, 1, 64), want = c < 5 || need[c].has(k) ? 1 : 0; if (hit !== want) { w2++; console.log('UNEXPECTED block', name[c], k, 'noticed:', hit) } }
for (let s = 0; s < 64; s++) { const hit = w.probe(7, s, 64, 60), want = usedSlots.has(s) ? 1 : 0; if (hit !== want) { w2++; console.log('UNEXPECTED slot', s, 'noticed:', hit) } }
console.log(`whole blocks and shared values: ${w2} unexpected`); process.exit(wrong || w2 ? 1 : 0)
