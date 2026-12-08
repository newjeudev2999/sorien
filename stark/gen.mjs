// Writes the Poseidon constants (circomlib, t=3) for the prover and the verifier.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const rq = createRequire(new URL('../app/package.json', import.meta.url))
const P = 21888242871839275222246405745257275088548364400416034343698204186575808495617n
const base = rq.resolve('poseidon-lite').replace(/index\.js$/, '')
let raw = rq(base + 'constants/2.js'); raw = raw.default ?? raw
const un = rq(base + 'poseidon/unstringify.js'); const f = un.default ?? un
const { C, M } = (f.unstringifyBigInts ?? f)(raw)
if (C.length !== 195 || M.length !== 3) throw new Error('unexpected constants')
const pow = (b, e) => { let r = 1n; b %= P; while (e) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n } return r }
const g = pow(5n, (P - 1n) >> 12n), w64 = pow(g, 64n)
// round-constant columns as polynomials over the 64th roots of unity: value at w64^r is C[r+1]
const inv = x => pow(x, P - 2n)
const per = [0, 1, 2].map(j => { const v = Array.from({ length: 64 }, (_, r) => C[3 * (r + 1) + j]); return Array.from({ length: 64 }, (_, i) => { let s = 0n; for (let r = 0; r < 64; r++) s = (s + v[r] * pow(inv(w64), BigInt(i * r))) % P; return (s * inv(64n)) % P }) })
const limbs = x => '{{' + Array.from({ length: 8 }, (_, i) => '0x' + ((x >> BigInt(32 * i)) & 0xffffffffn).toString(16) + 'u').join(',') + '}}'
writeFileSync(new URL('consts.h', import.meta.url), `static const F C_RAW[195]={${C.map(limbs).join(',')}};\nstatic const F M_RAW[9]={${M.flat().map(limbs).join(',')}};\n`)
const h = x => x.toString(16).padStart(64, '0')
writeFileSync(new URL('consts.json', import.meta.url), JSON.stringify({ g: '0x' + h(g), w18: '0x' + h(pow(5n, (P - 1n) >> 18n)), C0: C.slice(0, 3).map(x => '0x' + h(x)), M: M.map(r => r.map(x => '0x' + h(x))), per: per.map(p => p.map(h).join('')) }))
