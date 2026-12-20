// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {SorienVault, IVerifier, IAdapter} from "../src/SorienVault.sol";
import {SorienGate, IVaultDeposit} from "../src/SorienGate.sol";
import {SwapAdapter, IPoolManager} from "../src/SwapAdapter.sol";

/// Run `forge build` first. MANAGER and LAUNCH_HOOK default to the live pool manager and launchpad hook. Limits are in wei.
contract Deploy is Script {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address owner = vm.addr(pk);
        address relayer = vm.envAddress("RELAYER");
        address manager = vm.envOr("MANAGER", address(0x8366a39CC670B4001A1121B8F6A443A643e40951));
        address hook = vm.envOr("LAUNCH_HOOK", address(0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc));
        uint256[] memory sizes = new uint256[](3);
        (sizes[0], sizes[1], sizes[2]) = (0.005 ether, 0.02 ether, 0.05 ether);
        uint256[] memory chunks = vm.envOr("CHUNKS", ",", sizes);
        vm.startBroadcast(pk);
        SwapAdapter adapter = new SwapAdapter(IPoolManager(manager), hook, owner);
        SorienVault vault = new SorienVault(
            IVerifier(_verifier()), IAdapter(address(adapter)), owner,
            vm.envOr("HARD_CAP", uint256(20 ether)), vm.envOr("CAP", uint256(20 ether)),
            vm.envOr("FLOW_FLOOR", uint256(0.25 ether)), chunks
        );
        SorienGate gate = new SorienGate(IVaultDeposit(address(vault)), owner, relayer);
        vault.setGate(address(gate));
        vault.configure(vm.envOr("CAP", uint256(20 ether)), false, vm.envOr("FEE_BPS", uint256(0)), owner, vm.envOr("MIN_RIDERS", uint256(5)));
        vm.stopBroadcast();
        console.log("DEPLOYED vault", address(vault));
        console.log("DEPLOYED gate", address(gate));
        console.log("DEPLOYED adapter", address(adapter));
    }

    /// @dev The checker is compiled separately, so it is deployed from its artifact.
    function _verifier() private returns (address a) {
        bytes memory code = vm.getCode("StarkVerifier.sol:StarkVerifier");
        assembly ("memory-safe") {
            a := create(0, add(code, 32), mload(code))
        }
        require(a.code.length != 0, "verifier");
    }
}
