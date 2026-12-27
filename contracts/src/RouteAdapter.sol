// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager, PoolKey, SwapParams} from "./SwapAdapter.sol";

interface IWETH {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
}

interface IV3Factory {
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

interface IV3Pool {
    function swap(address to, bool zeroForOne, int256 amount, uint160 limit, bytes calldata data) external returns (int256, int256);
}

interface ICurve {
    function token() external view returns (address);
    function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) external payable returns (uint256);
    function sell(uint256 tokensIn, uint256 minQuoteOut, address recipient) external returns (uint256);
}

interface ICurveFactory {
    struct Launch {
        address token;
        address curve;
        address deployer;
        address creatorFeeRecipient;
        address pairToken;
        uint256 graduationThreshold;
        uint24 poolFee;
        int24 tickSpacing;
        uint16 creatorTaxBps;
        bool buybackEnabled;
        uint8 phase;
        uint256 sweptQuote;
        uint256 sweptTokens;
        uint256 sweptAt;
        bool exists;
    }

    function getLaunchedToken(address token) external view returns (Launch memory);
}

/// One step of a trade. Native ETH is the zero address.
struct Hop {
    uint8 venue; // 0: Uniswap v4 pool, 1: Uniswap v3 pool, 2: launch curve
    address to; // what this step pays out
    uint24 fee; // v3 and v4
    int24 tickSpacing; // v4
    address hooks; // v4
}

/// @title RouteAdapter
/// @notice Trades ETH for a coin and back along a route the trader picks: straight through one pool, or through
///         another asset when the coin isn't paired with ETH.
/// @dev    No owner, no settings, and nothing kept between calls. The route is part of what the trader's proof
///         signs, so whoever sends the trade cannot change it. A route is never trusted for the price: the vault
///         measures what came back and checks it against the trader's own minimum. Only four contracts are ever
///         traded with: the pool manager, pools the v3 factory knows, curves the launch factory knows, and WETH.
contract RouteAdapter {
    using SafeERC20 for IERC20;

    uint160 private constant MIN_PRICE = 4295128740; // one above the lowest price a pool can reach
    uint160 private constant MAX_PRICE = 1461446703485210103287273052203988822378723970341; // one below the highest
    uint256 private constant MAX_HOPS = 4;

    IPoolManager public immutable manager;
    IV3Factory public immutable v3;
    ICurveFactory public immutable curves;
    IWETH public immutable weth;

    /// @dev Set only while a v3 pool is being traded with, so nobody else can ask to be paid.
    address private paying;
    bool private entered;

    error OnlyManager();
    error OnlyPool();
    error Expired();
    error BadRoute();
    error NoPool();
    error PartialFill();
    error TooLittle(uint256 got, uint256 min);
    error SendFailed();
    error Reentered();

    constructor(IPoolManager manager_, IV3Factory v3_, ICurveFactory curves_, IWETH weth_) {
        require(address(manager_).code.length != 0 && address(v3_).code.length != 0 && address(curves_).code.length != 0 && address(weth_).code.length != 0, "code");
        manager = manager_;
        v3 = v3_;
        curves = curves_;
        weth = weth_;
    }

    receive() external payable {}

    modifier once() {
        if (entered) revert Reentered();
        entered = true;
        _;
        entered = false;
    }

    /// @notice Spends all the ETH sent with the call. Coins go to the caller.
    function buy(address token, uint256 minOut, uint256 deadline, bytes calldata route) external payable once {
        if (block.timestamp > deadline) revert Expired();
        if (token == address(0)) revert BadRoute();
        uint256 out = _run(address(0), token, msg.value, route);
        if (out < minOut) revert TooLittle(out, minOut);
        IERC20(token).safeTransfer(msg.sender, out);
    }

    /// @notice Sells `amount` of `token`, which the caller has approved. ETH goes to the caller.
    function sell(address token, uint256 amount, uint256 minOut, uint256 deadline, bytes calldata route) external once {
        if (block.timestamp > deadline) revert Expired();
        if (token == address(0)) revert BadRoute();
        uint256 before = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        uint256 out = _run(token, address(0), IERC20(token).balanceOf(address(this)) - before, route);
        if (out < minOut) revert TooLittle(out, minOut);
        (bool ok,) = msg.sender.call{value: out}("");
        if (!ok) revert SendFailed();
    }

    /// @dev Every step spends exactly what the one before it paid, and is measured by what really arrived.
    function _run(address from, address end, uint256 amount, bytes calldata route) private returns (uint256) {
        Hop[] memory hops = abi.decode(route, (Hop[]));
        if (hops.length == 0 || hops.length > MAX_HOPS || hops[hops.length - 1].to != end) revert BadRoute();
        for (uint256 i; i < hops.length; ++i) {
            Hop memory h = hops[i];
            if (h.to == from || amount == 0 || amount > uint256(type(int256).max)) revert BadRoute();
            uint256 had = _held(h.to);
            uint256 left = _held(from) - amount;
            if (h.venue == 0) _v4(from, h, amount);
            else if (h.venue == 1) _v3(from, h, amount);
            else if (h.venue == 2) _curve(from, h.to, amount);
            else revert BadRoute();
            if (_held(from) != left) revert PartialFill(); // a pool that ran dry would leave some behind
            amount = _held(h.to) - had;
            from = h.to;
        }
        return amount;
    }

    function _held(address c) private view returns (uint256) {
        return c == address(0) ? address(this).balance : IERC20(c).balanceOf(address(this));
    }

    // ---------- v4 ----------

    function _v4(address from, Hop memory h, uint256 amount) private {
        bool zeroForOne = from < h.to;
        PoolKey memory key = zeroForOne
            ? PoolKey(from, h.to, h.fee, h.tickSpacing, h.hooks)
            : PoolKey(h.to, from, h.fee, h.tickSpacing, h.hooks);
        manager.unlock(abi.encode(key, zeroForOne, amount));
    }

    /// @dev Called back by the pool manager inside `unlock`: swap, pay what is owed, take what is due.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(manager)) revert OnlyManager();
        (PoolKey memory key, bool zeroForOne, uint256 amount) = abi.decode(data, (PoolKey, bool, uint256));
        int256 delta = manager.swap(key, SwapParams(zeroForOne, -int256(amount), zeroForOne ? MIN_PRICE : MAX_PRICE), "");
        int256 d0 = int256(int128(delta >> 128)); // negative is owed to the pool, positive is due to us
        int256 d1 = int256(int128(delta));
        (int256 owed, int256 due) = zeroForOne ? (d0, d1) : (d1, d0);
        if (due <= 0 || owed != -int256(amount)) revert PartialFill();
        (address pay, address take) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        if (pay == address(0)) {
            manager.settle{value: amount}();
        } else {
            manager.sync(pay);
            IERC20(pay).safeTransfer(address(manager), amount);
            manager.settle();
        }
        manager.take(take, address(this), uint256(due));
        return "";
    }

    // ---------- v3, which knows ETH only as WETH ----------

    function _v3(address from, Hop memory h, uint256 amount) private {
        address a = from;
        address b = h.to;
        if (a == address(0)) {
            weth.deposit{value: amount}();
            a = address(weth);
        } else if (b == address(0)) {
            b = address(weth);
        }
        address pool = v3.getPool(a, b, h.fee);
        if (pool == address(0)) revert NoPool();
        bool zeroForOne = a < b;
        paying = pool;
        (int256 d0, int256 d1) = IV3Pool(pool).swap(address(this), zeroForOne, int256(amount), zeroForOne ? MIN_PRICE : MAX_PRICE, abi.encode(a));
        paying = address(0);
        (int256 owed, int256 due) = zeroForOne ? (d0, d1) : (d1, d0);
        if (owed != int256(amount) || due >= 0) revert PartialFill();
        if (h.to == address(0)) weth.withdraw(uint256(-due));
    }

    function uniswapV3SwapCallback(int256 d0, int256 d1, bytes calldata data) external {
        if (msg.sender != paying || msg.sender == address(0)) revert OnlyPool();
        IERC20(abi.decode(data, (address))).safeTransfer(msg.sender, uint256(d0 > 0 ? d0 : d1));
    }

    // ---------- coins still on their launch curve ----------

    function _curve(address from, address to, uint256 amount) private {
        ICurveFactory.Launch memory l = curves.getLaunchedToken(to);
        if (l.exists && l.token == to && l.pairToken == from && to != address(0)) {
            if (from != address(0)) IERC20(from).forceApprove(l.curve, amount);
            ICurve(l.curve).buy{value: from == address(0) ? amount : 0}(amount, 0, address(this));
            if (from != address(0)) IERC20(from).forceApprove(l.curve, 0);
            return;
        }
        l = curves.getLaunchedToken(from);
        if (!l.exists || l.token != from || l.pairToken != to || from == address(0)) revert NoPool();
        IERC20(from).forceApprove(l.curve, amount);
        ICurve(l.curve).sell(amount, 0, address(this));
        IERC20(from).forceApprove(l.curve, 0);
    }
}
