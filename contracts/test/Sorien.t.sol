// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SorienVault, IVerifier, IAdapter} from "../src/SorienVault.sol";
import {SorienGate, IVaultDeposit} from "../src/SorienGate.sol";
import {SwapAdapter, IPoolManager} from "../src/SwapAdapter.sol";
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
    MockPools m; MockCoin cat; SwapAdapter ad; SorienVault v; SorienGate g; address H;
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
        ad = new SwapAdapter(IPoolManager(address(m)), address(m), owner);
        _deploy(new Yes()); H = v.ETH();
    }
    function _in(uint256 size) internal {
        uint256 pc = ++n; address b = g.boxAddress(pc, alice); vm.deal(b, size + 0.01 ether);
        vm.prank(op); g.enter(pc, alice, size, 0.01 ether, "");
    }
    function _p() internal returns (SorienVault.Proof memory p) { p.root = v.root(); p.nullifiers = [++n, ++n]; p.commitments = [++n, ++n]; p.proof = hex"01"; }
    function _buy(uint256 a) internal view returns (SorienVault.ExtData memory e) {
        e.token = H; e.amount = a; e.tokenOut = address(cat); e.minOut = 1; e.legPartial = 7; e.deadline = block.timestamp; e.maxFeeBps = 50; e.relayer = relayer; e.relayFee = 0.001 ether;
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
        SorienVault.ExtData memory e = _buy(0); e.token = address(cat); e.tokenOut = H; e.amount = cat.balanceOf(address(v));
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
        SorienVault.ExtData memory e = _buy(0); e.token = address(cat); e.tokenOut = H; e.amount = c;
        v.transact(_p(), e); assertEq(cat.balanceOf(address(v)), 0); assertEq(relayer.balance, 0.002 ether); assertEq(address(ad).balance, 0);
    }
    function test_fakeCoinRefused() public {
        _in(1 ether); FakeCoin f = new FakeCoin(cat); SorienVault.ExtData memory e = _buy(0.5 ether); e.tokenOut = address(f);
        SorienVault.Proof memory p = _p(); vm.expectRevert(abi.encodeWithSelector(SwapAdapter.NoPool.selector, address(f))); v.transact(p, e);
    }
    function test_minOutIsAfterFees() public {
        _in(1 ether); v.transact(_p(), _buy(0.5 ether)); uint256 c = cat.balanceOf(address(v));
        uint256 gross = m.quote(address(cat), false, c);
        SorienVault.ExtData memory e = _buy(0); e.token = address(cat); e.tokenOut = H; e.amount = c; e.minOut = gross;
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
        SorienVault.ExtData memory s = _buy(0); s.token = address(cat); s.tokenOut = H; s.amount = cat.balanceOf(address(v)); s.relayFee = 0.001 ether;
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
        vm.expectRevert(SwapAdapter.OnlyManager.selector); ad.unlockCallback("");
        vm.deal(address(this), 1 ether); ad.buy{value: 1 ether}(address(cat), 1, block.timestamp);
        assertEq(address(ad).balance, 0); assertEq(cat.balanceOf(address(ad)), 0); assertGt(cat.balanceOf(address(this)), 0);
        vm.expectRevert(SwapAdapter.Expired.selector); ad.buy{value: 0}(address(cat), 1, block.timestamp - 1);
    }
    function test_onlyOwnerSetsRoutesAndOnlyToRealPools() public {
        vm.expectRevert(); ad.setRoute(address(cat), 3000, 60, address(0));
        vm.prank(owner); vm.expectRevert(abi.encodeWithSelector(SwapAdapter.NoPool.selector, address(cat))); ad.setRoute(address(cat), 3000, 60, address(0));
    }
}
