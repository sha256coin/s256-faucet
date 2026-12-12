// Bitcoin Core's stable JSON-RPC error codes (rpc/protocol.h) - S256, as a
// fork, is expected to preserve these.
module.exports = {
  RPC_WALLET_INSUFFICIENT_FUNDS: -6,
  // Transaction refused by the node's mempool rules (e.g. too many unconfirmed
  // ancestors when one wallet sends many transactions within one block).
  RPC_VERIFY_REJECTED: -26,
};
