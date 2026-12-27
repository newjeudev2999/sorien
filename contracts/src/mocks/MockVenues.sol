// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MockCoin} from "./MockPools.sol";
import {ICurveFactory} from "../RouteAdapter.sol";

/// @dev TESTS ONLY. Wrapped ETH, a v3 factory with constant-product pools, and a launch factory with one kind of curve.
contract MockWETH is ERC20("Wrapped", "WETH") {
    function deposit() external payable { _mint(msg.sender, msg.value); }
    function withdraw(uint256 a) external { _burn(msg.sender, a); (bool ok,) = msg.sender.call{value: a}(""); require(ok); }
}

interface IV3Callback { function uniswapV3SwapCallback(int256, int256, bytes calldata) external; }

contract MockV3Pool {
    ERC20 public immutable a; ERC20 public immutable b;
    uint256 public stopAt = type(uint256).max; // a pool that runs dry takes only this much
    constructor(ERC20 x, ERC20 y) { (a, b) = address(x) < address(y) ? (x, y) : (y, x); }
    function runDry(uint256 n) external { stopAt = n; }
    function liquidity() external pure returns (uint128) { return 1; }
    function swap(address to, bool aIn, int256 amount, uint160, bytes calldata data) external returns (int256, int256) {
        (ERC20 i, ERC20 o) = aIn ? (a, b) : (b, a);
        uint256 inn = uint256(amount) > stopAt ? stopAt : uint256(amount); uint256 x = i.balanceOf(address(this)); uint256 n = (inn * 99) / 100;
        uint256 out = (o.balanceOf(address(this)) * n) / (x + n);
        o.transfer(to, out);
        (int256 da, int256 db) = aIn ? (int256(inn), -int256(out)) : (-int256(out), int256(inn));
        IV3Callback(msg.sender).uniswapV3SwapCallback(da, db, data);
        require(i.balanceOf(address(this)) >= x + inn, "IIA");
        return (da, db);
    }
}

contract MockV3Factory {
    mapping(address => mapping(address => mapping(uint24 => address))) public getPool;
    function open(ERC20 x, ERC20 y, uint24 fee) external returns (MockV3Pool p) {
        p = new MockV3Pool(x, y); getPool[address(x)][address(y)][fee] = getPool[address(y)][address(x)][fee] = address(p);
    }
}

contract MockCurve {
    ERC20 public token; address public pair; uint256 public quote;
    constructor(ERC20 t, address p) payable { token = t; pair = p; quote = 1 ether; }
    function buy(uint256 q, uint256, address to) external payable returns (uint256 out) {
        if (pair == address(0)) require(msg.value == q, "value"); else ERC20(pair).transferFrom(msg.sender, address(this), q);
        uint256 n = (q * 99) / 100; out = (token.balanceOf(address(this)) * n) / (quote + n); quote += q; token.transfer(to, out);
    }
    function sell(uint256 t, uint256, address to) external returns (uint256 out) {
        uint256 had = token.balanceOf(address(this)); token.transferFrom(msg.sender, address(this), t);
        uint256 n = (t * 99) / 100; out = (quote * n) / (had + n); quote -= out;
        if (pair == address(0)) { (bool ok,) = to.call{value: out}(""); require(ok); } else ERC20(pair).transfer(to, out);
    }
}

contract MockCurves {
    mapping(address => ICurveFactory.Launch) private at;
    function launch(string calldata s, address pair) external payable returns (MockCoin t, MockCurve c) {
        t = new MockCoin(s); c = new MockCurve{value: msg.value}(t, pair); t.transfer(address(c), 1e27);
        ICurveFactory.Launch storage l = at[address(t)]; (l.token, l.curve, l.pairToken, l.exists) = (address(t), address(c), pair, true);
    }
    function getLaunchedToken(address t) external view returns (ICurveFactory.Launch memory) { return at[t]; }
}
