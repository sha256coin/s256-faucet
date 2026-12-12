// Timestamps (/stamp/*): the real Express app on a random loopback port, the
// mock RPC client as the stamp wallet, a throwaway stamp file and Cloudflare's
// captcha check stubbed out. Config is read when first loaded, so set it first.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DISCORD_TOKEN = 'x';
process.env.DISCORD_CLIENT_ID = '1';
process.env.INTERNAL_API_SECRET = 'test-secret';
for (const k of ['S256_RPC_HOST', 'S256_RPC_USER', 'S256_RPC_PASS']) delete process.env[k]; // mock RPC
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-test-'));
process.env.DATABASE_PATH = path.join(tmp, 'faucet.json');
process.env.STAMP_DATABASE_PATH = path.join(tmp, 'stamps.json');
process.env.TURNSTILE_SITE_KEY = 'site-key';
process.env.TURNSTILE_SECRET_KEY = 'secret-key';
process.env.STAMP_RPC_WALLET = 'stamps';
process.env.STAMP_PER_VISITOR_DAILY = '3';
process.env.STAMP_TOTAL_DAILY = '6';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const stampWallet = require('../src/rpc/stampWallet');
const stampDb = require('../src/stampDb');
const { createServer } = require('../src/web/server');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const realFetch = global.fetch;
let captchaAnswer = true;
global.fetch = async (url, init) => {
  if (String(url).startsWith('https://challenges.cloudflare.com/')) {
    return { ok: true, status: 200, json: async () => ({ success: captchaAnswer }) };
  }
  return realFetch(url, init);
};

// Every OP_RETURN payload the "wallet" was asked to send.
const realSendData = stampWallet.sendData.bind(stampWallet);
const sent = [];
let sendError = null;
stampWallet.sendData = async (hex) => {
  if (sendError) throw sendError;
  sent.push(hex);
  return realSendData(hex);
};

let server;
let base;
test.before(async () => {
  server = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.afterEach(() => {
  captchaAnswer = true;
  sendError = null;
});

function create(ip, body) {
  return realFetch(`${base}/stamp/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

// The per-visitor throttle allows one attempt per 5 s; step the clock past it.
function later(t, ms = 6000) {
  t.mock.timers.tick(ms);
}

test('status: enabled, with limits, fee rate and the public Turnstile key', async () => {
  const res = await realFetch(`${base}/stamp/status`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.enabled, true);
  assert.equal(typeof body.balance, 'number');
  assert.equal(body.perVisitorDaily, 3);
  assert.equal(body.totalDaily, 6);
  assert.equal(body.feeRate, 1);
  assert.equal(body.turnstileSiteKey, 'site-key');
  assert.equal(body.usedLastDay, 0);
});

test('create: bad requests and failed captchas never reach the wallet', async () => {
  let res = await create('203.0.113.1', { hash: sha('a') });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, reason: 'bad_request' });

  res = await create('203.0.113.1', '{not json');
  assert.equal(res.status, 400);

  res = await create('203.0.113.1', { hash: 'x'.repeat(3000), turnstileToken: 't' });
  assert.equal(res.status, 413);

  for (const hash of ['abc', 'z'.repeat(64), `${sha('a')}00`, '']) {
    res = await create('203.0.113.2', { hash, turnstileToken: 't' });
    assert.equal(res.status, 400, hash);
  }

  captchaAnswer = false;
  res = await create('203.0.113.3', { hash: sha('a'), turnstileToken: 't' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, reason: 'captcha_failed' });

  assert.deepEqual(sent, []);
});

test('create: writes "S256" + version 01 + the hash; the same hash again sends nothing', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const hash = sha('file one');

  let res = await create('203.0.113.10', { hash: hash.toUpperCase(), turnstileToken: 't' });
  assert.equal(res.status, 200);
  const first = await res.json();
  assert.equal(first.ok, true);
  assert.equal(first.existing, false);
  assert.equal(first.hash, hash);
  assert.match(first.txid, /^[0-9a-f]{64}$/);
  assert.deepEqual(sent.splice(0), [`5332353601${hash}`]);

  later(t);
  res = await create('203.0.113.11', { hash, turnstileToken: 't' }); // another visitor
  const again = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(again, { ...first, existing: true });
  assert.deepEqual(sent, []);

  res = await realFetch(`${base}/stamp/lookup/${hash}`);
  assert.deepEqual(await res.json(), {
    ok: true,
    hash,
    record: { hash, txid: first.txid, status: 'sent', createdAt: first.createdAt },
  });
  res = await realFetch(`${base}/stamp/lookup/${sha('never')}`);
  assert.deepEqual(await res.json(), { ok: true, hash: sha('never'), record: null });
  assert.equal((await realFetch(`${base}/stamp/lookup/nothex`)).status, 400);

  // The record keeps the visitor's IP for the daily limit, but no answer shows it.
  const stored = JSON.parse(fs.readFileSync(process.env.STAMP_DATABASE_PATH, 'utf8')).stamps;
  assert.equal(stored.find((s) => s.hash === hash).ip, '203.0.113.10');
});

test('create: one attempt per 5 s per visitor', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal((await create('203.0.113.20', { hash: sha('t1'), turnstileToken: 't' })).status, 200);
  const res = await create('203.0.113.20', { hash: sha('t2'), turnstileToken: 't' });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).reason, 'rate_limited');
  later(t);
  assert.equal((await create('203.0.113.20', { hash: sha('t2'), turnstileToken: 't' })).status, 200);
});

test('create: an empty or busy wallet is reported, and a failed stamp does not count', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const ip = '203.0.113.30';

  sendError = Object.assign(new Error('RPC send error: Insufficient funds'), { code: -6 });
  let res = await create(ip, { hash: sha('e1'), turnstileToken: 't' });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, reason: 'stamps_empty' });

  later(t);
  // what `send` really answers from an empty wallet (seen on regtest)
  sendError = Object.assign(
    new Error('RPC send error: The total exceeds your balance when the 0.00000059 transaction fee is included.'),
    { code: -4 },
  );
  res = await create(ip, { hash: sha('e1'), turnstileToken: 't' });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, reason: 'stamps_empty' });

  later(t);
  sendError = Object.assign(new Error('RPC send error: too-long-mempool-chain'), { code: -26 });
  res = await create(ip, { hash: sha('e1'), turnstileToken: 't' });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, reason: 'busy' });

  later(t);
  sendError = Object.assign(
    // what the node really answers (seen on regtest from a one-coin wallet at the 26th stamp)
    new Error('RPC send error: Unconfirmed UTXOs are available, but spending them creates a chain of transactions that will be rejected by the mempool'),
    { code: -4 },
  );
  res = await create(ip, { hash: sha('e1'), turnstileToken: 't' });
  assert.deepEqual(await res.json(), { ok: false, reason: 'busy' });

  later(t);
  sendError = new Error('something else');
  res = await create(ip, { hash: sha('e1'), turnstileToken: 't' });
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { ok: false, reason: 'send_failed' });

  // Five failures, yet this visitor still has all three stamps of the day.
  sendError = null;
  for (const n of [1, 2, 3]) {
    later(t);
    assert.equal((await create(ip, { hash: sha(`e-ok-${n}`), turnstileToken: 't' })).status, 200);
  }
});

test('create: per-visitor and total daily limits, freed after 24 hours', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * stampDb.DAY_MS }); // earlier tests' stamps have expired
  const ok = (ip, name) => create(ip, { hash: sha(name), turnstileToken: 't' });

  for (const n of [1, 2, 3]) {
    later(t);
    assert.equal((await ok('203.0.113.40', `v${n}`)).status, 200);
  }
  later(t);
  let res = await ok('203.0.113.40', 'v4');
  assert.equal(res.status, 429);
  let body = await res.json();
  assert.equal(body.reason, 'visitor_limit');
  assert.ok(body.retryAfterMs > 23 * 60 * 60 * 1000 && body.retryAfterMs <= stampDb.DAY_MS);

  // A stamp that already exists is returned even at the limit (nothing is sent).
  later(t);
  res = await ok('203.0.113.40', 'v1');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).existing, true);

  // Total limit 6: three more from other visitors fill it.
  for (const n of [5, 6, 7]) assert.equal((await ok(`203.0.113.${40 + n}`, `v${n}`)).status, 200);
  res = await ok('203.0.113.60', 'v8');
  assert.equal(res.status, 429);
  body = await res.json();
  assert.equal(body.reason, 'total_limit');

  res = await realFetch(`${base}/stamp/status`);
  assert.equal((await res.json()).usedLastDay, 6);

  later(t, stampDb.DAY_MS);
  assert.equal((await ok('203.0.113.40', 'v4')).status, 200);
});

test('IP addresses are dropped from records after 48 hours', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * stampDb.DAY_MS });
  assert.equal((await create('203.0.113.70', { hash: sha('old'), turnstileToken: 't' })).status, 200);
  later(t, stampDb.IP_KEEP_MS + 1000);
  assert.equal((await create('203.0.113.71', { hash: sha('new'), turnstileToken: 't' })).status, 200);

  const stored = JSON.parse(fs.readFileSync(process.env.STAMP_DATABASE_PATH, 'utf8')).stamps;
  assert.equal('ip' in stored.find((s) => s.hash === sha('old')), false);
  assert.equal(stored.find((s) => s.hash === sha('new')).ip, '203.0.113.71');
  assert.ok(stored.every((s) => s.status !== 'failed'), 'old failed attempts are cleaned up');
});
