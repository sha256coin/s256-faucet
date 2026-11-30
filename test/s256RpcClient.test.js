const test = require('node:test');
const assert = require('node:assert/strict');
const S256RpcClient = require('../src/rpc/s256RpcClient');

function client(extra = {}) {
  return new S256RpcClient({ host: '127.0.0.1', port: 25332, user: 'u', pass: 'p', wallet: 'faucet', feeRate: 1, ...extra });
}

function stubFetch(result) {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ result, error: null }) };
  };
  return calls;
}

test('sendtoaddress carries an explicit fee rate (the node cannot estimate fees on a quiet chain)', async () => {
  const calls = stubFetch('txid123');
  const txid = await client({ feeRate: 2 }).sendToAddress('s21qexample', 0.5);
  assert.equal(txid, 'txid123');
  assert.deepEqual(calls[0].body.params, { address: 's21qexample', amount: 0.5, fee_rate: 2 });
  assert.ok(calls[0].url.endsWith('/wallet/faucet'));
});

test('a node error keeps its code', async () => {
  global.fetch = async () => ({
    ok: false, status: 500,
    json: async () => ({ result: null, error: { code: -6, message: 'Insufficient funds' } }),
  });
  await assert.rejects(client().getBalance(), (err) => err.code === -6);
});
