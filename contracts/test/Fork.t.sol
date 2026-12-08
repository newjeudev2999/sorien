// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MontraAdapter, IMontraRegistry} from "../src/MontraAdapter.sol";

/// Trades through the real Montra contracts on a copy of Elysium. Skipped without ELYSIUM_RPC.
/// COIN must be a live Montra coin paired with HYPE.
contract ForkTest is Test {
    receive() external payable {}

    function test_realMontraBuyAndSell() public {
        string memory rpc = vm.envOr("ELYSIUM_RPC", string(""));
        if (bytes(rpc).length == 0) return vm.skip(true);
        vm.createSelectFork(rpc);
        address coin = vm.envAddress("COIN");
        MontraAdapter a = new MontraAdapter(IMontraRegistry(0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7));
        vm.deal(address(this), 1 ether);
        a.buy{value: 0.1 ether}(coin, 1, block.timestamp);
        uint256 got = IERC20(coin).balanceOf(address(this));
        assertGt(got, 0);
        IERC20(coin).approve(address(a), got);
        uint256 before = address(this).balance;
        a.sell(coin, got, 1, block.timestamp);
        uint256 back = address(this).balance - before;
        console.log("0.1 HYPE came back as", back);
        assertGt(back, 0.07 ether);
        assertEq(address(a).balance, 0);
        assertEq(IERC20(coin).balanceOf(address(a)), 0);
    }
}
