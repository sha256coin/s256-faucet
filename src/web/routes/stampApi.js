const express = require('express');
const rateLimit = require('express-rate-limit');
const stampService = require('../../services/stampService');
const logger = require('../../utils/logger');
const { verifyTurnstile } = require('../turnstile');

const router = express.Router();

// Public, like the web faucet claim: the website proxies /stamp/* here and
// sets X-Forwarded-For to the visitor. Creating a stamp costs a (tiny) fee,
// so it needs Turnstile plus the per-visitor and total daily limits in
// stampService; reading is free.
const readLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const createLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

router.get('/status', readLimiter, async (req, res) => {
  res.status(200).json(await stampService.status());
});

router.get('/lookup/:hash', readLimiter, (req, res) => {
  const result = stampService.lookup(req.params.hash);
  res.status(result.ok ? 200 : 400).json(result);
});

const STATUS_BY_REASON = {
  disabled: 503,
  invalid_hash: 400,
  in_progress: 409,
  rate_limited: 429,
  visitor_limit: 429,
  total_limit: 429,
  stamps_empty: 503,
  busy: 503,
  send_failed: 502,
};

router.post('/create', createLimiter, express.json({ limit: '2kb' }), async (req, res) => {
  if (!stampService.enabled()) {
    return res.status(503).json({ ok: false, reason: 'disabled' });
  }

  const { hash, turnstileToken } = req.body || {};
  if (typeof hash !== 'string' || typeof turnstileToken !== 'string' || !turnstileToken) {
    return res.status(400).json({ ok: false, reason: 'bad_request' });
  }

  let captchaOk;
  try {
    captchaOk = await verifyTurnstile(turnstileToken, req.ip);
  } catch (err) {
    logger.error('Turnstile verification request failed:', err);
    return res.status(502).json({ ok: false, reason: 'captcha_unavailable' });
  }
  if (!captchaOk) {
    return res.status(400).json({ ok: false, reason: 'captcha_failed' });
  }

  const result = await stampService.stamp(req.ip, hash);
  res.status(result.ok ? 200 : STATUS_BY_REASON[result.reason] || 502).json(result);
});

module.exports = router;
