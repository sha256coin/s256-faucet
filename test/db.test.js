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
