const config = require('../config');
const stampDb = require('../stampDb');
const stampWallet = require('../rpc/stampWallet');
const logger = require('../utils/logger');
const { RPC_WALLET_INSUFFICIENT_FUNDS, RPC_VERIFY_REJECTED } = require('../rpc/errorCodes');
const { checkAndRecordAttempt } = require('./requestThrottle');

// Free timestamps for sha256coin.eu/timestamp. The visitor's browser hashes
// the file (the file never leaves their computer); we write that SHA-256 into
// an OP_RETURN output, paid by the stamp wallet:
//
//   "S256" (53 32 35 36) + format version 01 + the 32-byte hash  = 37 bytes
//
// The explorer recognises exactly this layout (explorer app/stamps.js), so the
// two must change together.
const STAMP_PREFIX_HEX = '5332353601';
const HASH_RE = /^[0-9a-f]{64}$/;
const MIN_ATTEMPT_INTERVAL_MS = 5000;

function enabled() {
  return Boolean(stampWallet && config.turnstile.siteKey && config.turnstile.secretKey);
}

function normalizeHash(raw) {
  const hash = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return HASH_RE.test(hash) ? hash : null;
}

// What the page may see of a record: never the visitor's IP address.
function publicRecord(record) {
  return { hash: record.hash, txid: record.txid, status: record.status, createdAt: record.createdAt };
}

/**
 * @returns one of:
 *   { ok: true, hash, txid, createdAt, existing: false }   stamped now
 *   { ok: true, hash, txid, createdAt, existing: true }    stamped earlier, nothing sent
 *   { ok: false, reason: 'disabled' | 'invalid_hash' | 'in_progress' | 'stamps_empty' | 'busy' | 'send_failed' }
 *   { ok: false, reason: 'rate_limited' | 'visitor_limit' | 'total_limit', retryAfterMs }
 */
async function stamp(ip, rawHash) {
  if (!enabled()) return { ok: false, reason: 'disabled' };

  const hash = normalizeHash(rawHash);
  if (!hash) return { ok: false, reason: 'invalid_hash' };

  const throttle = checkAndRecordAttempt(`stamp:${ip}`, MIN_ATTEMPT_INTERVAL_MS);
  if (!throttle.allowed) return { ok: false, reason: 'rate_limited', retryAfterMs: throttle.retryAfterMs };

  const reservation = stampDb.reserve(hash, ip, config.stamp);
  if (!reservation.allowed) {
    if (reservation.reason === 'already_stamped') {
      const r = reservation.record;
      if (r.status === 'pending') return { ok: false, reason: 'in_progress' };
      return { ok: true, hash, txid: r.txid, createdAt: r.createdAt, existing: true };
    }
    return { ok: false, reason: reservation.reason, retryAfterMs: reservation.retryAfterMs };
  }

  try {
    const txid = await stampWallet.sendData(STAMP_PREFIX_HEX + hash);
    const record = stampDb.markSent(hash, txid);
    logger.info(`Stamped ${hash} (txid ${txid})`);
    return { ok: true, hash, txid, createdAt: record.createdAt, existing: false };
  } catch (err) {
    stampDb.markFailed(hash);
    const message = String(err && err.message);
    // Every stamp spends the change of the one before; the node allows only
    // 25 unconfirmed ones in a row (code -4, "...creates a chain of
    // transactions that will be rejected by the mempool"). That clears with
    // the next block.
    const chainFull =
      err.code === RPC_VERIFY_REJECTED || /too-long-mempool-chain|chain of transactions/i.test(message);
    // `send` reports an empty wallet as code -4 "The total exceeds your
    // balance..."; sendtoaddress-style calls use -6 "Insufficient funds".
    const empty =
      err.code === RPC_WALLET_INSUFFICIENT_FUNDS || /insufficient funds|exceeds your balance/i.test(message);
    if (empty && !chainFull) {
      logger.warn(`Stamp wallet is empty - could not stamp ${hash}`);
      return { ok: false, reason: 'stamps_empty' };
    }
    if (chainFull) {
      logger.warn(`Stamp wallet busy (unconfirmed chain) - could not stamp ${hash}: ${message}`);
      return { ok: false, reason: 'busy' };
    }
    logger.error(`Failed to stamp ${hash}:`, err);
    return { ok: false, reason: 'send_failed' };
  }
}

/** This service's own record for a hash (made here), or null. */
function lookup(rawHash) {
  const hash = normalizeHash(rawHash);
  if (!hash) return { ok: false, reason: 'invalid_hash' };
  const record = stampDb.findByHash(hash);
  return { ok: true, hash, record: record ? publicRecord(record) : null };
}

async function status() {
  let balance = null;
  if (enabled()) {
    try {
      balance = await stampWallet.getBalance();
    } catch (err) {
      logger.warn('Failed to fetch stamp wallet balance:', err.message);
    }
  }
  return {
    ok: true,
    enabled: enabled(),
    balance,
    feeRate: config.rpc.feeRate,
    perVisitorDaily: config.stamp.perVisitorDaily,
    totalDaily: config.stamp.totalDaily,
    usedLastDay: stampDb.countLastDay(),
    turnstileSiteKey: enabled() ? config.turnstile.siteKey : null,
  };
}

module.exports = { stamp, lookup, status, enabled, STAMP_PREFIX_HEX };
