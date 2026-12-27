// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "../src/SwapAdapter.sol";
import {RouteAdapter, Hop, IV3Factory, ICurveFactory, IWETH} from "../src/RouteAdapter.sol";

/// Trades through the real pool manager and launchpad hook on a copy of the chain. Skipped without FORK_RPC.
/// COIN must be a live launchpad coin paired with ETH.
contract ForkTest is Test {
    address constant MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address constant LAUNCH_HOOK = 0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc;

    receive() external payable {}

    function test_realBuyAndSell() public {
        string memory rpc = vm.envOr("FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return vm.skip(true);
        vm.createSelectFork(rpc);
        address coin = vm.envAddress("COIN");
        RouteAdapter a = new RouteAdapter(IPoolManager(MANAGER), IV3Factory(0x1f7d7550B1b028f7571E69A784071F0205FD2EfA), ICurveFactory(0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e), IWETH(0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73));
        Hop[] memory h = new Hop[](1); h[0] = Hop(0, coin, 0, 200, LAUNCH_HOOK); bytes memory inn = abi.encode(h); h[0].to = address(0); bytes memory out = abi.encode(h);
        vm.deal(address(this), 1 ether);
        a.buy{value: 0.01 ether}(coin, 1, block.timestamp, inn);
        uint256 got = IERC20(coin).balanceOf(address(this));
        assertGt(got, 0);
        IERC20(coin).approve(address(a), got);
        uint256 before = address(this).balance;
        a.sell(coin, got, 1, block.timestamp, out);
        uint256 back = address(this).balance - before;
        console.log("0.01 ETH came back as", back);
        assertGt(back, 0.006 ether);
        assertEq(address(a).balance, 0);
        assertEq(IERC20(coin).balanceOf(address(a)), 0);
    }
}
