// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SorienVault, IVerifier, IAdapter} from "../src/SorienVault.sol";
import {SorienGate, IVaultDeposit} from "../src/SorienGate.sol";
import {IPoolManager} from "../src/SwapAdapter.sol";
import {RouteAdapter, Hop, IV3Factory, ICurveFactory, IWETH} from "../src/RouteAdapter.sol";
import {Rehearsal, IRouted} from "../src/Rehearsal.sol";
import {MockWETH, MockV3Factory, MockV3Pool, MockCurves, MockCurve} from "../src/mocks/MockVenues.sol";
import {MockPools, MockCoin} from "../src/mocks/MockPools.sol";

/// Accepts every proof. These tests cover the contracts' own rules. Real proofs are tested in e2e/run.ts.
contract Yes is IVerifier {
    function verify(bytes calldata, uint256[10] calldata) external pure returns (bool) { return true; }
}
contract No is IVerifier {
    function verify(bytes calldata, uint256[10] calldata) external pure returns (bool) { return false; }
}
contract Refuses { receive() external payable { revert("no"); } function take(SorienVault v, address to) external { v.collect(to); } }
contract GasBomb { receive() external payable { while (true) {} } }
contract FakeCoin is ERC20 {
    constructor(MockCoin real) ERC20(real.name(), real.symbol()) { _mint(msg.sender, 1e27); }
}

contract SorienTest is Test {
    address owner = makeAddr("owner"); address op = makeAddr("op"); address alice = makeAddr("alice"); address relayer = makeAddr("relayer");
    MockPools m; MockCoin cat; RouteAdapter ad; MockWETH weth; MockV3Factory v3; MockCurves curves; SorienVault v; SorienGate g; address H;
    uint256 n = 100;

    function _deploy(IVerifier ver) internal { _deploy(ver, 20 ether); }
    function _deploy(IVerifier ver, uint256 floor) internal {
        uint256[] memory c = new uint256[](3); c[0] = 0.1 ether; c[1] = 0.5 ether; c[2] = 1 ether;
        v = new SorienVault(ver, IAdapter(address(ad)), owner, 20 ether, 5 ether, floor, c);
        g = new SorienGate(IVaultDeposit(address(v)), owner, op);
        vm.startPrank(owner); v.setGate(address(g)); v.configure(5 ether, false, 50, owner, 3); vm.stopPrank();
    }
    function setUp() public {
        m = new MockPools(); vm.deal(address(this), 1000 ether);
        cat = m.launch{value: 100 ether}("CAT");
        weth = new MockWETH(); v3 = new MockV3Factory(); curves = new MockCurves();
        ad = new RouteAdapter(IPoolManager(address(m)), IV3Factory(address(v3)), ICurveFactory(address(curves)), IWETH(address(weth)));
        _deploy(new Yes()); H = v.ETH();
    }
    function _h(uint8 venue, address to, uint24 fee) internal view returns (Hop memory) { return Hop(venue, to, fee, 200, address(m)); }
    function _r(Hop memory a) internal pure returns (bytes memory) { Hop[] memory h = new Hop[](1); h[0] = a; return abi.encode(h); }
    function _r(Hop memory a, Hop memory b) internal pure returns (bytes memory) { Hop[] memory h = new Hop[](2); (h[0], h[1]) = (a, b); return abi.encode(h); }
    function _in(uint256 size) internal {
        uint256 pc = ++n; address b = g.boxAddress(pc, alice); vm.deal(b, size + 0.01 ether);
        vm.prank(op); g.enter(pc, alice, size, 0.01 ether, "");
    }
    function _p() internal returns (SorienVault.Proof memory p) { p.root = v.root(); p.nullifiers = [++n, ++n]; p.commitments = [++n, ++n]; p.proof = hex"01"; }
    function _buy(uint256 a) internal view returns (SorienVault.ExtData memory e) {
        e.token = H; e.amount = a; e.tokenOut = address(cat); e.minOut = 1; e.legPartial = 7; e.deadline = block.timestamp; e.maxFeeBps = 50; e.relayer = relayer; e.relayFee = 0.001 ether; e.route = _r(_h(0, address(cat), 0));
    }
    function _out(uint256 a, address to) internal view returns (SorienVault.ExtData memory e) { e.token = H; e.amount = a; e.recipient = to; e.relayer = relayer; e.relayFee = 0.001 ether; }

    // ---- deposits ----
    function test_depositAddressOnlyFeedsTheVault() public {
        _in(1 ether); assertEq(address(v).balance, 1 ether); assertEq(op.balance, 0.01 ether); assertEq(v.nextIndex(), 1);
    }
    function test_onlyOperatorBringsDepositsIn() public { vm.deal(g.boxAddress(1, alice), 2 ether); vm.expectRevert(SorienGate.OnlyOperator.selector); g.enter(1, alice, 1 ether, 0, ""); }
    function test_operatorCannotOvercharge() public { vm.deal(g.boxAddress(1, alice), 2 ether); vm.prank(op); vm.expectRevert(SorienGate.FeeTooHigh.selector); g.enter(1, alice, 1 ether, 0.021 ether, ""); }
    function test_refundOnlyToRefundWallet() public {
        vm.deal(g.boxAddress(1, alice), 3 ether);
        vm.prank(op); vm.expectRevert(SorienGate.OnlyRefundWallet.selector); g.refund(1, alice);
        vm.prank(alice); g.refund(1, alice); assertEq(alice.balance, 3 ether);
    }
    function test_refundWorksWhilePaused() public {
        vm.prank(owner); v.configure(5 ether, true, 50, owner, 3);
        vm.deal(g.boxAddress(1, alice), 1 ether); vm.prank(alice); g.refund(1, alice); assertEq(alice.balance, 1 ether);
    }
    function test_addressCanReceiveAgainAfterUse() public { _in(1 ether); address b = g.boxAddress(n, alice); (bool ok,) = b.call{value: 1 ether}(""); assertTrue(ok); }
    function test_oddAmountsRefused() public { vm.deal(g.boxAddress(1, alice), 2 ether); vm.prank(op); vm.expectRevert(SorienVault.BadAmount.selector); g.enter(1, alice, 0.7 ether, 0, ""); }
    function test_nobodyDepositsAroundTheGate() public { vm.expectRevert(SorienVault.OnlyGate.selector); v.deposit{value: 1 ether}(1, ""); }

    // ---- caps ----
    function test_capHolds() public {
        for (uint256 i; i < 5; ++i) _in(1 ether);
        vm.deal(g.boxAddress(1, alice), 1 ether); vm.prank(op); vm.expectRevert(SorienVault.OverCap.selector); g.enter(1, alice, 0.1 ether, 0, "");
    }
    function test_capCountsCoinsHeldAndFreesOnLosses() public {
        for (uint256 i; i < 5; ++i) _in(1 ether);
        v.transact(_p(), _buy(4 ether)); // coins still count
        assertApproxEqAbs(v.exposure(), 5 ether, 0.01 ether);
        vm.deal(g.boxAddress(1, alice), 1 ether); vm.prank(op); vm.expectRevert(SorienVault.OverCap.selector); g.enter(1, alice, 0.1 ether, 0, "");
        SorienVault.ExtData memory e = _buy(0); e.token = address(cat); e.tokenOut = H; e.route = _r(_h(0, address(0), 0)); e.amount = cat.balanceOf(address(v));
        v.transact(_p(), e);
        assertEq(v.totalInvested(), 0); assertEq(v.exposure(), address(v).balance);
    }
    function test_ownerCannotPassHardCap() public { vm.prank(owner); vm.expectRevert(SorienVault.OverCap.selector); v.configure(21 ether, false, 50, owner, 3); }
    function test_feeHasACeiling() public { vm.prank(owner); vm.expectRevert(SorienVault.BadExtData.selector); v.configure(5 ether, false, 101, owner, 3); }
    function test_gateIsFinal() public { vm.prank(owner); vm.expectRevert(SorienVault.BadExtData.selector); v.setGate(alice); }

    // ---- trading ----
    function test_buyAndSell() public {
        _in(1 ether); v.transact(_p(), _buy(0.5 ether));
        uint256 c = cat.balanceOf(address(v)); assertGt(c, 0);
        assertEq(relayer.balance, 0.001 ether); assertEq(owner.balance, 0.0025 ether); assertEq(cat.balanceOf(address(ad)), 0);
        SorienVault.ExtData memory e = _buy(0); e.token = address(cat); e.tokenOut = H; e.route = _r(_h(0, address(0), 0)); e.amount = c;
        v.transact(_p(), e); assertEq(cat.balanceOf(address(v)), 0); assertEq(relayer.balance, 0.002 ether); assertEq(address(ad).balance, 0);
    }
    function test_fakeCoinRefused() public {
        _in(1 ether); FakeCoin f = new FakeCoin(cat); SorienVault.ExtData memory e = _buy(0.5 ether); e.tokenOut = address(f);
        SorienVault.Proof memory p = _p(); vm.expectRevert(RouteAdapter.BadRoute.selector); v.transact(p, e); // the route pays out the real coin
        e.route = _r(_h(0, address(f), 0)); vm.expectRevert(); v.transact(p, e);
    }
    function test_minOutIsAfterFees() public {
        _in(1 ether); v.transact(_p(), _buy(0.5 ether)); uint256 c = cat.balanceOf(address(v));
        uint256 gross = m.quote(address(cat), false, c);
        SorienVault.ExtData memory e = _buy(0); e.token = address(cat); e.tokenOut = H; e.route = _r(_h(0, address(0), 0)); e.amount = c; e.minOut = gross;
        SorienVault.Proof memory p = _p(); vm.expectRevert(); v.transact(p, e);
        e.minOut = gross - (gross * 50) / 10_000 - 0.001 ether; v.transact(p, e);
    }
    function test_feeCannotRiseAfterSigning() public { _in(1 ether); vm.prank(owner); v.configure(5 ether, false, 100, owner, 3); SorienVault.Proof memory p = _p(); vm.expectRevert(SorienVault.BadExtData.selector); v.transact(p, _buy(0.5 ether)); }
    function test_staleTradeExpires() public { _in(1 ether); SorienVault.ExtData memory e = _buy(0.5 ether); SorienVault.Proof memory p = _p(); vm.warp(block.timestamp + 1); vm.expectRevert(SorienVault.Expired.selector); v.transact(p, e); }
    function test_tradeCannotAlsoWithdraw() public { _in(1 ether); SorienVault.ExtData memory e = _buy(0.5 ether); e.recipient = alice; SorienVault.Proof memory p = _p(); vm.expectRevert(SorienVault.BadExtData.selector); v.transact(p, e); }
    function test_relayFeeCeiling() public { _in(1 ether); SorienVault.ExtData memory e = _buy(0.5 ether); e.relayFee = 0.021 ether; SorienVault.Proof memory p = _p(); vm.expectRevert(SorienVault.BadAmount.selector); v.transact(p, e); }

    // ---- out ----
    function test_withdrawWorksWhilePausedButTradesStop() public {
        _in(1 ether); vm.prank(owner); v.configure(5 ether, true, 50, owner, 3);
        SorienVault.Proof memory p = _p(); vm.expectRevert(SorienVault.Paused.selector); v.transact(p, _buy(0.5 ether));
        v.transact(p, _out(0.5 ether, alice)); assertEq(alice.balance, 0.5 ether);
    }
    function test_doubleSpend() public { _in(1 ether); SorienVault.Proof memory p = _p(); v.transact(p, _out(0.1 ether, alice)); vm.expectRevert(SorienVault.Spent.selector); v.transact(p, _out(0.1 ether, alice)); }
    function test_unknownRoot() public { _in(1 ether); SorienVault.Proof memory p = _p(); p.root = 5; vm.expectRevert(SorienVault.UnknownRoot.selector); v.transact(p, _out(0.1 ether, alice)); }
    function test_badProof() public { _deploy(new No()); SorienVault.Proof memory p = _p(); vm.expectRevert(SorienVault.InvalidProof.selector); v.transact(p, _out(0.1 ether, alice)); }
    function test_sameNoteTwiceInOneProof() public { _in(1 ether); SorienVault.Proof memory p = _p(); p.nullifiers[1] = p.nullifiers[0]; vm.expectRevert(SorienVault.Spent.selector); v.transact(p, _out(0.1 ether, alice)); }
    function test_checkInWorksOnceAndOnlyForThatWithdrawal() public {
        _in(1 ether); SorienVault.Proof memory p = _p(); SorienVault.ExtData memory e = _out(0.1 ether, alice); p.proof = "";
        vm.expectRevert(SorienVault.InvalidProof.selector); v.transact(p, e);
        uint256 h = uint256(keccak256(abi.encode(block.chainid, address(v), e))) % v.FIELD();
        uint256[10] memory pub = [p.root, v.FIELD() - 0.101 ether, uint256(uint160(H)), h, p.nullifiers[0], p.nullifiers[1], p.commitments[0], p.commitments[1], 0, 0];
        v.checkIn(pub, hex"01");
        SorienVault.ExtData memory f = _out(0.1 ether, relayer); vm.expectRevert(SorienVault.InvalidProof.selector); v.transact(p, f);
        v.transact(p, e); assertEq(alice.balance, 0.1 ether); assertFalse(v.checkedIn(keccak256(abi.encode(pub))));
    }
    function test_badProofCannotCheckIn() public { _deploy(new No()); uint256[10] memory pub; vm.expectRevert(SorienVault.InvalidProof.selector); v.checkIn(pub, hex"01"); }
    function test_oldRootStaysValid() public { _in(1 ether); SorienVault.Proof memory p = _p(); for (uint256 i; i < 4; ++i) _in(0.1 ether); v.transact(p, _out(0.1 ether, alice)); }

    function _crew(uint256 k) internal returns (SorienVault.Proof[] memory p, SorienVault.ExtData[] memory e) {
        p = new SorienVault.Proof[](k); e = new SorienVault.ExtData[](k);
        for (uint256 i; i < k; ++i) { p[i] = _p(); e[i] = _out(0.5 ether, address(uint160(0x1000 + i))); }
    }
    function test_ferry() public {
        for (uint256 i; i < 3; ++i) _in(1 ether);
        (SorienVault.Proof[] memory p, SorienVault.ExtData[] memory e) = _crew(4); v.ferry(p, e);
        for (uint256 i; i < 4; ++i) assertEq(address(uint160(0x1000 + i)).balance, 0.5 ether);
        assertEq(v.ferries(), 1); assertEq(relayer.balance, 0.004 ether);
    }
    function test_ferryNeedsEnoughPeople() public { _in(1 ether); _in(1 ether); (SorienVault.Proof[] memory p, SorienVault.ExtData[] memory e) = _crew(2); vm.expectRevert(abi.encodeWithSelector(SorienVault.TooFewRiders.selector, 2)); v.ferry(p, e); }
    function test_ferryNeedsEqualSizes() public { for (uint256 i; i < 3; ++i) _in(1 ether); (SorienVault.Proof[] memory p, SorienVault.ExtData[] memory e) = _crew(3); e[1].amount = 0.1 ether; vm.expectRevert(SorienVault.BadExtData.selector); v.ferry(p, e); }
    function test_spentRiderIsLeftBehind() public {
        for (uint256 i; i < 4; ++i) _in(1 ether); (SorienVault.Proof[] memory p, SorienVault.ExtData[] memory e) = _crew(4);
        v.transact(p[1], e[1]); v.ferry(p, e); assertEq(e[1].recipient.balance, 0.5 ether); assertEq(e[3].recipient.balance, 0.5 ether);
    }
    function test_sameRiderTwiceOnlyCountsOnce() public { for (uint256 i; i < 4; ++i) _in(1 ether); (SorienVault.Proof[] memory p, SorienVault.ExtData[] memory e) = _crew(3); p[2] = p[1]; e[2] = e[1]; vm.expectRevert(abi.encodeWithSelector(SorienVault.TooFewRiders.selector, 2)); v.ferry(p, e); }
    function test_badRecipientsCannotSinkTheFerry() public {
        for (uint256 i; i < 4; ++i) _in(1 ether); (SorienVault.Proof[] memory p, SorienVault.ExtData[] memory e) = _crew(4);
        Refuses bad = new Refuses(); e[0].recipient = address(bad); e[1].recipient = address(new GasBomb());
        v.ferry(p, e); assertEq(e[2].recipient.balance, 0.5 ether); assertEq(v.unclaimed(address(bad)), 0.5 ether);
        bad.take(v, alice); assertEq(alice.balance, 0.5 ether); assertEq(v.unclaimed(address(bad)), 0);
    }
    receive() external payable {}

    // ---- speed limit ----
    function test_speedLimitStopsADrain() public {
        _deploy(new Yes(), 1 ether);
        for (uint256 i; i < 5; ++i) _in(1 ether); // a quarter of 5 is 1.25 an hour
        v.transact(_p(), _out(1 ether, alice));
        SorienVault.Proof memory p = _p(); SorienVault.ExtData memory e = _out(1 ether, alice);
        vm.expectRevert(); v.transact(p, e);
        vm.warp(block.timestamp + 1 hours); v.transact(p, e); // refilled
    }
    function test_speedLimitCountsBuysAndSellsGiveItBack() public {
        _deploy(new Yes(), 1 ether);
        for (uint256 i; i < 5; ++i) _in(1 ether);
        v.transact(_p(), _buy(1 ether));
        SorienVault.Proof memory p = _p(); SorienVault.ExtData memory e = _buy(1 ether);
        vm.expectRevert(); v.transact(p, e);
        SorienVault.ExtData memory s = _buy(0); s.token = address(cat); s.tokenOut = H; s.route = _r(_h(0, address(0), 0)); s.amount = cat.balanceOf(address(v)); s.relayFee = 0.001 ether;
        v.transact(_p(), s); // the ETH came back
        v.transact(p, e);
    }
    function test_floorAlwaysLetsSomethingOut() public {
        _deploy(new Yes(), 1 ether);
        _in(1 ether); // a quarter is tiny, the floor still lets a whole withdrawal through
        v.transact(_p(), _out(0.9 ether, alice));
        assertEq(v.flowCap(), 1 ether);
    }
    function test_floorCannotBeZero() public {
        uint256[] memory c = new uint256[](1); c[0] = 1 ether;
        IVerifier y = new Yes();
        vm.expectRevert(SorienVault.BadAmount.selector); new SorienVault(y, IAdapter(address(ad)), owner, 20 ether, 5 ether, 0, c);
    }

    // ---- routes ----
    function test_adapterKeepsNothingAndRefusesStrangers() public {
        vm.expectRevert(RouteAdapter.OnlyManager.selector); ad.unlockCallback("");
        vm.expectRevert(RouteAdapter.OnlyPool.selector); ad.uniswapV3SwapCallback(1, 1, abi.encode(address(weth)));
        bytes memory r = _r(_h(0, address(cat), 0));
        ad.buy{value: 1 ether}(address(cat), 1, block.timestamp, r);
        assertEq(address(ad).balance, 0); assertEq(cat.balanceOf(address(ad)), 0); assertGt(cat.balanceOf(address(this)), 0);
        vm.expectRevert(RouteAdapter.Expired.selector); ad.buy{value: 0}(address(cat), 1, block.timestamp - 1, r);
    }
    /// Buys through the vault along `inn`, sells everything along `out`, and checks nothing is left anywhere it shouldn't be.
    function _there(address coin, bytes memory inn, bytes memory out) internal {
        _in(1 ether);
        SorienVault.ExtData memory e = _buy(0.1 ether); e.tokenOut = coin; e.route = inn; v.transact(_p(), e);
        uint256 c = ERC20(coin).balanceOf(address(v)); assertGt(c, 0); uint256 was = address(v).balance;
        SorienVault.ExtData memory s = _buy(0); s.token = coin; s.tokenOut = H; s.amount = c; s.route = out; v.transact(_p(), s);
        assertGt(address(v).balance - was, 0.07 ether); assertEq(ERC20(coin).balanceOf(address(v)), 0); assertEq(v.totalInvested(), 0);
        assertEq(address(ad).balance, 0); assertEq(ERC20(coin).balanceOf(address(ad)), 0); assertEq(weth.balanceOf(address(ad)), 0);
    }
    function _usd() internal returns (MockCoin usd) {
        usd = new MockCoin("USD"); MockV3Pool p = v3.open(usd, weth, 500); weth.deposit{value: 100 ether}(); weth.transfer(address(p), 100 ether); usd.transfer(address(p), 3e23);
    }
    function test_v3Pool() public { MockCoin usd = _usd(); _there(address(usd), _r(_h(1, address(usd), 500)), _r(_h(1, address(0), 500))); }
    function test_curve() public {
        (MockCoin t,) = curves.launch{value: 5 ether}("EGG", address(0)); _there(address(t), _r(_h(2, address(t), 0)), _r(_h(2, address(0), 0)));
    }
    function test_twoStepsThroughAnotherAsset() public {
        MockCoin usd = _usd(); (MockCoin t, MockCurve c) = curves.launch("PAIR", address(usd)); usd.transfer(address(c), 1e22);
        // The curve counts one unit of quote to start with, so a little USD moves it a long way. What matters is that both steps line up.
        _in(1 ether); SorienVault.ExtData memory e = _buy(0.1 ether); e.tokenOut = address(t); e.route = _r(_h(1, address(usd), 500), _h(2, address(t), 0)); v.transact(_p(), e);
        uint256 got = t.balanceOf(address(v)); assertGt(got, 0);
        SorienVault.ExtData memory s = _buy(0); s.token = address(t); s.tokenOut = H; s.amount = got; s.route = _r(_h(2, address(usd), 0), _h(1, address(0), 500)); v.transact(_p(), s);
        assertEq(t.balanceOf(address(v)), 0); assertEq(usd.balanceOf(address(ad)), 0); assertEq(address(ad).balance, 0); assertEq(usd.allowance(address(ad), address(c)), 0);
    }
    function test_poolThatRunsDryIsRefused() public {
        MockCoin usd = _usd(); MockV3Pool(v3.getPool(address(usd), address(weth), 500)).runDry(0.05 ether);
        bytes memory r = _r(_h(1, address(usd), 500)); vm.expectRevert(RouteAdapter.PartialFill.selector); ad.buy{value: 0.1 ether}(address(usd), 1, block.timestamp, r);
    }
    function test_badRoutes() public {
        Hop[] memory none = new Hop[](0); Hop[] memory five = new Hop[](5); for (uint256 i; i < 5; ++i) five[i] = _h(0, i % 2 == 0 ? address(cat) : address(0), 0);
        vm.expectRevert(RouteAdapter.BadRoute.selector); ad.buy{value: 1 ether}(address(cat), 1, block.timestamp, abi.encode(none));
        vm.expectRevert(RouteAdapter.BadRoute.selector); ad.buy{value: 1 ether}(address(cat), 1, block.timestamp, abi.encode(five));
        bytes memory r = _r(_h(3, address(cat), 0)); vm.expectRevert(RouteAdapter.BadRoute.selector); ad.buy{value: 1 ether}(address(cat), 1, block.timestamp, r);
        r = _r(_h(1, address(cat), 777)); vm.expectRevert(RouteAdapter.NoPool.selector); ad.buy{value: 1 ether}(address(cat), 1, block.timestamp, r);
        r = _r(_h(2, address(cat), 0)); vm.expectRevert(RouteAdapter.NoPool.selector); ad.buy{value: 1 ether}(address(cat), 1, block.timestamp, r);
    }
    function test_routeOnlyBelongsOnATrade() public {
        _in(1 ether); SorienVault.ExtData memory e = _out(0.5 ether, alice); e.route = hex"01"; SorienVault.Proof memory p = _p(); vm.expectRevert(SorienVault.BadExtData.selector); v.transact(p, e);
    }
    /// The coin of an attacker calls back into everything while the vault is mid-trade.
    function test_hostileCoinGetsNothing() public {
        _in(1 ether); _in(1 ether); Hostile bad = new Hostile(v, ad); MockV3Pool p = v3.open(bad, weth, 10000);
        weth.deposit{value: 1 ether}(); weth.transfer(address(p), 1 ether); bad.mint(address(p), 1e27); bad.arm();
        SorienVault.ExtData memory e = _buy(0.1 ether); e.tokenOut = address(bad); e.route = _r(_h(1, address(bad), 10000)); uint256 was = address(v).balance;
        v.transact(_p(), e); assertEq(bad.wins(), 0); assertGt(bad.tries(), 0); assertEq(address(v).balance, was - 0.101 ether);
    }
    function test_rehearsalMatchesTheRealTrade() public {
        _in(1 ether); bytes memory r = _r(_h(0, address(cat), 0)); uint256 snap = vm.snapshotState();
        bytes memory real = address(v).code; vm.etch(address(v), type(Rehearsal).runtimeCode); uint256 said = Rehearsal(payable(address(v))).rehearse(IRouted(address(ad)), address(cat), true, 0.5 ether - 0.0025 ether, r);
        vm.revertToState(snap); assertEq(address(v).code, real); v.transact(_p(), _buy(0.5 ether)); assertEq(cat.balanceOf(address(v)), said);
    }

    // ---- writing off worthless coins ----
    function test_writeOffFreesTheCapAndMovesNothing() public {
        for (uint256 i; i < 5; ++i) _in(1 ether); v.transact(_p(), _buy(1 ether)); uint256 eth = address(v).balance; uint256 c = cat.balanceOf(address(v));
        vm.expectRevert(); v.writeOff(address(cat));
        vm.prank(owner); v.writeOff(address(cat)); assertEq(v.totalInvested(), 0); assertEq(address(v).balance, eth); assertEq(cat.balanceOf(address(v)), c);
        SorienVault.ExtData memory e = _buy(0); e.token = address(cat); e.tokenOut = H; e.route = _r(_h(0, address(0), 0)); e.amount = c; v.transact(_p(), e); // still sells
        assertEq(cat.balanceOf(address(v)), 0);
    }
}

contract Hostile is ERC20("Bad", "BAD") {
    SorienVault v; RouteAdapter ad; bool on; uint256 public tries; uint256 public wins;
    constructor(SorienVault v_, RouteAdapter a_) { v = v_; ad = a_; }
    function mint(address to, uint256 n) external { _mint(to, n); }
    function arm() external { on = true; }
    receive() external payable {}
    function _update(address f, address t, uint256 n) internal override {
        super._update(f, t, n); if (!on) return; on = false; ++tries;
        SorienVault.Proof memory p; SorienVault.ExtData memory e;
        try v.transact(p, e) { ++wins; } catch {}
        try v.collect(address(this)) { ++wins; } catch {}
        try ad.sell(address(this), 0, 0, block.timestamp, "") { ++wins; } catch {}
        try ad.buy(address(this), 0, block.timestamp, "") { ++wins; } catch {}
        try ad.uniswapV3SwapCallback(1, 1, abi.encode(address(ad.weth()))) { ++wins; } catch {}
        on = true;
    }
}
