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

    function testFuzz_changedProof(uint256 at, uint8 bit) public view {
        bytes memory p = proof;
        at = bound(at, 0, p.length - 1);
        p[at] = bytes1(uint8(p[at]) ^ uint8(1 << (bit % 8)));
        assertFalse(v.verify(p, pub));
    }

    function test_wrongLength() public view {
        assertFalse(v.verify(bytes.concat(proof, hex"00"), pub));
        assertFalse(v.verify("", pub));
        assertFalse(v.verify(new bytes(81376), pub));
    }
}
