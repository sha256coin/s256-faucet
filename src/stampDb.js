const path = require('node:path');
const fs = require('node:fs');
const config = require('./config');

// Records of the timestamps this service made, in a JSON file next to the
// faucet's (same approach as db.js: synchronous, atomic writes, so the
// check-then-reserve below cannot interleave with another request).
//
// A record: { hash, txid, status: 'pending' | 'sent' | 'failed', ip, createdAt }.
// The visitor's IP address is only needed for the 24-hour limit, so it is
// removed from records older than IP_KEEP_MS.

const DAY_MS = 24 * 60 * 60 * 1000;
const IP_KEEP_MS = 2 * DAY_MS;

let stamps = [];
let loadedFrom = null;

function load() {
  if (loadedFrom === config.stamp.dbPath) return;
  loadedFrom = config.stamp.dbPath;
  fs.mkdirSync(path.dirname(config.stamp.dbPath), { recursive: true });
  stamps = fs.existsSync(config.stamp.dbPath)
    ? JSON.parse(fs.readFileSync(config.stamp.dbPath, 'utf8')).stamps || []
    : [];
}

function persist() {
  const cutoff = Date.now() - IP_KEEP_MS;
  for (const s of stamps) {
    if (s.ip && s.createdAt < cutoff) delete s.ip;
  }
  // Failed attempts carry no information worth keeping once they no longer
  // count toward anything.
  stamps = stamps.filter((s) => s.status !== 'failed' || s.createdAt >= cutoff);
  const tmpPath = `${config.stamp.dbPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify({ stamps }));
  fs.renameSync(tmpPath, config.stamp.dbPath);
}

/** The record of a stamp already made (or being made) for this hash, if any. */
function findByHash(hash) {
  load();
  return stamps.find((s) => s.hash === hash && (s.status === 'sent' || s.status === 'pending')) || null;
}

/**
 * Reserves a stamp for `hash` unless a limit is reached. Pending stamps count
 * toward the limits like sent ones (see db.js reserveClaim for why); failed
 * ones do not.
 *
 * Returns one of:
 *   { allowed: true }
 *   { allowed: false, reason: 'already_stamped', record }
 *   { allowed: false, reason: 'visitor_limit', retryAfterMs }
 *   { allowed: false, reason: 'total_limit', retryAfterMs }
 */
function reserve(hash, ip, { perVisitorDaily, totalDaily }) {
  load();
  const existing = findByHash(hash);
  if (existing) return { allowed: false, reason: 'already_stamped', record: existing };

  const now = Date.now();
  const recent = stamps.filter((s) => s.status !== 'failed' && s.createdAt > now - DAY_MS);
  // The slot frees up when the oldest stamp that keeps the count at the limit
  // turns 24 hours old. A limit of 0 never frees up.
  const retryAfter = (list, limit) =>
    limit > 0 ? Math.max(list[list.length - limit].createdAt + DAY_MS - now, 0) : DAY_MS;

  const mine = recent.filter((s) => s.ip === ip);
  if (mine.length >= perVisitorDaily) {
    return { allowed: false, reason: 'visitor_limit', retryAfterMs: retryAfter(mine, perVisitorDaily) };
  }
  if (recent.length >= totalDaily) {
    return { allowed: false, reason: 'total_limit', retryAfterMs: retryAfter(recent, totalDaily) };
  }

  stamps.push({ hash, txid: null, status: 'pending', ip, createdAt: now });
  persist();
  return { allowed: true };
}

function markSent(hash, txid) {
  const record = stamps.find((s) => s.hash === hash && s.status === 'pending');
  record.txid = txid;
  record.status = 'sent';
  persist();
  return record;
}

function markFailed(hash) {
  const record = stamps.find((s) => s.hash === hash && s.status === 'pending');
  record.status = 'failed';
  persist();
}

/** Stamps made (or in progress) in the last 24 hours, by everyone. */
function countLastDay() {
  load();
  const cutoff = Date.now() - DAY_MS;
  return stamps.filter((s) => s.status !== 'failed' && s.createdAt > cutoff).length;
}

module.exports = { findByHash, reserve, markSent, markFailed, countLastDay, DAY_MS, IP_KEEP_MS };
