// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IVaultDeposit {
    function deposit(uint256 partialCommitment, bytes calldata note) external payable;
}

/// @notice Sits at a one-time deposit address once it is first used. Only the gate can move what it holds.
contract DepositBox {
    address private immutable gate = msg.sender;

    receive() external payable {}

    function pull(uint256 amount, address to) external {
        require(msg.sender == gate, "gate");
        (bool ok,) = to.call{value: amount}("");
        require(ok, "send");
    }
}

/// @title SorienGate
/// @notice One-time deposit addresses. Each is fixed by the owner's private note and a refund wallet, so HYPE sent
///         there can only become that note, or go back to that wallet. Nobody, including us, can send it elsewhere.
/// @dev    Operators screen where a deposit came from before bringing it in. They can refuse it, not take it.
contract SorienGate is Ownable2Step, ReentrancyGuard {
    uint256 public constant MAX_RELAY_FEE = 0.02 ether;

    IVaultDeposit public immutable vault;
    bytes32 private constant BOX_HASH = keccak256(type(DepositBox).creationCode);
    mapping(address => bool) public isOperator;

    event Operator(address indexed who, bool allowed);
    event Entered(address indexed box, uint256 amount, uint256 relayFee);
    event Refunded(address indexed box, address indexed to, uint256 amount);

    error OnlyOperator();
    error OnlyRefundWallet();
    error FeeTooHigh();

    constructor(IVaultDeposit vault_, address owner_, address operator) Ownable(owner_) {
        vault = vault_;
        isOperator[operator] = true;
        emit Operator(operator, true);
    }

    receive() external payable {}

    function boxAddress(uint256 partialCommitment, address refundTo) public view returns (address) {
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(partialCommitment, refundTo), BOX_HASH))))
        );
    }

    /// @notice Brings `size` HYPE from a deposit address into the vault. `relayFee` comes on top and pays the gas.
    function enter(uint256 partialCommitment, address refundTo, uint256 size, uint256 relayFee, bytes calldata note)
        external
        nonReentrant
    {
        if (!isOperator[msg.sender]) revert OnlyOperator();
        if (relayFee > MAX_RELAY_FEE) revert FeeTooHigh();
        DepositBox box = _box(partialCommitment, refundTo);
        box.pull(size + relayFee, address(this));
        vault.deposit{value: size}(partialCommitment, note);
        if (relayFee != 0) {
            (bool ok,) = msg.sender.call{value: relayFee}("");
            require(ok, "fee");
        }
        emit Entered(address(box), size, relayFee);
    }

    /// @notice Takes back whatever is still at a deposit address. Only its refund wallet can call this.
    function refund(uint256 partialCommitment, address refundTo) external nonReentrant {
        if (msg.sender != refundTo) revert OnlyRefundWallet();
        DepositBox box = _box(partialCommitment, refundTo);
        uint256 amount = address(box).balance;
        box.pull(amount, refundTo);
        emit Refunded(address(box), refundTo, amount);
    }

    function setOperator(address who, bool allowed) external onlyOwner {
        isOperator[who] = allowed;
        emit Operator(who, allowed);
    }

    function _salt(uint256 partialCommitment, address refundTo) private pure returns (bytes32) {
        return keccak256(abi.encode(partialCommitment, refundTo));
    }

    function _box(uint256 partialCommitment, address refundTo) private returns (DepositBox box) {
        box = DepositBox(payable(boxAddress(partialCommitment, refundTo)));
        if (address(box).code.length == 0) new DepositBox{salt: _salt(partialCommitment, refundTo)}();
    }
}
