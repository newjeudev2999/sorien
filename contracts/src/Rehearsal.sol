// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IRouted {
    function buy(address token, uint256 minOut, uint256 deadline, bytes calldata route) external payable;
    function sell(address token, uint256 amount, uint256 minOut, uint256 deadline, bytes calldata route) external;
}

/// @notice Never deployed. A read-only call can pretend this code sits at the vault's address, run the real trade
///         with the coins the vault holds, and report what came back. That gives an exact price for any route,
///         taxes included, with no price maths to keep in step.
contract Rehearsal {
    using SafeERC20 for IERC20;

    receive() external payable {}

    function rehearse(IRouted adapter, address token, bool buying, uint256 amount, bytes calldata route) external returns (uint256) {
        if (buying) {
            uint256 had = IERC20(token).balanceOf(address(this));
            adapter.buy{value: amount}(token, 1, block.timestamp, route);
            return IERC20(token).balanceOf(address(this)) - had;
        }
        IERC20(token).forceApprove(address(adapter), amount);
        uint256 before = address(this).balance;
        adapter.sell(token, amount, 1, block.timestamp, route);
        return address(this).balance - before;
    }

    /// @dev Buys and sells straight back, to test both directions against live pools in one call.
    function roundTrip(IRouted adapter, address token, uint256 amount, bytes calldata inn, bytes calldata out) external returns (uint256 coins, uint256 eth) {
        coins = this.rehearse(adapter, token, true, amount, inn);
        eth = this.rehearse(adapter, token, false, coins, out);
    }
}
