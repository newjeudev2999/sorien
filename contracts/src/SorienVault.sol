// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";

interface IVerifier {
    function verify(bytes calldata proof, uint256[10] calldata pub) external view returns (bool);
}

interface IAdapter {
    function buy(address token, uint256 minOut, uint256 deadline, bytes calldata route) external payable;
    function sell(address token, uint256 amount, uint256 minOut, uint256 deadline, bytes calldata route) external;
}

/// @title SorienVault
/// @notice Shared vault for trading coins without a wallet attached to the trade.
///         Balances are notes in a Merkle tree, spent with a zero-knowledge proof.
///
///         - deposit:  ETH comes in through the gate in fixed sizes.
///         - transact: trade, send privately, or withdraw straight away.
///         - ferry:    many withdrawals of the same size leave together.
///
/// @dev    UNAUDITED. Proofs are checked by StarkVerifier, which uses hashes only: no curve, no pairing, no
///         trusted setup. It was written for Sorien, so a mistake in it could let someone forge a proof and
///         drain the vault. The total is capped by HARD_CAP, which nobody can raise. There is no admin path
///         to user funds: the owner can pause deposits and trades, but never withdrawals.
contract SorienVault is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 public constant LEVELS = 20;
    /// @dev Stands for native ETH inside notes.
    address public constant ETH = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
    uint256 public constant MAX_FEE_BPS = 100;
    uint256 public constant MAX_RELAY_FEE = 0.02 ether;

    struct Proof {
        uint256 root;
        uint256[2] nullifiers;
        uint256[2] commitments;
        bytes proof; // empty if it was already checked in
    }

    struct ExtData {
        address token; // what leaves the notes, zero for a private send with no fee
        uint256 amount; // traded or withdrawn
        address recipient; // withdrawals only
        address tokenOut; // trades only
        uint256 minOut; // what the trader must end up with, after every fee
        uint256 legPartial; // trades only: partial commitment for the result
        uint256 deadline;
        address relayer;
        uint256 relayFee; // always ETH
        uint256 maxFeeBps; // the platform fee the trader agreed to
        bytes note0;
        bytes note1;
        bytes legNote;
        bytes route; // trades only: the pools to go through, picked by the trader and signed with the rest
    }

    IVerifier public immutable verifier;
    IAdapter public immutable adapter;
    /// @notice No deposit can take the vault's exposure above this. Fixed at deployment, so nobody can raise it.
    uint256 public immutable HARD_CAP;
    /// @notice ETH that may always leave per hour, however small the vault is. Fixed at deployment, so the owner
    ///         can never use the speed limit to hold withdrawals back.
    uint256 public immutable FLOW_FLOOR;

    address public gate;
    uint256 public cap;
    /// @notice ETH spent on coins the vault still holds, per coin and in total. Counts toward the cap.
    mapping(address token => uint256) public invested;
    uint256 public totalInvested;
    bool public paused;
    uint256 public feeBps;
    address public feeTo;
    uint256 public minRiders = 5;
    mapping(uint256 size => bool) public isChunk;

    mapping(uint256 nullifier => bool) public nullifierSpent;
    /// @dev Every past root stays valid. The tree only grows, so an old root never proves anything false,
    ///      and a withdrawal waiting for the ferry does not expire.
    mapping(uint256 root => bool) public knownRoot;
    uint256[LEVELS] public zeros;
    uint256[LEVELS] public filled;
    uint256 public root;
    uint256 public nextIndex;

    /// @notice Proofs checked ahead of a ferry. One proof nearly fills a transaction, so riders check in one by one,
    ///         and then leave together. Checking in shows the size of a withdrawal, never where it is going.
    mapping(bytes32 pubHash => bool) public checkedIn;

    /// @notice ETH a recipient could not receive during a ferry. They can collect it themselves.
    mapping(address => uint256) public unclaimed;
    uint256 public ferries;

    /// @notice Speed limit on ETH leaving: withdrawals and buys use it up, sells give it back, and it refills
    ///         over an hour. If a proof is ever forged, only a slice can go before anyone can react.
    uint256 public flowUsed;
    uint256 public flowAt;

    event NewCommitment(uint256 indexed commitment, uint256 index, address token, uint256 amount, bytes note);
    event NewNullifier(uint256 indexed nullifier);
    event Trade(address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut);
    event Ferry(uint256 indexed number, uint256 size, uint256 riders);
    event WroteOff(address indexed token, uint256 cost);
    event Config(uint256 cap, bool paused, uint256 feeBps, address feeTo, uint256 minRiders);

    error OnlyGate();
    error Paused();
    error BadAmount();
    error BadField();
    error OverCap();
    error UnknownRoot();
    error Spent();
    error InvalidProof();
    error BadExtData();
    error Expired();
    error TooLittle(uint256 got, uint256 minOut);
    error TooFewRiders(uint256 riders);
    error TreeFull();
    error SendFailed();
    error TooFast(uint256 roomNow);

    constructor(
        IVerifier verifier_,
        IAdapter adapter_,
        address owner_,
        uint256 hardCap,
        uint256 cap_,
        uint256 flowFloor,
        uint256[] memory chunks
    ) Ownable(owner_) {
        verifier = verifier_;
        adapter = adapter_;
        HARD_CAP = hardCap;
        if (flowFloor == 0) revert BadAmount();
        FLOW_FLOOR = flowFloor;
        if (cap_ > hardCap) revert OverCap();
        cap = cap_;
        feeTo = owner_;
        for (uint256 i; i < chunks.length; ++i) isChunk[chunks[i]] = true;
        uint256 z = uint256(keccak256("sorien.vault.empty")) % FIELD;
        for (uint256 i; i < LEVELS; ++i) {
            zeros[i] = z;
            filled[i] = z;
            z = PoseidonT3.hash([z, z]);
        }
        root = z;
        knownRoot[z] = true;
    }

    /// @dev ETH only arrives from deposits (with the call) and from swaps.
    receive() external payable {}

    /// @notice ETH held plus what was paid for the coins held. This is what the cap limits.
    function exposure() public view returns (uint256) {
        return address(this).balance + totalInvested;
    }

    /// @notice How much ETH may leave per hour: a quarter of the vault, or the floor if that is more.
    function flowCap() public view returns (uint256) {
        uint256 q = exposure() / 4;
        return q > FLOW_FLOOR ? q : FLOW_FLOOR;
    }

    /// @notice How much ETH can leave right now.
    function flowRoom() external view returns (uint256) {
        uint256 c = flowCap();
        uint256 u = _used(c);
        return c > u ? c - u : 0;
    }

    // ---------- in ----------

    function deposit(uint256 partialCommitment, bytes calldata note) external payable nonReentrant {
        if (msg.sender != gate) revert OnlyGate();
        if (paused) revert Paused();
        if (!isChunk[msg.value]) revert BadAmount();
        if (exposure() > cap) revert OverCap(); // already includes msg.value
        _addNote(ETH, msg.value, partialCommitment, note);
    }

    // ---------- trade, send, withdraw now ----------

    function transact(Proof calldata p, ExtData calldata e) external nonReentrant {
        if (nullifierSpent[p.nullifiers[0]] || nullifierSpent[p.nullifiers[1]]) revert Spent();
        _spend(p, e);
        if (e.tokenOut != address(0)) _swap(e);
        else _withdraw(e, true);
    }

    // ---------- the ferry ----------

    function checkIn(uint256[10] calldata pub, bytes calldata proof) external {
        if (!verifier.verify(proof, pub)) revert InvalidProof();
        checkedIn[keccak256(abi.encode(pub))] = true;
    }

    /// @notice Sends many withdrawals of the same size at once. Riders whose note was already spent are left behind.
    function ferry(Proof[] calldata p, ExtData[] calldata e) external nonReentrant {
        uint256 n = p.length;
        if (n != e.length || n == 0) revert BadExtData();
        uint256 size = e[0].amount;
        if (!isChunk[size]) revert BadAmount();
        uint256 riders;
        for (uint256 i; i < n; ++i) {
            if (e[i].amount != size || e[i].token != ETH || e[i].tokenOut != address(0)) revert BadExtData();
            if (nullifierSpent[p[i].nullifiers[0]] || nullifierSpent[p[i].nullifiers[1]]) continue;
            _spend(p[i], e[i]);
            _withdraw(e[i], false);
            ++riders;
        }
        if (riders < minRiders) revert TooFewRiders(riders);
        emit Ferry(++ferries, size, riders);
    }

    /// @notice Collects ETH that could not be delivered by a ferry.
    function collect(address to) external nonReentrant {
        uint256 amount = unclaimed[msg.sender];
        unclaimed[msg.sender] = 0;
        if (!_send(to, amount, gasleft())) revert SendFailed();
    }

    // ---------- internals ----------

    function _spend(Proof calldata p, ExtData calldata e) private {
        if (!knownRoot[p.root]) revert UnknownRoot();
        if (p.nullifiers[0] == p.nullifiers[1]) revert Spent();
        bool swap = e.tokenOut != address(0);
        if (e.relayFee > MAX_RELAY_FEE || e.amount > type(uint128).max) revert BadAmount();
        if (e.relayFee != 0 && e.relayer == address(0)) revert BadExtData();

        // What leaves the notes. When selling, the relayer is paid from the ETH that comes back.
        uint256 leaving = e.amount;
        if (e.token == ETH) leaving += e.relayFee;
        else if (!swap && e.relayFee != 0) revert BadExtData();
        if (leaving == 0 ? e.token != address(0) : e.token == address(0)) revert BadExtData();

        if (swap) {
            if (e.amount == 0 || e.recipient != address(0)) revert BadExtData();
            if ((e.token == ETH) == (e.tokenOut == ETH)) revert BadExtData(); // exactly one side is ETH
            if (e.legPartial >= FIELD) revert BadField();
        } else {
            if (e.route.length != 0 || e.legPartial != 0 || (e.amount == 0) != (e.recipient == address(0))) revert BadExtData();
        }

        uint256 h = uint256(keccak256(abi.encode(block.chainid, address(this), e))) % FIELD;
        uint256[10] memory pub = [
            p.root, leaving == 0 ? 0 : FIELD - leaving, uint256(uint160(e.token)), h, p.nullifiers[0], p.nullifiers[1],
            p.commitments[0], p.commitments[1], swap ? 1 : 0, e.legPartial
        ];
        if (p.proof.length == 0) {
            bytes32 k = keccak256(abi.encode(pub));
            if (!checkedIn[k]) revert InvalidProof();
            delete checkedIn[k];
        } else if (!verifier.verify(p.proof, pub)) {
            revert InvalidProof();
        }

        nullifierSpent[p.nullifiers[0]] = true;
        nullifierSpent[p.nullifiers[1]] = true;
        emit NewNullifier(p.nullifiers[0]);
        emit NewNullifier(p.nullifiers[1]);
        emit NewCommitment(p.commitments[0], _insert(p.commitments[0]), address(0), 0, e.note0);
        emit NewCommitment(p.commitments[1], _insert(p.commitments[1]), address(0), 0, e.note1);
    }

    function _swap(ExtData calldata e) private {
        if (paused) revert Paused();
        if (block.timestamp > e.deadline) revert Expired();
        uint256 bps = feeBps;
        if (bps > e.maxFeeBps) revert BadExtData();
        uint256 got;
        uint256 fee;
        if (e.token == ETH) {
            _flowOut(e.amount);
            fee = (e.amount * bps) / 10_000;
            uint256 before = IERC20(e.tokenOut).balanceOf(address(this));
            adapter.buy{value: e.amount - fee}(e.tokenOut, e.minOut, e.deadline, e.route);
            got = IERC20(e.tokenOut).balanceOf(address(this)) - before;
            invested[e.tokenOut] += e.amount;
            totalInvested += e.amount;
        } else {
            _divest(e.token, e.amount);
            IERC20(e.token).forceApprove(address(adapter), e.amount);
            uint256 before = address(this).balance;
            adapter.sell(e.token, e.amount, 0, e.deadline, e.route);
            uint256 gross = address(this).balance - before;
            fee = (gross * bps) / 10_000;
            if (gross < fee + e.relayFee) revert TooLittle(gross, fee + e.relayFee);
            got = gross - fee - e.relayFee;
            _flowIn(gross);
        }
        if (got == 0 || got < e.minOut) revert TooLittle(got, e.minOut);
        if (got > type(uint128).max) revert BadAmount();
        _addNote(e.tokenOut, got, e.legPartial, e.legNote);
        emit Trade(e.token, e.tokenOut, e.amount, got);
        if (fee != 0 && !_send(feeTo, fee, 50_000)) unclaimed[feeTo] += fee;
        _payRelayer(e);
    }

    function _withdraw(ExtData calldata e, bool strict) private {
        if (e.amount != 0) {
            if (e.token == ETH) {
                _flowOut(e.amount);
                if (!_send(e.recipient, e.amount, strict ? gasleft() : 50_000)) {
                    if (strict) revert SendFailed();
                    unclaimed[e.recipient] += e.amount;
                }
            } else {
                _flowOut(_divest(e.token, e.amount)); // a coin counts at what the vault paid for it
                IERC20(e.token).safeTransfer(e.recipient, e.amount);
            }
        }
        _payRelayer(e);
    }

    /// @dev Removes a coin's cost in proportion to how much of the vault's holding is leaving.
    function _divest(address token, uint256 amount) private returns (uint256 cost) {
        cost = (invested[token] * amount) / IERC20(token).balanceOf(address(this));
        invested[token] -= cost;
        totalInvested -= cost;
    }

    /// @dev What is still counted as used, after refilling at a full cap per hour.
    function _used(uint256 c) private view returns (uint256) {
        uint256 back = ((block.timestamp - flowAt) * c) / 1 hours;
        return flowUsed > back ? flowUsed - back : 0;
    }

    function _flowOut(uint256 amount) private {
        uint256 c = flowCap();
        uint256 u = _used(c);
        if (u + amount > c) revert TooFast(c > u ? c - u : 0);
        flowUsed = u + amount;
        flowAt = block.timestamp;
    }

    function _flowIn(uint256 amount) private {
        uint256 u = _used(flowCap());
        flowUsed = u > amount ? u - amount : 0;
        flowAt = block.timestamp;
    }

    function _payRelayer(ExtData calldata e) private {
        if (e.relayFee != 0 && !_send(e.relayer, e.relayFee, 50_000)) unclaimed[e.relayer] += e.relayFee;
    }

    /// @dev Copies no return data, so a recipient cannot make a ferry run out of gas with a huge reply.
    function _send(address to, uint256 amount, uint256 gasLimit) private returns (bool ok) {
        assembly {
            ok := call(gasLimit, to, amount, 0, 0, 0, 0)
        }
    }

    function _addNote(address token, uint256 amount, uint256 partialCommitment, bytes calldata note) private {
        if (partialCommitment >= FIELD) revert BadField();
        uint256 c = PoseidonT3.hash([PoseidonT3.hash([partialCommitment, amount]), uint256(uint160(token))]);
        emit NewCommitment(c, _insert(c), token, amount, note);
    }

    function _insert(uint256 leaf) private returns (uint256 index) {
        index = nextIndex;
        if (index == 1 << LEVELS) revert TreeFull();
        uint256 cur = index;
        uint256 h = leaf;
        for (uint256 i; i < LEVELS; ++i) {
            if (cur & 1 == 0) {
                filled[i] = h;
                h = PoseidonT3.hash([h, zeros[i]]);
            } else {
                h = PoseidonT3.hash([filled[i], h]);
            }
            cur >>= 1;
        }
        root = h;
        knownRoot[h] = true;
        nextIndex = index + 1;
    }

    // ---------- owner ----------

    /// @notice Can only be set once.
    function setGate(address gate_) external onlyOwner {
        if (gate != address(0) || gate_ == address(0)) revert BadExtData();
        gate = gate_;
    }

    /// @notice Stops counting what was paid for a coin toward the cap. Anyone can buy a worthless coin of their own
    ///         making, and without this they could fill the cap with it and shut everyone else out. It moves no
    ///         money, and the ETH in the vault can still never pass HARD_CAP through a deposit.
    function writeOff(address token) external onlyOwner {
        uint256 cost = invested[token];
        invested[token] = 0;
        totalInvested -= cost;
        emit WroteOff(token, cost);
    }

    function configure(uint256 cap_, bool paused_, uint256 feeBps_, address feeTo_, uint256 minRiders_) external onlyOwner {
        if (cap_ > HARD_CAP) revert OverCap();
        if (feeBps_ > MAX_FEE_BPS || feeTo_ == address(0) || minRiders_ < 2) revert BadExtData();
        cap = cap_;
        paused = paused_;
        feeBps = feeBps_;
        feeTo = feeTo_;
        minRiders = minRiders_;
        emit Config(cap_, paused_, feeBps_, feeTo_, minRiders_);
    }
}
