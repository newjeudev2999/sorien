// Sorien's prover. Hash-based: Keccak-256 and FRI over the scalar field of BN254 (the field only, no curve).
// Statement and layout are described in stark/README.md. The checker is contracts/src/StarkVerifier.sol.
typedef unsigned int u32; typedef unsigned long long u64; typedef unsigned char u8;
typedef struct { u32 v[8]; } F;
#include "consts.h"
void *memcpy(void *d, const void *s, __SIZE_TYPE__ n) { u8 *a = d; const u8 *b = s; while (n--) *a++ = *b++; return d; }
void *memset(void *d, int c, __SIZE_TYPE__ n) { u8 *a = d; while (n--) *a++ = (u8)c; return d; }
// ---------------- field ----------------
static const F MOD = {{0xf0000001u,0x43e1f593u,0x79b97091u,0x2833e848u,0x8181585du,0xb85045b6u,0xe131a029u,0x30644e72u}};
#define INV32 0xefffffffu
static F R1, R2, ZERO;
static inline int geq(const F *a) { for (int i = 7; i >= 0; i--) { if (a->v[i] != MOD.v[i]) return a->v[i] > MOD.v[i]; } return 1; }
static inline void red(F *a) { if (geq(a)) { u64 b = 0; for (int i = 0; i < 8; i++) { u64 t = (u64)a->v[i] - MOD.v[i] - b; a->v[i] = (u32)t; b = (t >> 32) & 1; } } }
static inline F add(F a, F b) { u64 c = 0; for (int i = 0; i < 8; i++) { c += (u64)a.v[i] + b.v[i]; a.v[i] = (u32)c; c >>= 32; } red(&a); return a; }
static inline F sub(F a, F b) { u64 c = 0; for (int i = 0; i < 8; i++) { u64 t = (u64)a.v[i] - b.v[i] - c; a.v[i] = (u32)t; c = (t >> 32) & 1; } if (c) { u64 k = 0; for (int i = 0; i < 8; i++) { k += (u64)a.v[i] + MOD.v[i]; a.v[i] = (u32)k; k >>= 32; } } return a; }
static inline F mul(F a, F b) {
  u32 t[9] = {0};
  for (int i = 0; i < 8; i++) {
    u64 ai = a.v[i], c = ai * b.v[0] + t[0]; u32 m = (u32)c * INV32; u64 d = (u64)m * MOD.v[0] + (u32)c; c >>= 32; d >>= 32;
#define S(j) c += ai * b.v[j] + t[j]; d += (u64)m * MOD.v[j] + (u32)c; t[j - 1] = (u32)d; c >>= 32; d >>= 32;
    S(1) S(2) S(3) S(4) S(5) S(6) S(7)
    c += t[8]; d += (u32)c; t[7] = (u32)d; t[8] = (u32)(c >> 32) + (u32)(d >> 32);
  }
  F r; for (int i = 0; i < 8; i++) r.v[i] = t[i]; red(&r); return r;
}
static F pw(F a, u64 e) { F r = R1; while (e) { if (e & 1) r = mul(r, a); a = mul(a, a); e >>= 1; } return r; }
static F inv(F a) { F r = R1; for (int i = 255; i >= 0; i--) { r = mul(r, r); u32 w = MOD.v[i / 32]; if (i / 32 == 0) w -= 2; if ((w >> (i % 32)) & 1) r = mul(r, a); } return r; }
static F toM(F a) { return mul(a, R2); }
static F ofM(F a) { F o = {{1}}; return mul(a, o); }
static F num(u32 x) { F a = {{x}}; return toM(a); }
static int isz(F a) { u32 o = 0; for (int i = 0; i < 8; i++) o |= a.v[i]; return !o; }
static F p5(F a) { F b = mul(a, a); return mul(mul(b, b), a); }
static void wr(u8 *o, F a) { a = ofM(a); for (int i = 0; i < 8; i++) { u32 x = a.v[7 - i]; o[4*i] = x >> 24; o[4*i+1] = x >> 16; o[4*i+2] = x >> 8; o[4*i+3] = x; } }
static F rdmod(const u8 *p) { F a; for (int i = 0; i < 8; i++) a.v[7 - i] = (u32)p[4*i] << 24 | (u32)p[4*i+1] << 16 | (u32)p[4*i+2] << 8 | p[4*i+3]; for (int i = 0; i < 6; i++) red(&a); return toM(a); }
// ---------------- keccak ----------------
static const u64 RC[24] = {1,0x8082ULL,0x800000000000808aULL,0x8000000080008000ULL,0x808bULL,0x80000001ULL,0x8000000080008081ULL,0x8000000000008009ULL,0x8aULL,0x88ULL,0x80008009ULL,0x8000000aULL,0x8000808bULL,0x800000000000008bULL,0x8000000000008089ULL,0x8000000000008003ULL,0x8000000000008002ULL,0x8000000000000080ULL,0x800aULL,0x800000008000000aULL,0x8000000080008081ULL,0x8000000000008080ULL,0x80000001ULL,0x8000000080008008ULL};
#define ROL(x, n) ((x) << (n) | (x) >> (64 - (n)))
static void kf(u64 *s) {
  static const int rc[24] = {1,3,6,10,15,21,28,36,45,55,2,14,27,41,56,8,25,43,62,18,39,61,20,44}, pl[24] = {10,7,11,17,18,3,5,16,8,21,24,4,15,23,19,13,12,2,20,14,22,9,6,1};
  for (int r = 0; r < 24; r++) {
    u64 b[5], t;
    for (int i = 0; i < 5; i++) b[i] = s[i] ^ s[i+5] ^ s[i+10] ^ s[i+15] ^ s[i+20];
    for (int i = 0; i < 5; i++) { t = b[(i+4)%5] ^ ROL(b[(i+1)%5], 1); s[i] ^= t; s[i+5] ^= t; s[i+10] ^= t; s[i+15] ^= t; s[i+20] ^= t; }
    t = s[1];
#pragma clang loop unroll(full)
    for (int i = 0; i < 24; i++) { u64 x = s[pl[i]]; s[pl[i]] = ROL(t, rc[i]); t = x; }
    for (int j = 0; j < 25; j += 5) { for (int i = 0; i < 5; i++) b[i] = s[j+i]; for (int i = 0; i < 5; i++) s[j+i] = b[i] ^ (~b[(i+1)%5] & b[(i+2)%5]); }
    s[0] ^= RC[r];
  }
}
static void keccak(u8 *out, const u8 *in, u32 len) {
  u64 s[25] = {0}, w;
  while (len >= 136) { for (int i = 0; i < 17; i++) { memcpy(&w, in + 8*i, 8); s[i] ^= w; } kf(s); in += 136; len -= 136; }
  u8 b[136] = {0}; memcpy(b, in, len); b[len] = 1; b[135] |= 0x80;
  for (int i = 0; i < 17; i++) { memcpy(&w, b + 8*i, 8); s[i] ^= w; } kf(s); memcpy(out, s, 32);
}
// ---------------- parameters ----------------
#define LN 12
#define NR 4096
#define LD 18
#define ND (1 << LD)
#define BLOW 64
#define COLS 9
#define TC 10
#define QC 6
#define QM 3500
#define Q 27
#define GRIND 20
#define CAP 32
static F CC[195], MM[9], g, w18, SH, tw[NR], itw[NR], tw15[1 << 15];
static F T[TC][NR], TV[TC][NR], H[QC][NR], Hc[1 << 15], f[3][NR], buf[TC][NR];
static u8 tt[2 * ND * 32], qt[2 * ND * 32], ft0[2 * 32768 * 32], ft1[2 * 4096 * 32], ft2[2 * 512 * 32];
static F lay0[ND], lay1[32768], lay2[4096];
u8 IN[32 * 80], OUT[32 * 3000];
u8 *in_ptr(void) { return IN; } u8 *out_ptr(void) { return OUT; }
static int ready;
static void init(void) {
  if (ready) return; ready = 1;
  F a = {{1}}; for (int i = 0; i < 256; i++) a = add(a, a); R1 = a; for (int i = 0; i < 256; i++) a = add(a, a); R2 = a;
  for (int i = 0; i < 195; i++) CC[i] = toM(C_RAW[i]); for (int i = 0; i < 9; i++) MM[i] = toM(M_RAW[i]);
  // 5 generates the multiplicative group; take (p-1)/2^28 and square down
  F e = MOD; e.v[0] -= 1; F r = R1, five = num(5);
  for (int i = 255; i >= 28; i--) { r = mul(r, r); if ((e.v[i / 32] >> (i % 32)) & 1) r = mul(r, five); }
  for (int i = 28; i > LD; i--) r = mul(r, r); w18 = r; for (int i = LD; i > LN; i--) r = mul(r, r); g = r; SH = five;
  F gi = inv(g); tw[0] = itw[0] = R1; for (int i = 1; i < NR; i++) { tw[i] = mul(tw[i-1], g); itw[i] = mul(itw[i-1], gi); }
  F w15 = pw(w18, 8); tw15[0] = R1; for (int i = 1; i < 32768; i++) tw15[i] = mul(tw15[i-1], w15);
}
static void fft(F *a, int lg, const F *t, int tl) { // t holds powers of a root of order 2^tl, natural order in and out
  int n = 1 << lg;
  for (int i = 1, j = 0; i < n; i++) { int b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { F x = a[i]; a[i] = a[j]; a[j] = x; } }
  for (int l = 1; l <= lg; l++) { int h = 1 << (l - 1), st = 1 << (tl - l); for (int i = 0; i < n; i += 2 * h) for (int k = 0; k < h; k++) { F u = a[i+k], v = k ? mul(a[i+k+h], t[k * st]) : a[i+k+h]; a[i+k] = add(u, v); a[i+k+h] = sub(u, v); } }
}
static void interp(F *a) { fft(a, LN, itw, LN); F k = inv(num(NR)); for (int i = 0; i < NR; i++) a[i] = mul(a[i], k); }
static void scaled(F *o, const F *c, F s, int n) { F k = R1; for (int i = 0; i < n; i++) { o[i] = mul(c[i], k); k = mul(k, s); } }
static F ev(const F *c, int n, F x) { F r = ZERO; for (int i = n - 1; i >= 0; i--) r = add(mul(r, x), c[i]); return r; }
static void tree(u8 *t, int leaves) { for (int i = leaves - 1; i >= CAP; i--) keccak(t + 32 * i, t + 64 * i, 64); } // t[leaves..2*leaves) are leaves
// transcript
static u8 st[32];
static void absorb(const u8 *d, u32 n) { static u8 b[32 + 4096]; memcpy(b, st, 32); memcpy(b + 32, d, n); keccak(st, b, 32 + n); }
static F chal(void) { u8 o[32]; keccak(o, st, 32); memcpy(st, o, 32); return rdmod(o); }
// secret randomness
static u8 seed[40]; static u32 ctr;
static F half(void) { u8 o[32]; ctr++; memcpy(seed + 32, &ctr, 4); keccak(o, seed, 40); return rdmod(o); }
static F rnd(void) { F a = half(); return add(mul(a, R2), half()); } // 512 bits reduced, so uniform
// ---------------- the statement ----------------
enum { S0, S1, S2, A, B, J, D, GL, RG };
#define I(i) (3 + 25 * (i))
#define O(j) (53 + 3 * (j))
#define LEG 59
#define ROW(k, r) (64 * (k) + (r))
static F block(int k, F a, F b) { // one Poseidon permutation, one round per row
  F s[3] = {CC[0], add(a, CC[1]), add(b, CC[2])}, u[3];
  for (int r = 0; r < 65; r++) {
    if (r) { for (int i = 0; i < 3; i++) { TV[i][ROW(k, r - 1)] = s[i]; s[i] = add(s[i], CC[3*r+i]); } TV[A][ROW(k, r-1)] = a; TV[B][ROW(k, r-1)] = b; }
    s[0] = p5(s[0]); if (r < 4 || r >= 61) { s[1] = p5(s[1]); s[2] = p5(s[2]); }
    for (int i = 0; i < 3; i++) u[i] = add(add(mul(MM[3*i], s[0]), mul(MM[3*i+1], s[1])), mul(MM[3*i+2], s[2]));
    s[0] = u[0]; s[1] = u[1]; s[2] = u[2];
  }
  return s[0];
}
static void fill(int c, int k, F x) { for (int r = 0; r < 64; r++) TV[c][ROW(k, r)] = x; }
static u64 low(F a) { a = ofM(a); return a.v[0] | (u64)a.v[1] << 32; }
// Sum over all rules of alpha^i * (rule) / (where it must hold). Returned as a fraction.
typedef struct { F n, d, al, a; } Acc;
#ifdef AUDIT
extern int HIT;
static void term(Acc *s, F n, F d) { (void)s; if (isz(d) && !isz(n)) HIT = 1; }
#else
static void term(Acc *s, F n, F d) { s->n = add(mul(s->n, d), mul(n, s->d)); s->d = mul(s->d, d); }
#endif
static F nx(Acc *s, F c) { F r = mul(s->a, c); s->a = mul(s->a, s->al); return r; }
static void rules(Acc *s, F x, const F *t, const F *n, F g64, const F *c, const F *pub, const F *mu, const F *den) {
  // t: this row, n: next row, g64: GL one block later, c: round constants, mu/den: each group's divisor is den/mu
  F z[3], q[3], k[3], u[3], acc, out, sw = pub[8], one = R1;
  for (int i = 0; i < 3; i++) { k[i] = add(t[i], c[i]); z[i] = p5(k[i]); }
  out = add(add(mul(MM[0], z[0]), mul(MM[1], z[1])), mul(MM[2], z[2]));
  acc = ZERO; for (int i = 0; i < 3; i++) acc = add(acc, nx(s, sub(n[i], add(add(mul(MM[3*i], z[0]), mul(MM[3*i+1], z[1])), mul(MM[3*i+2], z[2]))))); term(s, mul(acc, mu[0]), den[0]);
  acc = ZERO; for (int i = 0; i < 3; i++) acc = add(acc, nx(s, sub(n[i], add(add(mul(MM[3*i], z[0]), mul(MM[3*i+1], k[1])), mul(MM[3*i+2], k[2]))))); term(s, mul(acc, mu[1]), den[1]);
  u[0] = p5(CC[0]); u[1] = p5(add(t[A], CC[1])); u[2] = p5(add(t[B], CC[2])); (void)q;
  acc = ZERO; for (int i = 0; i < 3; i++) acc = add(acc, nx(s, sub(t[i], add(add(mul(MM[3*i], u[0]), mul(MM[3*i+1], u[1])), mul(MM[3*i+2], u[2]))))); term(s, mul(acc, mu[2]), den[2]);
  acc = nx(s, sub(n[A], t[A])); acc = add(acc, nx(s, sub(n[B], t[B]))); acc = add(acc, nx(s, sub(n[J], t[J]))); acc = add(acc, nx(s, sub(n[D], t[D]))); term(s, mul(acc, mu[3]), den[3]);
  term(s, mul(nx(s, sub(g64, t[GL])), mu[4]), den[4]);
  term(s, nx(s, sub(out, n[A])), den[5]);
  acc = nx(s, sub(out, add(n[A], mul(n[D], sub(n[B], n[A]))))); acc = add(acc, nx(s, sub(t[J], add(add(n[J], n[J]), t[D])))); term(s, acc, den[6]);
  term(s, nx(s, mul(t[D], sub(t[D], one))), den[7]);
  term(s, nx(s, sub(t[A], t[GL])), den[8]);
  term(s, nx(s, mul(sw, sub(t[A], t[GL]))), den[9]);
  F v = sub(n[RG], add(add(t[RG], t[RG]), add(t[RG], t[RG]))), v1 = sub(v, one), v2 = sub(v1, one), v3 = sub(v2, one);
  term(s, nx(s, mul(mul(v, v1), mul(v2, v3))), den[10]);
  term(s, nx(s, sub(t[B], t[GL])), den[11]); // token
  term(s, nx(s, sub(t[B], t[GL])), den[12]); // nullifier key
#define AT(k, r) sub(x, tw[ROW(k, r)])
  F dG = sub(n[GL], t[GL]);
  term(s, nx(s, sub(out, add(n[A], mul(n[GL], sub(n[B], n[A]))))), AT(0, 63));
  term(s, nx(s, sub(out, t[GL])), AT(2, 63));
  for (int i = 0; i < 2; i++) {
    acc = nx(s, sub(out, pub[4+i])); acc = add(acc, nx(s, sub(n[J], t[J]))); acc = add(acc, nx(s, sub(t[B], t[J]))); term(s, acc, AT(I(i) + 4, 63));
    acc = nx(s, sub(out, n[D])); acc = add(acc, nx(s, sub(t[J], t[D]))); term(s, acc, AT(I(i) + 24, 63));
    term(s, nx(s, sub(t[A], t[GL])), AT(I(i) + 3, 7 + i));
    term(s, nx(s, sub(add(t[A], mul(t[D], sub(t[B], t[A]))), t[GL])), AT(I(i) + 5, 7 + i));
    term(s, nx(s, sub(dG, t[B])), AT(I(i) + 1, 10 + i));
    term(s, nx(s, mul(dG, sub(t[D], pub[0]))), AT(I(i) + 25, 10 + i));
    term(s, nx(s, sub(out, pub[6+i])), AT(O(i) + 2, 63));
    term(s, nx(s, add(dG, t[B])), AT(O(i) + 1, 12 + i));
    term(s, nx(s, t[RG]), AT(O(i), 10));
    term(s, nx(s, sub(t[RG], t[B])), AT(O(i) + 1, 10));
  }
  term(s, nx(s, mul(sw, sub(out, pub[9]))), AT(LEG, 63));
  acc = nx(s, sub(t[B], one)); acc = add(acc, nx(s, mul(t[GL], sub(t[GL], one)))); acc = add(acc, nx(s, mul(sub(one, sw), t[GL]))); term(s, acc, AT(0, 0));
  term(s, nx(s, isz(pub[1]) ? ZERO : sub(t[GL], pub[2])), AT(0, 1));
  term(s, nx(s, t[GL]), AT(0, 10));
  term(s, nx(s, add(t[GL], pub[1])), AT(0, 14));
}
// ---- where each rule holds, on the 8n domain. Public and fixed, so it is worked out once. ----
#define NZ 13
static F ZT[NZ][32768], YT[4][512], CT[3][512];
static F zp[NR]; static int zd;
static void zroot(F a) { zp[zd + 1] = zp[zd]; for (int i = zd; i > 0; i--) zp[i] = sub(zp[i-1], mul(a, zp[i])); zp[0] = sub(ZERO, mul(a, zp[0])); zd++; }
static void zstart(void) { memset(zp, 0, sizeof zp); zp[0] = R1; zd = 0; }
static void zend(F *o) { F s = SH, w15 = pw(w18, 8); for (int k = 0; k < 8; k++, s = mul(s, w15)) { scaled(buf[0], zp, s, NR); fft(buf[0], LN, tw, LN); for (int i = 0; i < NR; i++) o[k + 8 * i] = buf[0][i]; } }
static int isfull(int r) { return r < 3 || (r >= 60 && r < 63); }
static void tables(void) {
  static int done; if (done) return; done = 1;
#define AT63(k) zroot(tw[ROW(k, 63)])
#define PAD(cond) for (int r = 0; r < 64; r++) if (cond) for (int k = 60; k < 64; k++) zroot(tw[ROW(k, r)]);
  zstart(); PAD(isfull(r)) zend(ZT[0]);
  zstart(); PAD(r >= 3 && r < 60) zend(ZT[1]);
  zstart(); PAD(r == 0) zend(ZT[2]);
  zstart(); PAD(r < 63) zend(ZT[3]);
  zstart(); PAD(1) for (int r = 0; r < 64; r++) zroot(tw[ROW(59, r)]); zend(ZT[4]);
  zstart(); AT63(1); for (int i = 0; i < 2; i++) { for (int k = 0; k < 4; k++) AT63(I(i) + k); for (int k = 0; k < 2; k++) AT63(O(i) + k); } zend(ZT[5]);
  zstart(); for (int i = 0; i < 2; i++) for (int k = 5; k < 24; k++) AT63(I(i) + k); zend(ZT[6]);
  zstart(); for (int i = 0; i < 2; i++) for (int k = 5; k < 25; k++) AT63(I(i) + k); zend(ZT[7]);
  zstart(); AT63(I(0)); AT63(I(1)); AT63(LEG); zend(ZT[8]);
  zstart(); AT63(O(0)); AT63(O(1)); zend(ZT[9]);
  zstart(); for (int i = 0; i < 2; i++) for (int k = 0; k < 64; k++) zroot(tw[ROW(O(i), 10) + k]); zend(ZT[10]);
  zstart(); for (int i = 0; i < 2; i++) { zroot(tw[ROW(I(i) + 2, 1)]); zroot(tw[ROW(O(i) + 2, 1)]); } zend(ZT[11]);
  zstart(); zroot(tw[ROW(2, 2)]); zroot(tw[ROW(I(0) + 3, 2)]); zroot(tw[ROW(I(1) + 3, 2)]); zend(ZT[12]);
  static F pc[3][64]; F iw = itw[64], k = inv(num(64)); for (int j = 0; j < 3; j++) for (int i = 0; i < 64; i++) { F a = ZERO; for (int r = 0; r < 64; r++) a = add(a, mul(CC[3 * (r + 1) + j], itw[64 * ((i * r) % 64)])); pc[j][i] = mul(a, k); } (void)iw;
  for (int m = 0; m < 512; m++) {
    F y = mul(pw(SH, 64), tw15[64 * m]), top = sub(pw(y, 64), R1), Yf = R1, l = sub(y, tw[64 * 63]); for (int r = 0; r < 64; r++) if (isfull(r)) Yf = mul(Yf, sub(y, tw[64 * r]));
    // divisors: full rounds Yf, partial rounds top/(Yf*l), first row y-1, all but last row top/l
    YT[0][m] = Yf; YT[1][m] = mul(Yf, l); YT[2][m] = l; YT[3][m] = top; for (int j = 0; j < 3; j++) CT[j][m] = ev(pc[j], 64, y);
  }
}
static int put(F a, int o) { wr(OUT + 32 * o, a); return o + 1; }
static int path(const u8 *t, int leaves, int i, int o) { for (i += leaves; i >= 2 * CAP; i >>= 1) { memcpy(OUT + 32 * o, t + 32 * (i ^ 1), 32); o++; } return o; }
static void commitLDE(u8 *t, F (*c)[NR], int cols) { // leaf i holds every column at SH*w18^i
  u8 leaf[32 * TC]; F s = SH;
  for (int k = 0; k < BLOW; k++, s = mul(s, w18)) {
    for (int j = 0; j < cols; j++) { scaled(buf[j], c[j], s, NR); fft(buf[j], LN, tw, LN); }
    for (int i = 0; i < NR; i++) { for (int j = 0; j < cols; j++) wr(leaf + 32 * j, buf[j][i]); keccak(t + 32 * (ND + k + BLOW * i), leaf, 32 * cols); }
  }
  tree(t, ND);
}
static void layer(u8 *t, const F *v, int leaves) { u8 b[256]; for (int i = 0; i < leaves; i++) { for (int k = 0; k < 8; k++) wr(b + 32 * k, v[i + k * leaves]); keccak(t + 32 * (leaves + i), b, 256); } tree(t, leaves); }

// IN: 10 public values, then the 59 private ones, then 32 bytes of randomness. force=1 skips the self-check (tests).
static F P[10], W[59];
static void build(void) {
  init(); ctr = 0; for (int i = 0; i < 10; i++) P[i] = rdmod(IN + 32 * i); for (int i = 0; i < 59; i++) W[i] = rdmod(IN + 320 + 32 * i);
  memcpy(seed, IN + 32 * 69, 32); memset(seed + 32, 0, 8);
  for (int c = 0; c < TC; c++) for (int i = 0; i < NR; i++) TV[c][i] = rnd(); // everything starts random, the rules fill the rest
  F one = R1, sk = W[0], fl = W[1], op = W[2], ap = W[3], nk = W[4], tok = W[5], *am = W + 6, *bl = W + 8, *ix = W + 10, *pa = W + 12, *oa = W + 52, *oc = W + 54, *ob = W + 56, lb = W[58];
  for (int k = 0; k < 60; k++) { fill(J, k, rnd()); fill(D, k, rnd()); }
  F slot[64]; for (int i = 0; i < 64; i++) slot[i] = rnd();
  block(0, sk, one); F o1 = block(1, op, ap), acct = block(2, o1, nk);
  slot[0] = fl; slot[1] = tok; slot[2] = nk; slot[63] = acct; slot[10] = ZERO; slot[11] = am[0]; slot[12] = add(am[0], am[1]); slot[13] = sub(slot[12], oa[0]); slot[14] = sub(slot[13], oa[1]);
  for (int i = 0; i < 2; i++) {
    F h = block(I(i), acct, bl[i]); h = block(I(i) + 1, h, am[i]); h = block(I(i) + 2, h, tok); slot[7 + i] = h; F cm = h;
    h = block(I(i) + 3, h, nk); fill(J, I(i) + 4, ix[i]); block(I(i) + 4, h, ix[i]);
    u64 x = low(ix[i]); h = cm;
    for (int l = 0; l < 20; l++) { u32 bit = x >> l & 1; F sib = pa[20 * i + l], a = bit ? sib : h, b = bit ? h : sib; fill(D, I(i) + 5 + l, num(bit)); fill(J, I(i) + 5 + l, num((u32)(x >> l))); h = block(I(i) + 5 + l, a, b); }
    fill(D, I(i) + 25, h);
  }
  for (int j = 0; j < 2; j++) {
    F h = block(O(j), oc[j], ob[j]); h = block(O(j) + 1, h, oa[j]); block(O(j) + 2, h, tok);
    F r = ZERO, v = ofM(oa[j]); TV[RG][ROW(O(j), 10)] = r;
    for (int i = 0; i < 64; i++) { int b = 126 - 2 * i; u32 dg = (v.v[b / 32] >> (b % 32)) & 3; r = add(add(r, r), add(r, r)); r = add(r, num(dg)); TV[RG][ROW(O(j), 11) + i] = r; }
  }
  block(LEG, acct, lb);
  for (int k = 0; k < 60; k++) for (int r = 0; r < 64; r++) TV[GL][ROW(k, r)] = slot[r];
}
int prove(int force) {
  build(); F one = R1;
  // commit to the trace
  keccak(st, (const u8 *)"sorien-stark-v1", sizeof "sorien-stark-v1" - 1); for (int i = 0; i < 10; i++) wr(OUT + 32 * i, P[i]); absorb(OUT, 320);
  for (int c = 0; c < TC; c++) { memcpy(T[c], TV[c], sizeof T[c]); interp(T[c]); }
  commitLDE(tt, T, TC); absorb(tt + 32 * CAP, 32 * CAP); F al = chal();
  // combine the rules on a domain of 8n points, divide, interpolate
  tables();
  static F fn[NR], fd[NR]; F sh = SH, w15 = pw(w18, 8);
  for (int k = 0; k < 8; k++, sh = mul(sh, w15)) {
    for (int c = 0; c < COLS; c++) { scaled(buf[c], T[c], sh, NR); fft(buf[c], LN, tw, LN); }
    F x = sh;
    for (int i = 0; i < NR; i++, x = mul(x, g)) {
      F t[COLS], n[COLS], c[3], d[NZ], mu[5]; int m = k + 8 * i, y = m & 511; for (int j = 0; j < COLS; j++) { t[j] = buf[j][i]; n[j] = buf[j][(i + 1) % NR]; }
      for (int j = 0; j < 3; j++) c[j] = CT[j][y]; for (int j = 0; j < 5; j++) mu[j] = ZT[j][m]; for (int j = 5; j < NZ; j++) d[j] = ZT[j][m];
      d[0] = YT[0][y]; mu[1] = mul(mu[1], YT[1][y]); d[1] = YT[3][y]; d[2] = sub(mul(pw(x, 64), one), one); mu[3] = mul(mu[3], YT[2][y]); d[3] = d[4] = YT[3][y]; Acc s = {ZERO, one, al, one}; rules(&s, x, t, n, buf[GL][(i + 64) % NR], c, P, mu, d); fn[i] = s.n; fd[i] = s.d;
    }
    F run = one; static F pre[NR]; for (int i = 0; i < NR; i++) { pre[i] = run; run = mul(run, fd[i]); } run = inv(run);
    for (int i = NR - 1; i >= 0; i--) { Hc[k + 8 * i] = mul(fn[i], mul(run, pre[i])); run = mul(run, fd[i]); }
  }
  fft(Hc, 15, tw15, 15); for (int i = 1; i < 16384; i++) { F t = Hc[i]; Hc[i] = Hc[32768 - i]; Hc[32768 - i] = t; } // inverse = forward + reversal
  { F k = inv(num(32768)), si = inv(SH); for (int i = 0; i < 32768; i++) { Hc[i] = mul(Hc[i], k); k = mul(k, si); } }
  if (!force) for (int i = QC * QM; i < 32768; i++) if (!isz(Hc[i])) return 0; // a false statement does not divide
  static F mask[QC][NR - QM]; for (int c = 0; c < QC; c++) for (int i = 0; i < NR - QM; i++) mask[c][i] = c < QC - 1 ? rnd() : ZERO;
  for (int c = 0; c < QC; c++) { for (int i = 0; i < QM; i++) H[c][i] = Hc[c * QM + i]; for (int i = 0; i < NR - QM; i++) { H[c][QM + i] = mask[c][i]; if (c) H[c][i] = sub(H[c][i], mask[c-1][i]); } }
  commitLDE(qt, H, QC); absorb(qt + 32 * CAP, 32 * CAP); F z = chal(), zg = mul(z, g), zb = mul(z, tw[64]);
  int o = 0; memcpy(OUT, tt + 32 * CAP, 32 * CAP); memcpy(OUT + 32 * CAP, qt + 32 * CAP, 32 * CAP); o = 2 * CAP; int ood = o;
  F vz[COLS], vg[COLS], vb, vh[QC]; for (int c = 0; c < COLS; c++) o = put(vz[c] = ev(T[c], NR, z), o); for (int c = 0; c < COLS; c++) o = put(vg[c] = ev(T[c], NR, zg), o); o = put(vb = ev(T[GL], NR, zb), o); for (int c = 0; c < QC; c++) o = put(vh[c] = ev(H[c], NR, z), o);
  absorb(OUT + 32 * ood, 32 * 25); F gm = chal();
  // one polynomial that is low-degree only if every opened value is right
  { static F p[3][NR]; memset(p, 0, sizeof p); F k = gm; for (int c = 0; c < COLS; c++, k = mul(k, gm)) for (int i = 0; i < NR; i++) p[0][i] = add(p[0][i], mul(k, T[c][i]));
    for (int c = 0; c < QC; c++, k = mul(k, gm)) for (int i = 0; i < NR; i++) p[0][i] = add(p[0][i], mul(k, H[c][i]));
    for (int c = 0; c < COLS; c++, k = mul(k, gm)) for (int i = 0; i < NR; i++) p[1][i] = add(p[1][i], mul(k, T[c][i])); for (int i = 0; i < NR; i++) p[2][i] = mul(k, T[GL][i]);
    memcpy(f[0], T[COLS], sizeof f[0]); F pt[3] = {z, zg, zb};
    for (int q = 0; q < 3; q++) { F r = ZERO; for (int i = NR - 1; i > 0; i--) { r = add(mul(r, pt[q]), p[q][i]); f[0][i-1] = add(f[0][i-1], r); } } }
  // FRI, folding by 8
  { F s = SH; for (int k = 0; k < BLOW; k++, s = mul(s, w18)) { scaled(buf[0], f[0], s, NR); fft(buf[0], LN, tw, LN); for (int i = 0; i < NR; i++) lay0[k + BLOW * i] = buf[0][i]; } }
  layer(ft0, lay0, 32768); memcpy(OUT + 32 * o, ft0 + 32 * CAP, 32 * CAP); absorb(OUT + 32 * o, 32 * CAP); o += CAP; F be = chal();
  for (int l = 1; l < 3; l++) {
    int n = NR >> (3 * l); for (int i = 0; i < n; i++) { F r = ZERO; for (int j = 7; j >= 0; j--) r = add(mul(r, be), f[l-1][8*i+j]); f[l][i] = r; }
    F s = pw(SH, l == 1 ? 8 : 64); int lg = l == 1 ? 15 : 12; F *v = l == 1 ? lay1 : lay2; memset(v, 0, sizeof(F) << lg); scaled(v, f[l], s, n); fft(v, lg, l == 1 ? tw15 : tw, lg);
    u8 *t = l == 1 ? ft1 : ft2; layer(t, v, 1 << (lg - 3)); memcpy(OUT + 32 * o, t + 32 * CAP, 32 * CAP); absorb(OUT + 32 * o, 32 * CAP); o += CAP; be = chal();
  }
  int fo = o; for (int i = 0; i < 8; i++) { F r = ZERO; for (int j = 7; j >= 0; j--) r = add(mul(r, be), f[2][8*i+j]); o = put(r, o); } absorb(OUT + 32 * fo, 256);
  u8 gb[64], h[32]; memcpy(gb, st, 32); memset(gb + 32, 0, 32); for (u32 i = 0;; i++) { gb[60] = i >> 24; gb[61] = i >> 16; gb[62] = i >> 8; gb[63] = i; keccak(h, gb, 64); if (!h[0] && !h[1] && h[2] < 16) break; }
  memcpy(OUT + 32 * o, gb + 32, 32); o++; memcpy(st, h, 32);
  for (int q = 0; q < Q; q++) {
    memcpy(gb, st, 32); memset(gb + 32, 0, 32); gb[63] = q; keccak(h, gb, 64); int i = ((h[29] & 3) << 16) | h[30] << 8 | h[31]; F x = mul(SH, pw(w18, i));
    for (int c = 0; c < TC; c++) o = put(ev(T[c], NR, x), o); o = path(tt, ND, i, o); for (int c = 0; c < QC; c++) o = put(ev(H[c], NR, x), o); o = path(qt, ND, i, o);
    int a = i & 32767; for (int k = 0; k < 8; k++) o = put(lay0[a + k * 32768], o); o = path(ft0, 32768, a, o);
    a &= 4095; for (int k = 0; k < 8; k++) o = put(lay1[a + k * 4096], o); o = path(ft1, 4096, a, o);
    a &= 511; for (int k = 0; k < 8; k++) o = put(lay2[a + k * 512], o); o = path(ft2, 512, a, o);
  }
  memset(W, 0, sizeof W); memset(seed, 0, sizeof seed); memset(TV, 0, sizeof TV); memset(IN, 0, sizeof IN);
  return 32 * o;
}

#ifdef AUDIT
// Change cells of an honest table and ask whether any rule notices. Used by audit.mjs.
static F vmul(F a, F b) { return mul(a, b); }
static int bad_row(int i) {
  F x = tw[i], y = pw(x, 64), t[COLS], n[COLS], c[3], d[NZ], mu[5], e = num(7); tables();
  static F zc[NZ][NR]; static int zdn; // zero polynomials in coefficient form
  if (!zdn) { zdn = 1;
    for (int q = 0; q < NZ; q++) { // recover coefficients from the table built for the prover
      static F v[32768]; memcpy(v, ZT[q], sizeof v); fft(v, 15, tw15, 15); for (int a = 1; a < 16384; a++) { F w = v[a]; v[a] = v[32768-a]; v[32768-a] = w; }
      F k = inv(num(32768)), si = inv(SH); for (int a = 0; a < NR; a++) { zc[q][a] = mul(v[a], k); k = mul(k, si); } } }
  for (int j = 0; j < COLS; j++) { t[j] = TV[j][i]; n[j] = TV[j][(i + 1) % NR]; }
  int rr = i & 63; for (int j = 0; j < 3; j++) c[j] = CC[3 * (rr + 1) + j];
  F Yf = R1; for (int q = 0; q < 64; q++) if (isfull(q)) Yf = mul(Yf, sub(y, tw[64 * q])); F l = sub(y, tw[64 * 63]);
  for (int j = 0; j < 5; j++) mu[j] = ev(zc[j], NR, x); for (int j = 5; j < NZ; j++) d[j] = ev(zc[j], NR, x);
  d[0] = Yf; mu[1] = mul(mu[1], mul(Yf, l)); d[1] = ZERO; d[2] = sub(y, R1); mu[3] = mul(mu[3], l); d[3] = d[4] = ZERO;
  Acc s = {ZERO, R1, e, R1}; HIT = 0; rules(&s, x, t, n, TV[GL][(i + 64) % NR], c, P, mu, d); return HIT;
}
int HIT;
static void touch(int c, int from, int step, int cnt, F by) { for (int i = 0; i < cnt; i++) TV[c][from + i * step] = add(TV[c][from + i * step], by); }
// returns 1 if a rule notices adding a random value to these cells
int probe(int c, int from, int step, int cnt) {
  F by = num(0x1234567); touch(c, from, step, cnt, by); int hit = 0;
  for (int i = 0; i < cnt && !hit; i++) { int r = from + i * step; hit = bad_row(r) || bad_row((r + NR - 1) % NR) || bad_row((r + NR - 64) % NR); }
  touch(c, from, step, cnt, sub(ZERO, by)); return hit;
}
int honest(void) { build(); tables(); for (int i = 0; i < NR; i++) if (bad_row(i)) return i + 1; return 0; }
#endif
