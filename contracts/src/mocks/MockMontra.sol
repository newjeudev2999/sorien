// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {PoolKey, IMontraRouter} from "../MontraAdapter.sol";

/// @dev TESTS ONLY. One contract playing Montra's registry, hook and router, with constant-product pools.
contract MockMontra {
    struct Pool { uint256 hype; uint256 coin; address token; }
    mapping(bytes32 => Pool) public pools;

    function get(bytes32 key) external view returns (address) { return key == "router" ? address(this) : address(0); }
    function isKnownHook(address h) external view returns (bool) { return h == address(this); }
    function poolKey(bytes32 id) public view returns (PoolKey memory) {
        return PoolKey(address(0), pools[id].token, 0x800000, 200, address(this));
    }

    function launch(string calldata symbol) external payable returns (MockCoin t) {
        bytes32 id = keccak256(abi.encode(symbol, block.number, msg.sender));
        t = new MockCoin(symbol, id);
        pools[id] = Pool(msg.value, 1e27, address(t));
    }

    function quote(address token, bool buy, uint256 amountIn) public view returns (uint256) {
        Pool memory p = pools[MockCoin(token).poolId()];
        uint256 x = (amountIn * 99) / 100;
        return buy ? (p.coin * x) / (p.hype + x) : (p.hype * x) / (p.coin + x);
    }

    function quoteExactIn(PoolKey calldata key, bool buy, uint128 amountIn) external view returns (uint256) { return quote(key.currency1, buy, amountIn); }

    function swapExactIn(IMontraRouter.ExactIn calldata s) external payable returns (uint256 out) {
        require(block.timestamp <= s.deadline, "Expired");
        out = quote(s.key.currency1, s.zeroForOne, s.amountIn);
        require(out >= s.minAmountOut, "TooLittleReceived");
        Pool storage p = pools[MockCoin(s.key.currency1).poolId()];
        if (s.zeroForOne) {
            require(msg.value == s.amountIn, "value");
            p.hype += s.amountIn; p.coin -= out;
            ERC20(s.key.currency1).transfer(s.recipient, out);
        } else {
            ERC20(s.key.currency1).transferFrom(msg.sender, address(this), s.amountIn);
            p.coin += s.amountIn; p.hype -= out;
            (bool ok,) = s.recipient.call{value: out}("");
            require(ok, "send");
        }
    }
}

contract MockCoin is ERC20 {
    bytes32 public poolId;
    address public hook;
    constructor(string memory s, bytes32 id) ERC20(s, s) { poolId = id; hook = msg.sender; _mint(msg.sender, 1e27); }
}
