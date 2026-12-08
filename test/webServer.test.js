// Runs the real Express app on a random loopback port, with the mock RPC
// client, a throwaway database and Cloudflare's captcha check stubbed out.
// Config is read when first loaded, so set it before requiring anything.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DISCORD_TOKEN = 'x';
process.env.DISCORD_CLIENT_ID = '1';
process.env.INTERNAL_API_SECRET = 'test-secret';
for (const k of ['S256_RPC_HOST', 'S256_RPC_USER', 'S256_RPC_PASS']) delete process.env[k]; // mock RPC
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'faucet-test-')), 'faucet.json');
process.env.TURNSTILE_SITE_KEY = 'site-key';
process.env.TURNSTILE_SECRET_KEY = 'secret-key';
process.env.FAUCET_TOPUP_ADDRESS = 's21qtopup';

const test = require('node:test');
const assert = require('node:assert/strict');
const hmac = require('../src/security/hmac');
const faucetService = require('../src/services/faucetService');
const { createServer } = require('../src/web/server');

const realFetch = global.fetch;
let captchaAnswer = true;
const captchaCalls = [];
global.fetch = async (url, init) => {
  if (String(url).startsWith('https://challenges.cloudflare.com/')) {
    captchaCalls.push(Object.fromEntries(new URLSearchParams(init.body)));
    return { ok: true, status: 200, json: async () => ({ success: captchaAnswer }) };
  }
  return realFetch(url, init);
};

const realClaim = faucetService.claim;
const claimCalls = [];
function stubClaim(result) {
  faucetService.claim = async (identity, address) => {
    claimCalls.push({ identity, address });
    if (result instanceof Error) throw result;
    return result;
  };
}

let server;
let base;
test.before(async () => {
  server = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.afterEach(() => {
  faucetService.claim = realClaim;
  claimCalls.length = 0;
  captchaCalls.length = 0;
  captchaAnswer = true;
});

// Each test claims from its own visitor IP, so the per-IP rate limits of one
// test never spill into another.
function webClaim(ip, body, extraHeaders = {}, signal) {
  return realFetch(`${base}/faucet/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...extraHeaders },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal,
  });
}

test('healthz answers, with helmet headers and no x-powered-by', async () => {
  const res = await realFetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('status reports balance and settings, with rate-limit headers', async () => {
  const res = await realFetch(`${base}/faucet/status`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.balance, 'number');
  assert.equal(body.topupAddress, 's21qtopup');
  assert.equal(body.webClaimEnabled, true);
  assert.equal(body.turnstileSiteKey, 'site-key');
  assert.equal(res.headers.get('ratelimit-limit'), '60');
});

test('unknown paths are 404', async () => {
  assert.equal((await realFetch(`${base}/nope`)).status, 404);
  assert.equal((await realFetch(`${base}/faucet/claim`)).status, 404); // GET on a POST route
});

test('web claim: missing fields, bad JSON and oversized bodies are refused', async () => {
  stubClaim({ ok: true });
  let res = await webClaim('198.51.100.1', { address: 's21qx' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, reason: 'bad_request' });

  res = await webClaim('198.51.100.1', '{not json');
  assert.equal(res.status, 400);

  res = await webClaim('198.51.100.1', { address: 'x'.repeat(3000), turnstileToken: 't' });
  assert.equal(res.status, 413);

  assert.equal(claimCalls.length, 0);
});

test('web claim: a failed captcha never reaches the faucet', async () => {
  stubClaim({ ok: true });
  captchaAnswer = false;
  const res = await webClaim('198.51.100.2', { address: 's21qx', turnstileToken: 'tok' });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, reason: 'captcha_failed' });
  assert.equal(claimCalls.length, 0);
  assert.deepEqual(captchaCalls, [{ secret: 'secret-key', response: 'tok', remoteip: '198.51.100.2' }]);
});

test('web claim: the visitor is the X-Forwarded-For address, and results map to status codes', async () => {
  const cases = [
    [{ ok: true, amount: 0.5, txid: 'abc' }, 200],
    [{ ok: false, reason: 'cooldown' }, 429],
    [{ ok: false, reason: 'invalid_address' }, 400],
    [{ ok: false, reason: 'faucet_empty' }, 503],
    [{ ok: false, reason: 'rpc_error' }, 502],
  ];
  for (const [i, [result, status]] of cases.entries()) {
    stubClaim(result);
    const ip = `198.51.100.${10 + i}`;
    const res = await webClaim(ip, { address: 's21qx', turnstileToken: 'tok' });
    assert.equal(res.status, status, JSON.stringify(result));
    assert.deepEqual(await res.json(), result);
    assert.deepEqual(claimCalls.at(-1), { identity: `web:${ip}`, address: 's21qx' });
  }
});

test('web claim: 10 requests a minute per visitor, other visitors unaffected', async () => {
  stubClaim({ ok: false, reason: 'cooldown' });
  for (let i = 0; i < 10; i++) {
    assert.equal((await webClaim('198.51.100.30', { address: 's21qx', turnstileToken: 'tok' })).status, 429);
  }
  const limited = await webClaim('198.51.100.30', { address: 's21qx', turnstileToken: 'tok' });
  assert.equal(limited.status, 429);
  assert.equal(claimCalls.length, 10); // the 11th was stopped by the rate limiter, not the faucet
  assert.equal((await webClaim('198.51.100.31', { address: 's21qx', turnstileToken: 'tok' })).status, 429);
  assert.equal(claimCalls.length, 11);
});

test('internal claim: only requests signed with the shared secret get through', async () => {
  stubClaim({ ok: true, amount: 0.5, txid: 'abc' });

  let res = await realFetch(`${base}/api/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ discordUserId: '42', address: 's21qx' }),
  });
  assert.equal(res.status, 401);

  const forged = hmac.sign('wrong-secret', { discordUserId: '42', address: 's21qx' });
  res = await realFetch(`${base}/api/claim`, { method: 'POST', headers: forged.headers, body: forged.body });
  assert.equal(res.status, 401);
  assert.equal(claimCalls.length, 0);

  const signed = hmac.sign('test-secret', { discordUserId: '42', address: 's21qx' });
  res = await realFetch(`${base}/api/claim`, { method: 'POST', headers: signed.headers, body: signed.body });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, amount: 0.5, txid: 'abc' });
  assert.deepEqual(claimCalls, [{ identity: '42', address: 's21qx' }]);

  const incomplete = hmac.sign('test-secret', { discordUserId: '42' });
  res = await realFetch(`${base}/api/claim`, { method: 'POST', headers: incomplete.headers, body: incomplete.body });
  assert.equal(res.status, 400);
});

test('a claim that throws gets a 500 instead of a hanging request', async () => {
  stubClaim(new Error('boom'));
  const res = await webClaim('198.51.100.40', { address: 's21qx', turnstileToken: 'tok' }, {}, AbortSignal.timeout(5000));
  assert.equal(res.status, 500);
});
