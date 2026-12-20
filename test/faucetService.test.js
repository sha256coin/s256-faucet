// The service reads its config and database path when first loaded, so set
// them before requiring it. Each test file runs in its own process.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DISCORD_TOKEN = 'x';
process.env.DISCORD_CLIENT_ID = '1';
process.env.INTERNAL_API_SECRET = 'x';
for (const k of ['S256_RPC_HOST', 'S256_RPC_USER', 'S256_RPC_PASS']) delete process.env[k]; // mock RPC
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'faucet-test-')), 'faucet.json');
process.env.FAUCET_MIN_AMOUNT = '0.01';
process.env.FAUCET_MAX_AMOUNT = '1';
process.env.FAUCET_COOLDOWN_HOURS = '24';

const test = require('node:test');
const assert = require('node:assert/strict');
const rpc = require('../src/rpc');
const { claim } = require('../src/services/faucetService');

const crypto = require('node:crypto');
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
// A valid legacy S256 address (version byte 63) for a given 20-byte fill value
function legacyAddress(fill) {
  const body = Buffer.concat([Buffer.from([63]), Buffer.alloc(20, fill)]);
  const sum = crypto.createHash('sha256').update(crypto.createHash('sha256').update(body).digest()).digest().subarray(0, 4);
  let n = BigInt('0x' + Buffer.concat([body, sum]).toString('hex'));
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  return out;
}

const A1 = 's21q8rnw3lt5yymrua4wfrjvvma6zdlhrn67ys3chl';
const A2 = 's21q8vaklhmjrsmszz0mqj83j9xmu9ee6yx650jkw9';

test('a valid claim is sent, within the configured range', async () => {
  const r = await claim('user-1', A1);
  assert.equal(r.ok, true);
  assert.ok(r.amount >= 0.01 && r.amount <= 1);
  assert.equal(r.address, A1);
  assert.match(r.txid, /^[0-9a-f]{64}$/);
});

test('a quick retry by the same user is throttled', async () => {
  const r = await claim('user-1', A2);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'rate_limited');
});

test('the same user cannot claim a second address within the cooldown', async () => {
  const realNow = Date.now;
  Date.now = () => realNow() + 10_000; // past the 5 s throttle, far inside the 24 h cooldown
  try {
    const r = await claim('user-1', legacyAddress(9));
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'cooldown');
    assert.equal(r.blockedBy, 'claimer');
  } finally {
    Date.now = realNow;
  }
});

test('the same address cannot be claimed by another user within the cooldown', async () => {
  const r = await claim('user-2', A1);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'cooldown');
  assert.equal(r.blockedBy, 'address');
  assert.ok(r.retryAfterMs > 0);
});

test('a different user and address succeeds', async () => {
  const r = await claim('user-3', A2);
  assert.equal(r.ok, true);
});

test('garbage and example placeholders are refused', async () => {
  assert.deepEqual(await claim('user-4', 'not an address'), { ok: false, reason: 'invalid_address' });
  assert.deepEqual(await claim('user-5', '<your S256 address>'), { ok: false, reason: 'placeholder_detected' });
});

test('an empty faucet says so, and the failed attempt does not use up the cooldown', async () => {
  const saved = rpc.balance;
  const addr = legacyAddress(5);
  rpc.balance = 0;
  try {
    assert.deepEqual(await claim('user-6', addr), { ok: false, reason: 'faucet_empty' });
  } finally {
    rpc.balance = saved;
  }
  const realNow = Date.now;
  Date.now = () => realNow() + 10_000; // past the quick-retry throttle
  try {
    const retry = await claim('user-6', addr);
    assert.equal(retry.ok, true); // the failed attempt left no cooldown behind
  } finally {
    Date.now = realNow;
  }
});
