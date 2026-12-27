// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {SorienVault, IVerifier, IAdapter} from "../src/SorienVault.sol";
import {SorienGate, IVaultDeposit} from "../src/SorienGate.sol";
import {IPoolManager} from "../src/SwapAdapter.sol";
import {RouteAdapter, IV3Factory, ICurveFactory, IWETH} from "../src/RouteAdapter.sol";

/// Run `forge build` first. The addresses default to the live contracts on Robinhood Chain. Limits are in wei.
contract Deploy is Script {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address owner = vm.addr(pk);
        address relayer = vm.envAddress("RELAYER");
        address manager = vm.envOr("MANAGER", address(0x8366a39CC670B4001A1121B8F6A443A643e40951));
        uint256[] memory sizes = new uint256[](8);
        (sizes[0], sizes[1], sizes[2]) = (0.005 ether, 0.02 ether, 0.05 ether);
        for (uint256 i = 1; i <= 5; ++i) sizes[2 + i] = i * 0.1 ether;
        uint256[] memory chunks = vm.envOr("CHUNKS", ",", sizes);
        vm.startBroadcast(pk);
        RouteAdapter adapter = new RouteAdapter(
            IPoolManager(manager),
            IV3Factory(vm.envOr("V3_FACTORY", address(0x1f7d7550B1b028f7571E69A784071F0205FD2EfA))),
            ICurveFactory(vm.envOr("CURVE_FACTORY", address(0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e))),
            IWETH(vm.envOr("WETH", address(0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73)))
        );
        SorienVault vault = new SorienVault(
            IVerifier(_verifier()), IAdapter(address(adapter)), owner,
            vm.envOr("HARD_CAP", uint256(20 ether)), vm.envOr("CAP", uint256(20 ether)),
            vm.envOr("FLOW_FLOOR", uint256(1.5 ether)), chunks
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
