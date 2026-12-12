const config = require('../config');

// Asks Cloudflare whether a Turnstile token (from the widget on the page) is
// genuine and unused. Throws if Cloudflare cannot be reached.
async function verifyTurnstile(token, remoteIp) {
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret: config.turnstile.secretKey, response: token, remoteip: remoteIp }),
  });
  const data = await res.json().catch(() => null);
  return Boolean(data && data.success);
}

module.exports = { verifyTurnstile };
