const config = require('../config');
const S256RpcClient = require('./s256RpcClient');
const MockRpcClient = require('./mockRpcClient');

// RPC client for the timestamp wallet: the same node as the faucet, but its
// own wallet (STAMP_RPC_WALLET), so stamps never spend the faucet's coins.
// Null while no stamp wallet is configured; with no node configured at all
// it is a mock, like the faucet's client.
let client = null;
if (config.stamp.wallet) {
  client = config.rpc.configured
    ? new S256RpcClient({ ...config.rpc, wallet: config.stamp.wallet, walletPassphrase: config.stamp.walletPassphrase })
    : new MockRpcClient();
}

module.exports = client;
