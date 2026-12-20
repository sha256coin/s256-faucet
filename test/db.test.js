// db.js: a web claim's IP address ("web:<ip>") is removed once the claim is
// older than the cooldown or 48 hours, whichever is longer; Discord ids and
// the public parts of a claim stay.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DISCORD_TOKEN = 'x';
process.env.DISCORD_CLIENT_ID = '1';
process.env.INTERNAL_API_SECRET = 'test-secret';
process.env.FAUCET_COOLDOWN_HOURS = '24';
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'faucet-db-test-')), 'faucet.json');
process.env.DATABASE_PATH = file;

const HOUR = 60 * 60 * 1000;
const now = Date.now();
const claim = (id, discordUserId, ageHours) => ({
  id, discordUserId, address: `s21qaddr${id}`, amount: 0.5, txid: `tx${id}`, status: 'sent', createdAt: now - ageHours * HOUR,
});
// A file written before this rule existed: old web claims still carry an IP.
fs.writeFileSync(file, JSON.stringify({
  nextId: 5,
  claims: [claim(1, 'web:198.51.100.1', 72), claim(2, 'web:198.51.100.2', 30), claim(3, '123456789', 72), claim(4, 'web:198.51.100.4', 1)],
}));

const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const read = () => JSON.parse(fs.readFileSync(file, 'utf8')).claims;

test('on start, IPs older than 48 hours are removed from the file; everything else stays', () => {
  const claims = read();
  assert.deepEqual(claims.map((c) => c.discordUserId), ['web:removed', 'web:198.51.100.2', '123456789', 'web:198.51.100.4']);
  assert.deepEqual(claims.map((c) => c.txid), ['tx1', 'tx2', 'tx3', 'tx4']);
  assert.equal(claims[0].address, 's21qaddr1');
});

test('a recent web claim still blocks the same visitor; a removed one blocks nobody', () => {
  assert.equal(db.reserveClaim('web:198.51.100.4', 's21qnew1', 24 * HOUR).allowed, false);
  assert.equal(db.reserveClaim('web:removed', 's21qnew2', 24 * HOUR).allowed, true);
});

test('IPv6: the whole /64 is one visitor; another /64 is someone else', () => {
  assert.equal(db.reserveClaim('web:2001:db8:1:2::a', 's21qv6one', 24 * HOUR).allowed, true);
  const again = db.reserveClaim('web:2001:db8:1:2:ffff:ffff:ffff:9', 's21qv6two', 24 * HOUR);
  assert.equal(again.allowed, false);
  assert.equal(again.blockedBy, 'claimer');
  assert.ok(again.retryAfterMs > 23 * HOUR);
  assert.equal(db.reserveClaim('web:2001:db8:1:3::a', 's21qv6three', 24 * HOUR).allowed, true);
});

test('the reply says whether the address or the claimer matched', () => {
  const byAddress = db.reserveClaim('web:203.0.113.9', 's21qv6one', 24 * HOUR);
  assert.deepEqual([byAddress.allowed, byAddress.blockedBy], [false, 'address']);
  // the same IPv4 written as an IPv4-mapped IPv6 address is the same visitor
  const mapped = db.reserveClaim('web:::ffff:198.51.100.4', 's21qnew3', 24 * HOUR);
  assert.deepEqual([mapped.allowed, mapped.blockedBy], [false, 'claimer']);
});

test('claimerKey: Discord ids and removed identities stay as they are', () => {
  assert.equal(db.claimerKey('123456789'), '123456789');
  assert.equal(db.claimerKey('web:removed'), 'web:removed');
  assert.equal(db.claimerKey('web:198.51.100.4'), 'web:198.51.100.4');
  assert.equal(db.claimerKey('web:2001:DB8:0001:0002::9'), 'web:2001:db8:1:2::/64');
});
