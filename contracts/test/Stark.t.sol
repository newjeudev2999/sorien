// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {IVerifier} from "../src/SorienVault.sol";

/// Real proof, made by stark/stark.c. Regenerate with `node stark/fixture.mjs`.
contract StarkTest is Test {
    IVerifier v;
    bytes proof;
    uint256[10] pub;

    function setUp() public {
        v = IVerifier(deployCode("StarkVerifier.sol:StarkVerifier"));
        string memory j = vm.readFile("./test/proof.json");
        proof = vm.parseJsonBytes(j, ".proof");
        uint256[] memory a = vm.parseJsonUintArray(j, ".pub");
        for (uint256 i; i < 10; ++i) pub[i] = a[i];
    }

    function test_realProof() public view {
        bytes memory p = proof;
        uint256[10] memory q = pub;
        uint256 g = gasleft();
        bool ok = v.verify(p, q);
        console.log("gas", g - gasleft(), "code size", address(v).code.length);
        assertTrue(ok);
        assertLt(address(v).code.length, 24576);
    }

    /// Every public value is bound to the proof.
    function test_changedStatement() public view {
        for (uint256 i; i < 10; ++i) {
            uint256[10] memory q = pub;
            q[i] = addmod(q[i], 1, 21888242871839275222246405745257275088548364400416034343698204186575808495617);
            assertFalse(v.verify(proof, q));
        }
    }

    /// A value plus the field size means the same number. Accepting it would let one note be spent twice.
    function test_sameNumberWrittenAnotherWay() public view {
        for (uint256 i; i < 10; ++i) {
            uint256[10] memory q = pub;
            q[i] += 21888242871839275222246405745257275088548364400416034343698204186575808495617;
            assertFalse(v.verify(proof, q));
        }
    }

    uint256 constant P = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_changedProof(uint256 at, uint8 bit) public view {
        bytes memory p = proof;
        at = bound(at, 0, p.length - 1);
        p[at] = bytes1(uint8(p[at]) ^ uint8(1 << (bit % 8)));
        assertFalse(v.verify(p, pub));
    }

    function test_wrongLength() public view {
        assertFalse(v.verify(bytes.concat(proof, hex"00"), pub));
        assertFalse(v.verify("", pub));
        assertFalse(v.verify(new bytes(106432), pub));
    }

    /// Any 32-byte word swapped for another value.
    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_replacedWord(uint256 word, uint256 value) public view {
        bytes memory p = proof;
        word = bound(word, 0, p.length / 32 - 1);
        bytes32 old;
        assembly { old := mload(add(add(p, 32), mul(word, 32))) }
        vm.assume(bytes32(value) != old);
        assembly { mstore(add(add(p, 32), mul(word, 32)), value) }
        assertFalse(v.verify(p, pub));
    }

    /// The same number written as itself plus the field size, in any word of the proof.
    /// forge-config: default.fuzz.runs = 3000
    function testFuzz_fieldAliasInProof(uint256 word) public view {
        bytes memory p = proof;
        word = bound(word, 0, p.length / 32 - 1);
        uint256 x;
        assembly { x := mload(add(add(p, 32), mul(word, 32))) }
        vm.assume(x < type(uint256).max - P);
        x += P;
        assembly { mstore(add(add(p, 32), mul(word, 32)), x) }
        assertFalse(v.verify(p, pub));
    }

    /// Two query answers trade places. Each is valid on its own, just not where it sits.
    function test_swappedQueries() public view {
        uint256 head = 194 * 32;
        uint256 each = 87 * 32;
        for (uint256 a; a < 36; a += 5) {
            uint256 b = (a + 1) % 36;
            bytes memory p = proof;
            for (uint256 k; k < each; ++k) (p[head + a * each + k], p[head + b * each + k]) = (p[head + b * each + k], p[head + a * each + k]);
            assertFalse(v.verify(p, pub));
        }
    }

    /// A query answer copied over another one.
    function test_copiedQuery() public view {
        uint256 head = 194 * 32;
        uint256 each = 87 * 32;
        bytes memory p = proof;
        for (uint256 k; k < each; ++k) p[head + 7 * each + k] = p[head + 3 * each + k];
        assertFalse(v.verify(p, pub));
    }

    /// The header with a different grinding nonce, which would let a prover re-roll the queries.
    function test_otherNonce() public view {
        for (uint256 n = 1; n < 40; n += 3) {
            bytes memory p = proof;
            uint256 at = 193 * 32 + 31;
            p[at] = bytes1(uint8(p[at]) ^ uint8(n));
            assertFalse(v.verify(p, pub));
        }
    }

    /// Public values outside the field, or a statement made of zeros.
    function test_oddStatements() public view {
        uint256[10] memory z;
        assertFalse(v.verify(proof, z));
        for (uint256 i; i < 10; ++i) {
            uint256[10] memory q = pub;
            q[i] = type(uint256).max;
            assertFalse(v.verify(proof, q));
        }
    }
}
