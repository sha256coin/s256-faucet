const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { isStructurallyValidAddress, extractAddress } = require('../src/services/addressValidator');

const BECH32 = 's21q8rnw3lt5yymrua4wfrjvvma6zdlhrn67ys3chl'; // the faucet's own top-up address

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58check(version, payload20) {
  const body = Buffer.concat([Buffer.from([version]), payload20]);
  const sum = crypto.createHash('sha256').update(crypto.createHash('sha256').update(body).digest()).digest().subarray(0, 4);
  let n = BigInt('0x' + Buffer.concat([body, sum]).toString('hex'));
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  return out;
}
const LEGACY = base58check(63, Buffer.alloc(20, 7)); // S256 P2PKH prefix 63, starts with S

test('accepts a real S256 bech32 address and a legacy S... address', () => {
  assert.equal(isStructurallyValidAddress(BECH32), true);
  assert.equal(LEGACY[0], 'S');
  assert.equal(isStructurallyValidAddress(LEGACY), true);
});

test('rejects a bad checksum, empty input and non-strings', () => {
  assert.equal(isStructurallyValidAddress(BECH32.slice(0, -1) + (BECH32.endsWith('l') ? 'q' : 'l')), false);
  assert.equal(isStructurallyValidAddress(LEGACY.slice(0, -1) + (LEGACY.endsWith('A') ? 'B' : 'A')), false);
  assert.equal(isStructurallyValidAddress(''), false);
  assert.equal(isStructurallyValidAddress(null), false);
  assert.equal(isStructurallyValidAddress(42), false);
});

test('rejects mixed-case bech32', () => {
  assert.equal(isStructurallyValidAddress('S' + BECH32.slice(1)), false);
});

test('extractAddress finds an address inside surrounding text', () => {
  assert.equal(extractAddress(`here's my address: ${BECH32} thanks!`), BECH32);
  assert.equal(extractAddress(`<${LEGACY}>`), LEGACY);
});

test('extractAddress returns null when there is none', () => {
  assert.equal(extractAddress('no address here'), null);
  assert.equal(extractAddress(undefined), null);
});
