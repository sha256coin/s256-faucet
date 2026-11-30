const config = require('../config');
const logger = require('../utils/logger');
const S256RpcClient = require('./s256RpcClient');
const MockRpcClient = require('./mockRpcClient');

let client;
if (config.rpc.configured) {
  logger.info(`Using live S256 RPC at ${config.rpc.host}:${config.rpc.port}`);
  client = new S256RpcClient(config.rpc);
} else {
  logger.warn('S256_RPC_HOST/USER/PASS not set - running with a MOCK RPC client. No real coins will move.');
  client = new MockRpcClient();
}

module.exports = client;
