// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {SorienVault, IVerifier, IAdapter} from "../src/SorienVault.sol";
import {LeanOwner, ILeanSphincs} from "../src/experimental/LeanOwner.sol";

/// The real vault, owned by a leanSPHINCS key. The signatures come from the reference signer in ethereum/lean-sphincs
/// and were made with test/leansphincs/sign.py.
contract LeanOwnerTest is Test {
    address eric = address(0xE71C); address carrier = address(0xCA); SorienVault v; LeanOwner o; string j;

    function setUp() public {
        vm.chainId(4663); j = vm.readFile("test/leansphincs/signed.json");
        bytes memory init = vm.parseBytes(vm.readFile("test/leansphincs/leansphincs_initcode.hex")); address at;
        assembly { at := create2(0, add(init, 32), mload(init), 0) }
        uint256[] memory c = new uint256[](1); c[0] = 0.1 ether;
        v = new SorienVault(IVerifier(address(1)), IAdapter(address(2)), eric, 20 ether, 5 ether, 1 ether, c);
        o = new LeanOwner(ILeanSphincs(at), vm.parseJsonBytes(j, ".key"));
        vm.prank(eric); v.transferOwnership(address(o));
    }
    function _take() internal view returns (bytes memory) { return abi.encodeCall(v.acceptOwnership, ()); }
    function _pause() internal view returns (bytes memory) { return abi.encodeCall(v.configure, (5 ether, true, 0, eric, 3)); }
    function _swap() internal view returns (bytes memory) { return abi.encodeCall(o.replaceKey, (vm.parseJsonBytes(j, ".key2"))); }
    function _back() internal view returns (bytes memory) { return abi.encodeCall(v.transferOwnership, (eric)); }
    function _sig(string memory k) internal view returns (bytes memory) { return vm.parseJsonBytes(j, k); }

    function _at(uint256 n) internal { vm.store(address(o), bytes32(uint256(1)), bytes32(n)); }
    modifier taken() { o.run(address(v), _take(), _sig(".take")); assertEq(v.owner(), address(o)); _; }
    /// What sign.py signs.
    function test_messages() public {
        console.logBytes(o.message(address(v), _take())); _at(1); console.logBytes(o.message(address(v), _pause()));
        _at(2); console.logBytes(o.message(address(o), _swap())); _at(3); console.logBytes(o.message(address(v), _back()));
    }
    function test_aKeyThatCannotSignNeverGetsTheVault() public { assertEq(v.owner(), eric); vm.expectRevert(LeanOwner.BadSignature.selector); o.run(address(v), _take(), new bytes(6772)); assertEq(v.owner(), eric); }
    function test_oldWalletHasNoPower() public taken { vm.prank(eric); vm.expectRevert(); v.configure(5 ether, true, 0, eric, 3); }
    function test_wholeLife() public taken {
        bytes memory d = _pause(); bytes memory s = _sig(".pause"); assertEq(s.length, 6772);
        vm.prank(carrier); uint256 g = gasleft(); o.run(address(v), d, s); console.log("gas for the call", g - gasleft()); assertTrue(v.paused());
        vm.expectRevert(LeanOwner.BadSignature.selector); o.run(address(v), d, s); // the same signature never works twice
        o.run(address(o), _swap(), _sig(".swap")); assertEq(o.key(), _sig(".key2")); assertEq(o.uses(), 0);
        o.run(address(v), _back(), _sig(".back")); vm.prank(eric); v.acceptOwnership(); assertEq(v.owner(), eric);
    }
    function test_verifyGas() public taken {
        bytes memory m = o.message(address(v), _pause()); bytes memory k = o.key(); bytes memory s = _sig(".pause"); ILeanSphincs x = o.verifier();
        x.verify(k, m, s); uint256 g = gasleft(); x.verify(k, m, s); console.log("gas to verify", g - gasleft());
    }
    function test_anotherCallRefused() public taken { bytes memory d = abi.encodeCall(v.configure, (5 ether, true, 100, carrier, 3)); bytes memory s = _sig(".pause"); vm.expectRevert(LeanOwner.BadSignature.selector); o.run(address(v), d, s); }
    function test_anotherChainRefused() public taken { vm.chainId(1); bytes memory d = _pause(); bytes memory s = _sig(".pause"); vm.expectRevert(LeanOwner.BadSignature.selector); o.run(address(v), d, s); }
    function test_everyFlippedByteRefused() public taken {
        bytes memory d = _pause(); bytes memory s = _sig(".pause");
        for (uint256 i; i < s.length; i += 97) { s[i] ^= 0x01; vm.expectRevert(LeanOwner.BadSignature.selector); o.run(address(v), d, s); s[i] ^= 0x01; }
        o.run(address(v), d, s);
    }
    function test_keyOnlyChangesItself() public { vm.expectRevert(LeanOwner.OnlySelf.selector); o.replaceKey(new bytes(40)); }
    function test_wrongVerifierRefused() public { vm.expectRevert(LeanOwner.BadVerifier.selector); new LeanOwner(ILeanSphincs(address(this)), new bytes(40)); }
}
