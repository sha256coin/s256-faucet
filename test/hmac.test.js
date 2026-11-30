const test = require('node:test');
const assert = require('node:assert/strict');
const { sign, verify } = require('../src/security/hmac');

const SECRET = 'test-secret';

test('a signed body verifies', () => {
  const { body, headers } = sign(SECRET, { a: 1 });
  assert.deepEqual(verify(SECRET, body, headers['x-faucet-timestamp'], headers['x-faucet-signature']), { valid: true });
});

test('a changed body, wrong secret or missing headers fail', () => {
  const { body, headers } = sign(SECRET, { a: 1 });
  const ts = headers['x-faucet-timestamp'];
  const sig = headers['x-faucet-signature'];
  assert.equal(verify(SECRET, body.replace('1', '2'), ts, sig).reason, 'bad_signature');
  assert.equal(verify('other', body, ts, sig).reason, 'bad_signature');
  assert.equal(verify(SECRET, body, undefined, sig).reason, 'missing_signature_headers');
});

test('an old timestamp is rejected', () => {
  const { body, headers } = sign(SECRET, { a: 1 });
  const old = String(Date.now() - 10 * 60 * 1000);
  assert.equal(verify(SECRET, body, old, headers['x-faucet-signature']).reason, 'stale_timestamp');
});
