// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {SorienVault, IVerifier, IAdapter} from "../src/SorienVault.sol";
import {SorienGate, IVaultDeposit} from "../src/SorienGate.sol";
import {MontraAdapter, IMontraRegistry} from "../src/MontraAdapter.sol";

/// Run `forge build` first. REGISTRY defaults to Montra's on Elysium. Limits are in HYPE wei.
contract Deploy is Script {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address owner = vm.addr(pk);
        address relayer = vm.envAddress("RELAYER");
        address registry = vm.envOr("REGISTRY", address(0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7));
        uint256[] memory chunks = new uint256[](3);
        (chunks[0], chunks[1], chunks[2]) = (0.1 ether, 0.5 ether, 1 ether);
        vm.startBroadcast(pk);
        MontraAdapter adapter = new MontraAdapter(IMontraRegistry(registry));
        SorienVault vault = new SorienVault(
            IVerifier(_verifier()), IAdapter(address(adapter)), owner,
            vm.envOr("HARD_CAP", uint256(200 ether)), vm.envOr("CAP", uint256(25 ether)),
            vm.envOr("FLOW_FLOOR", uint256(5 ether)), chunks
        );
        SorienGate gate = new SorienGate(IVaultDeposit(address(vault)), owner, relayer);
        vault.setGate(address(gate));
        vault.configure(vm.envOr("CAP", uint256(25 ether)), false, vm.envOr("FEE_BPS", uint256(0)), owner, vm.envOr("MIN_RIDERS", uint256(5)));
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
