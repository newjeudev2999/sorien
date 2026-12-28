# LeanOwner

An experiment. It isn't deployed, it isn't audited, and nothing in the live vault uses it.

`LeanOwner` is an owner with no elliptic curve in it. When it owns the vault, the vault's settings only change on a call signed with a [leanSPHINCS](https://github.com/ethereum/lean-sphincs) key. The vault's code stays as it is, because ownership can already be handed over.

leanSPHINCS is still being audited and may change, so we won't use this with the live vault until that's finished and this contract has had its own review.

Built against ethereum/lean-sphincs at `4731335`. The verifier in `test/leansphincs/leansphincs_initcode.hex` is theirs, unchanged, under MIT or Apache-2.0. The keys in the tests are public, so never use them.

    forge test --match-contract LeanOwner -vv
