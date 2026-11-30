const test = require('node:test');
const assert = require('node:assert/strict');
const { randomAmount } = require('../src/utils/random');

test('amounts stay inside [min, max] and have at most 8 decimals', () => {
  for (let i = 0; i < 2000; i++) {
    const a = randomAmount(0.01, 1);
    assert.ok(a >= 0.01 && a <= 1, `out of range: ${a}`);
    assert.ok(/^\d+(\.\d{1,8})?$/.test(String(a)), `too many decimals: ${a}`);
  }
});

test('actually varies', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) seen.add(randomAmount(0.01, 1));
  assert.ok(seen.size > 40);
});

test('refuses max <= min', () => {
  assert.throws(() => randomAmount(1, 1));
  assert.throws(() => randomAmount(2, 1));
});
