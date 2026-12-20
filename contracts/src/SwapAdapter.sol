// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256);
    function sync(address currency) external;
    function settle() external payable returns (uint256);
    function take(address currency, address to, uint256 amount) external;
    function extsload(bytes32 slot) external view returns (bytes32);
}

/// @title SwapAdapter
/// @notice Swaps ETH for a coin and back through Uniswap v4 pools. Holds nothing between calls.
/// @dev    A coin launched through the launchpad needs no setup: its pool is found from the coin's address
///         alone, so a look-alike token cannot borrow a real coin's pool. Any other coin trades only after
///         the owner points it at a pool. The route never decides the price a trader accepts: the vault
///         checks what came back against the trader's own minimum.
contract SwapAdapter is Ownable2Step {
    using SafeERC20 for IERC20;

    uint160 private constant MIN_PRICE = 4295128740; // one above the lowest price a pool can reach
    uint160 private constant MAX_PRICE = 1461446703485210103287273052203988822378723970341; // one below the highest
    uint256 private constant POOLS_SLOT = 6;

    IPoolManager public immutable manager;
    address public immutable launchHook;
    mapping(address token => PoolKey) public routes;

    event RouteSet(address indexed token, uint24 fee, int24 tickSpacing, address hooks);

    error NoPool(address token);
    error OnlyManager();
    error Expired();
    error TooLittle(uint256 got, uint256 min);
    error BadSwap();
    error SendFailed();
    error Quote(uint256 out);

    constructor(IPoolManager manager_, address launchHook_, address owner_) Ownable(owner_) {
        require(address(manager_).code.length != 0, "manager");
        manager = manager_;
        launchHook = launchHook_;
    }

    receive() external payable {}

    /// @notice Points a coin with no launchpad pool at an ETH pool. A launchpad pool always wins if one exists.
    function setRoute(address token, uint24 fee, int24 tickSpacing, address hooks) external onlyOwner {
        PoolKey memory key = PoolKey(address(0), token, fee, tickSpacing, hooks);
        if (!_live(key)) revert NoPool(token);
        routes[token] = key;
        emit RouteSet(token, fee, tickSpacing, hooks);
    }

    /// @notice The pool a coin trades in.
    function keyOf(address token) public view returns (PoolKey memory key) {
        key = PoolKey(address(0), token, 0, 200, launchHook);
        if (_live(key)) return key;
        key = routes[token];
        if (key.currency1 != token || token == address(0) || !_live(key)) revert NoPool(token);
    }

    /// @notice Spends all the ETH sent with the call. Coins go to the caller.
    function buy(address token, uint256 minOut, uint256 deadline) external payable {
        if (block.timestamp > deadline) revert Expired();
        uint256 out = abi.decode(manager.unlock(abi.encode(msg.sender, keyOf(token), true, msg.value)), (uint256));
        if (out < minOut) revert TooLittle(out, minOut);
        _sweep(address(0), msg.sender);
    }

    /// @notice Sells `amount` of `token`, which the caller has approved. ETH goes to the caller.
    function sell(address token, uint256 amount, uint256 minOut, uint256 deadline) external {
        if (block.timestamp > deadline) revert Expired();
        PoolKey memory key = keyOf(token);
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        uint256 out = abi.decode(manager.unlock(abi.encode(msg.sender, key, false, amount)), (uint256));
        if (out < minOut) revert TooLittle(out, minOut);
        _sweep(token, msg.sender);
    }

    /// @notice What a swap would pay right now. Meant to be called without sending a transaction: the swap is
    ///         run inside the pool manager and then undone, and the answer is read back from the undo.
    function quote(address token, bool buying, uint256 amountIn) external returns (uint256 out) {
        try manager.unlock(abi.encode(address(0), keyOf(token), buying, amountIn)) {
            revert BadSwap();
        } catch (bytes memory r) {
            if (r.length != 36 || bytes4(r) != Quote.selector) revert BadSwap();
            assembly ("memory-safe") {
                out := mload(add(r, 36))
            }
        }
    }

    /// @dev Called back by the pool manager inside `unlock`: swap, pay what is owed, take what is due.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert OnlyManager();
        (address to, PoolKey memory key, bool buying, uint256 amountIn) = abi.decode(data, (address, PoolKey, bool, uint256));
        if (amountIn > uint256(type(int256).max)) revert BadSwap();
        int256 delta = manager.swap(key, SwapParams(buying, -int256(amountIn), buying ? MIN_PRICE : MAX_PRICE), "");
        int256 eth = int256(int128(delta >> 128)); // negative is owed to the pool, positive is due to us
        int256 coin = int256(int128(delta));
        uint256 out;
        if (to == address(0)) {
            if (buying ? (eth > 0 || coin <= 0) : (coin > 0 || eth <= 0)) revert BadSwap();
            revert Quote(uint256(buying ? coin : eth));
        }
        if (buying) {
            if (eth > 0 || coin <= 0 || uint256(-eth) > amountIn) revert BadSwap();
            manager.settle{value: uint256(-eth)}();
            out = uint256(coin);
            manager.take(key.currency1, to, out);
        } else {
            if (coin > 0 || eth <= 0 || uint256(-coin) > amountIn) revert BadSwap();
            manager.sync(key.currency1);
            IERC20(key.currency1).safeTransfer(address(manager), uint256(-coin));
            manager.settle();
            out = uint256(eth);
            manager.take(address(0), to, out);
        }
        return abi.encode(out);
    }

    function _live(PoolKey memory key) private view returns (bool) {
        bytes32 slot = keccak256(abi.encode(keccak256(abi.encode(key)), POOLS_SLOT));
        return uint160(uint256(manager.extsload(slot))) != 0; // a pool with a price has been opened
    }

    /// @dev Hands back anything a pool did not use.
    function _sweep(address currency, address to) private {
        if (currency == address(0)) {
            uint256 left = address(this).balance;
            if (left == 0) return;
            (bool ok,) = to.call{value: left}("");
            if (!ok) revert SendFailed();
        } else {
            uint256 left = IERC20(currency).balanceOf(address(this));
            if (left != 0) IERC20(currency).safeTransfer(to, left);
        }
    }
}
