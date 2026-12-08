// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

interface IMontraRegistry {
    function get(bytes32 key) external view returns (address);
    function isKnownHook(address hook) external view returns (bool);
}

interface IMontraToken {
    function poolId() external view returns (bytes32);
    function hook() external view returns (address);
}

interface IMontraHook {
    function poolKey(bytes32 poolId) external view returns (PoolKey memory);
}

interface IMontraRouter {
    struct ExactIn {
        PoolKey key;
        bool zeroForOne;
        uint128 amountIn;
        uint128 minAmountOut;
        address recipient;
        uint256 deadline;
    }

    function swapExactIn(ExactIn calldata s) external payable returns (uint256 amountOut);
}

/// @title MontraAdapter
/// @notice Swaps HYPE for any Montra coin paired with HYPE, and back. Holds nothing between calls.
/// @dev    A coin is accepted only if a hook the Montra registry knows holds a pool for that exact coin,
///         so a fake token that copies a real coin's getters is refused.
contract MontraAdapter {
    using SafeERC20 for IERC20;

    IMontraRegistry public immutable registry;
    IMontraRouter public immutable router;

    error NotMontraCoin(address token);

    constructor(IMontraRegistry registry_) {
        registry = registry_;
        router = IMontraRouter(registry_.get("router"));
        require(address(router).code.length != 0, "router");
    }

    receive() external payable {}

    function keyOf(address token) public view returns (PoolKey memory key) {
        if (token.code.length == 0) revert NotMontraCoin(token);
        address hook = IMontraToken(token).hook();
        if (!registry.isKnownHook(hook)) revert NotMontraCoin(token);
        key = IMontraHook(hook).poolKey(IMontraToken(token).poolId());
        if (key.currency0 != address(0) || key.currency1 != token || key.hooks != hook) revert NotMontraCoin(token);
    }

    /// @notice Spends all the HYPE sent with the call. Coins go to the caller.
    function buy(address token, uint256 minOut, uint256 deadline) external payable {
        router.swapExactIn{value: msg.value}(
            IMontraRouter.ExactIn(keyOf(token), true, _u128(msg.value), _u128(minOut), msg.sender, deadline)
        );
    }

    /// @notice Sells `amount` of `token`, which the caller has approved. HYPE goes to the caller.
    function sell(address token, uint256 amount, uint256 minOut, uint256 deadline) external {
        PoolKey memory key = keyOf(token);
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        IERC20(token).forceApprove(address(router), amount);
        router.swapExactIn(IMontraRouter.ExactIn(key, false, _u128(amount), _u128(minOut), msg.sender, deadline));
    }

    function _u128(uint256 x) private pure returns (uint128) {
        require(x <= type(uint128).max, "u128");
        return uint128(x);
    }
}
