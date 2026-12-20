# Sorien proofs

A STARK written for Sorien. It uses Keccak-256, Poseidon and arithmetic in one prime field. The field has the same size as BN254's scalar field, because that keeps Poseidon cheap on chain. The curve itself isn't used anywhere.

**Nobody outside has reviewed this.** Treat the numbers below as our claims.

## What a proof says

Given the public values `root, publicAmount, token, extHash, nullifier[2], commitment[2], isSwap, legPartial`, the prover knows secrets such that:

- The signing key matches the account's owner key, or its agent key.
- Both input notes belong to that account, hold `token`, and sit in the tree under `root`. An input with amount 0 may be fake.
- Each nullifier comes from its note, its place in the tree and the account, so a note can be spent once whichever key signs.
- Inputs plus `publicAmount` equal the outputs. Both outputs are below 2^128.
- If the agent key signed, it must be a swap, and the change and the coins bought must go back to the same account.
- `extHash` ties the proof to one chain, one vault, one recipient, one set of limits and one relayer fee.

With `H(a, b)` as Poseidon of two values:

```
ownerPub   = H(ownerKey, 1)                agentPub = H(agentKey, 1)
account    = H(H(ownerPub, agentPub), nullKey)
partial    = H(account, blinding)
commitment = H(H(partial, amount), token)
nullifier  = H(H(commitment, nullKey), leafIndex)
```

## Settings

4096 rows, 9 columns and one mask column. Blow-up 64, 29 queries, 22 bits of grinding, fold by 8 three times, Merkle caps of 32. We estimate about 109 bits of security at the proven (Johnson) bound. More queries would not fit: Robinhood Chain, an Arbitrum chain, refuses transactions over 95,000 bytes, and a trade carries one proof plus three notes. A proof is 86,944 bytes.

## Files

- `stark.c` is the prover. `build.sh` compiles it to `sorien.wasm` with clang.
- `verifier.mjs` writes `contracts/src/StarkVerifier.sol`.
- `audit.sh` changes every one of the 36,864 cells in an honest table and checks that a rule breaks. Cells that may change freely are listed in `audit.mjs`.
- `fixture.mjs` makes the proof used by the contract tests.
