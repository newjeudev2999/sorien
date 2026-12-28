"""Signs the messages LeanOwner.t.sol prints, with the reference signer from ethereum/lean-sphincs.
Usage: python3 sign.py <path to lean-sphincs> [four messages in hex]. With none it only writes the keys. Test keys only."""
import sys, json, os, time
sys.path.insert(0, os.path.join(sys.argv[1], "evm")); import sphincs as s
try: # the reference hashes are plain Python and take minutes. These give the same answers in seconds.
    from Crypto.Hash import keccak, SHAKE256
    fast = lambda d: keccak.new(digest_bits=256, data=d).digest(); wide = lambda d, n: SHAKE256.new(d).read(n)
    assert fast(b"abc") == s.keccak256(b"abc") and wide(b"abc", 200) == s.shake256(b"abc", 200); s.keccak256, s.shake256 = fast, wide
except ImportError: pass
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "signed.json")
t = time.time(); (k1, a), (k2, b) = (s.keygen(bytes([n]) * 32, s.STANDARD) for n in (1, 2)); print("two keys in %.0fs" % (time.time() - t))
r = {"key": "0x" + k1.hex(), "key2": "0x" + k2.hex(), "take": "0x", "pause": "0x", "swap": "0x", "back": "0x"}
for name, sk, pk, m in zip(("take", "pause", "swap", "back"), (a, a, a, b), (k1, k1, k1, k2), sys.argv[2:]):
    m = bytes.fromhex(m.removeprefix("0x")); sig = s.sign(sk, m); assert s.verify(pk, m, sig); r[name] = "0x" + sig.hex()
json.dump(r, open(out, "w"), indent=1)
