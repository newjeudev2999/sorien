// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @dev The verifier from ethereum/lean-sphincs. Deployed as published and pinned by code hash.
interface ILeanSphincs { function verify(bytes calldata pk, bytes calldata message, bytes calldata sig) external pure returns (bool); }

/// @title LeanOwner
/// @notice EXPERIMENTAL. NOT AUDITED, NOT DEPLOYED. leanSPHINCS is itself still under audit.
///         An owner with no elliptic curve in it. Hand it a contract's ownership and that contract only listens to
///         calls signed with a leanSPHINCS key. The vault doesn't change: it already has an owner that can be moved.
/// @dev    Anyone may carry a signed call here and pay its gas, so the wallet that sends it holds no power.
contract LeanOwner {
    /// @dev ethereum/lean-sphincs at 4731335: 6,772-byte signatures, 40-byte keys.
    bytes32 public constant VERIFIER_CODEHASH = 0x7f4f01064748f915da5d2761162d0899c90e50e4071630be24cde7e2200375ba;
    /// @notice The scheme allows 130,687 signing requests per key. This stops well short, since a request that never
    ///         reached the chain counts too and cannot be seen from here.
    uint256 public constant MAX_USES = 1_000;

    ILeanSphincs public immutable verifier;
    bytes public key;
    uint256 public nonce;
    uint256 public uses;

    event Ran(uint256 indexed nonce, address indexed target, bytes data);
    event KeyReplaced(bytes key);
    error BadKey();
    error BadSignature();
    error BadVerifier();
    error KeyWornOut();
    error OnlySelf();

    constructor(ILeanSphincs verifier_, bytes memory key_) {
        if (address(verifier_).codehash != VERIFIER_CODEHASH) revert BadVerifier();
        verifier = verifier_;
        _setKey(key_);
    }

    /// @notice What has to be signed: this chain, this contract, this turn, this exact call.
    function message(address target, bytes calldata data) public view returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode("Sorien LeanOwner v1", block.chainid, address(this), nonce, target, data)), uint64(nonce));
    }

    function run(address target, bytes calldata data, bytes calldata sig) external returns (bytes memory) {
        // The last use is kept for replacing the key, so it can never lock itself out.
        if (uses >= MAX_USES || (uses == MAX_USES - 1 && target != address(this))) revert KeyWornOut();
        if (!verifier.verify(key, message(target, data), sig)) revert BadSignature();
        emit Ran(nonce, target, data);
        ++nonce;
        ++uses;
        (bool ok, bytes memory out) = target.call(data);
        if (!ok) assembly ("memory-safe") { revert(add(out, 32), mload(out)) }
        return out;
    }

    /// @notice Swaps in a new key. Signed by the old one, through `run`.
    function replaceKey(bytes calldata key_) external {
        if (msg.sender != address(this)) revert OnlySelf();
        _setKey(key_);
        uses = 0;
    }

    function _setKey(bytes memory key_) private {
        if (key_.length != 40) revert BadKey();
        key = key_;
        emit KeyReplaced(key_);
    }
}
