const path = require('node:path');
const fs = require('node:fs');
const { ipKeyGenerator } = require('express-rate-limit');
const config = require('./config');

// Dependency-free JSON-file store instead of node:sqlite (which needs
// Node >= 22.5): this keeps the faucet deployable on whatever Node version
// the host already runs for other apps, no native/optional deps either.
// Node is single-threaded and every mutation here is synchronous with no
// awaits in between, so reserveClaim's check-then-insert is just as atomic
// as a SQLite transaction would be - nothing can interleave.

fs.mkdirSync(path.dirname(config.db.path), { recursive: true });

let nextId = 1;
let claims = [];

if (fs.existsSync(config.db.path)) {
  const raw = JSON.parse(fs.readFileSync(config.db.path, 'utf8'));
  nextId = raw.nextId || 1;
  claims = raw.claims || [];
}

// A web claim's identity is the visitor's IP address ("web:<ip>"). It is only
// needed while it can block a new claim (the cooldown), so it is replaced once
// the record is older than the cooldown or 48 hours, whichever is longer. The
// address, amount and txid stay: they are public on the blockchain anyway.
const IP_KEEP_MS = 48 * 60 * 60 * 1000;
const WEB_IDENTITY_REMOVED = 'web:removed';

function forgetOldIps() {
  const cutoff = Date.now() - Math.max(IP_KEEP_MS, config.faucet.cooldownHours * 60 * 60 * 1000);
  for (const c of claims) {
    if (c.createdAt < cutoff && typeof c.discordUserId === 'string' && c.discordUserId.startsWith('web:') &&
        c.discordUserId !== WEB_IDENTITY_REMOVED) {
      c.discordUserId = WEB_IDENTITY_REMOVED;
    }
  }
}

/**
 * Who a claim counts against. A Discord user is their id. A web visitor is
 * their IP, but for IPv6 the whole /64: one home or phone gets a /64 and can
 * pick any address in it, so comparing full IPv6 addresses let one visitor
 * claim again and again (2026-12-19: 15 claims from one /64 in 14 minutes).
 * IPv4 (also written as ::ffff:a.b.c.d) stays the single address.
 */
function claimerKey(identity) {
  if (typeof identity !== 'string' || !identity.startsWith('web:') || identity === WEB_IDENTITY_REMOVED) {
    return identity;
  }
  try {
    return `web:${ipKeyGenerator(identity.slice(4), 64)}`;
  } catch {
    return identity;
  }
}

function persist() {
  forgetOldIps();
  const tmpPath = `${config.db.path}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify({ nextId, claims }));
  fs.renameSync(tmpPath, config.db.path); // atomic on POSIX, avoids a torn file on crash mid-write
}

/**
 * Checks the cooldown window and, if clear, reserves a pending claim.
 * 'pending' rows must count too, not just 'sent': two near-simultaneous
 * claims each run their synchronous reserve-check before either has
 * finished the async RPC call that would flip it to 'sent', so checking
 * only 'sent' would let both through. A 'failed' claim intentionally does
 * NOT block - it frees the cooldown slot for a retry.
 *
 * Returns { allowed: true, claimId } or { allowed: false, retryAfterMs, blockedBy },
 * blockedBy = 'address' (that address claimed) or 'claimer' (that Discord user
 * or web visitor claimed, with another address).
 */
function reserveClaim(discordUserId, address, cooldownMs) {
  const cutoff = Date.now() - cooldownMs;
  const claimer = claimerKey(discordUserId);

  let mostRecentBlocking = null;
  let addressBlocked = false;
  for (const c of claims) {
    if (
      (c.status === 'sent' || c.status === 'pending') &&
      c.createdAt > cutoff &&
      (claimerKey(c.discordUserId) === claimer || c.address === address)
    ) {
      if (c.address === address) addressBlocked = true;
      if (!mostRecentBlocking || c.createdAt > mostRecentBlocking.createdAt) mostRecentBlocking = c;
    }
  }

  if (mostRecentBlocking) {
    const retryAfterMs = mostRecentBlocking.createdAt + cooldownMs - Date.now();
    return {
      allowed: false,
      retryAfterMs: Math.max(retryAfterMs, 0),
      blockedBy: addressBlocked ? 'address' : 'claimer',
    };
  }

  const claim = {
    id: nextId++,
    discordUserId,
    address,
    amount: null,
    txid: null,
    status: 'pending',
    createdAt: Date.now(),
  };
  claims.push(claim);
  persist();
  return { allowed: true, claimId: claim.id };
}

function markClaimSent(claimId, amount, txid) {
  const claim = claims.find((c) => c.id === claimId);
  claim.amount = amount;
  claim.txid = txid;
  claim.status = 'sent';
  persist();
}

function markClaimFailed(claimId) {
  const claim = claims.find((c) => c.id === claimId);
  claim.status = 'failed';
  persist();
}

function close() {
  // Every mutation persists synchronously already; nothing to flush.
}

// Records written before IPs were removed after 48 hours: clean them now.
if (claims.length) persist();

module.exports = { reserveClaim, markClaimSent, markClaimFailed, close, claimerKey };
