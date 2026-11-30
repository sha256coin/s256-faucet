const test = require('node:test');
const assert = require('node:assert/strict');
const { checkAndRecordAttempt } = require('../src/services/requestThrottle');

test('first attempt is allowed, a quick repeat is not, other keys are independent', () => {
  assert.equal(checkAndRecordAttempt('a', 60000).allowed, true);
  const second = checkAndRecordAttempt('a', 60000);
  assert.equal(second.allowed, false);
  assert.ok(second.retryAfterMs > 0 && second.retryAfterMs <= 60000);
  assert.equal(checkAndRecordAttempt('b', 60000).allowed, true);
});

test('allowed again once the interval has passed', async () => {
  assert.equal(checkAndRecordAttempt('c', 20).allowed, true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(checkAndRecordAttempt('c', 20).allowed, true);
});
