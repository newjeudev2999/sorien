// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {PoolKey, SwapParams} from "../SwapAdapter.sol";

interface IUnlock {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

/// @dev TESTS ONLY. Plays the pool manager and the launchpad hook, with constant-product pools and a 1% fee.
///      It keeps the same books a real pool manager does: whatever a swap leaves owed must be settled, and
///      whatever it leaves due must be taken, before `unlock` returns.
contract MockPools {
    struct Pool { uint256 eth; uint256 coin; }
    mapping(address token => Pool) public pools;
    mapping(bytes32 slot => bool) private live;
    bool private open;
    int256 private owedEth; // what the caller still owes (positive) or is due (negative)
    int256 private owedCoin;
    address private coinInPlay;
    uint256 private synced;

    function launch(string calldata symbol) external payable returns (MockCoin t) {
        t = new MockCoin(symbol);
        pools[address(t)] = Pool(msg.value, 1e27);
        live[_slot(PoolKey(address(0), address(t), 0, 200, address(this)))] = true;
    }

    function _slot(PoolKey memory key) private pure returns (bytes32) { return keccak256(abi.encode(keccak256(abi.encode(key)), uint256(6))); }
    function extsload(bytes32 slot) external view returns (bytes32) { return live[slot] ? bytes32(uint256(1) << 96) : bytes32(0); }

    function quote(address token, bool buy, uint256 amountIn) public view returns (uint256) {
        Pool memory p = pools[token];
        uint256 x = (amountIn * 99) / 100;
        return buy ? (p.coin * x) / (p.eth + x) : (p.eth * x) / (p.coin + x);
    }

    /// @dev A plain trade from a wallet, for moving the price in demos.
    function trade(address token, bool buy, uint256 amountIn) external payable returns (uint256 out) {
        out = quote(token, buy, amountIn);
        Pool storage p = pools[token];
        if (buy) {
            require(msg.value == amountIn, "value");
            p.eth += amountIn; p.coin -= out;
            ERC20(token).transfer(msg.sender, out);
        } else {
            ERC20(token).transferFrom(msg.sender, address(this), amountIn);
            p.coin += amountIn; p.eth -= out;
            (bool ok,) = msg.sender.call{value: out}("");
            require(ok, "send");
        }
    }

    function unlock(bytes calldata data) external returns (bytes memory res) {
        require(!open, "AlreadyUnlocked");
        open = true;
        res = IUnlock(msg.sender).unlockCallback(data);
        require(owedEth == 0 && owedCoin == 0, "CurrencyNotSettled");
        open = false; coinInPlay = address(0);
    }

    function swap(PoolKey memory key, SwapParams memory s, bytes calldata) external returns (int256) {
        require(open, "ManagerLocked");
        require(key.currency0 == address(0) && key.hooks == address(this) && live[_slot(key)], "PoolNotInitialized");
        require(s.amountSpecified < 0, "exact in only");
        uint256 amountIn = uint256(-s.amountSpecified);
        address token = key.currency1;
        uint256 out = quote(token, s.zeroForOne, amountIn);
        Pool storage p = pools[token];
        coinInPlay = token;
        int256 d0; int256 d1;
        if (s.zeroForOne) { p.eth += amountIn; p.coin -= out; d0 = -int256(amountIn); d1 = int256(out); }
        else { p.coin += amountIn; p.eth -= out; d1 = -int256(amountIn); d0 = int256(out); }
        owedEth -= d0; owedCoin -= d1;
        return int256((uint256(uint128(int128(d0))) << 128) | uint256(uint128(int128(d1))));
    }

    function sync(address currency) external { synced = ERC20(currency).balanceOf(address(this)); }

    function settle() external payable returns (uint256 paid) {
        require(open, "ManagerLocked");
        if (msg.value != 0) { paid = msg.value; owedEth -= int256(paid); }
        else { paid = ERC20(coinInPlay).balanceOf(address(this)) - synced; owedCoin -= int256(paid); }
    }

    function take(address currency, address to, uint256 amount) external {
        require(open, "ManagerLocked");
        if (currency == address(0)) {
            owedEth += int256(amount);
            (bool ok,) = to.call{value: amount}("");
            require(ok, "send");
        } else {
            owedCoin += int256(amount);
            ERC20(currency).transfer(to, amount);
        }
    }
}

contract MockCoin is ERC20 {
    constructor(string memory s) ERC20(s, s) { _mint(msg.sender, 1e27); }
}
