const express = require('express');
const helmet = require('helmet');
const config = require('../config');
const faucetApi = require('./routes/faucetApi');
const statusApi = require('./routes/statusApi');
const webClaimApi = require('./routes/webClaimApi');
const stampApi = require('./routes/stampApi');

function createServer() {
  const app = express();

  // Exactly one hop (the website server on this same host, over loopback) sits
  // in front of us and sets X-Forwarded-For to the real visitor: trust it so
  // req.ip is the visitor. Needed for per-IP identity and rate limiting on the
  // web-claim route.
  app.set('trust proxy', 'loopback');

  // JSON API only: the public pages live on the website (sha256coin.eu/faucet
  // and /timestamp), which proxies /faucet/status, /faucet/claim and /stamp/* here.
  app.use(helmet());
  app.disable('x-powered-by');

  app.get('/healthz', (req, res) => res.status(200).json({ ok: true }));

  // /faucet/* is what the website proxies. /api/claim is loopback-only (signed
  // by this app's own Discord bot) and is never proxied.
  app.use('/faucet', statusApi);
  app.use('/faucet', webClaimApi);
  // /stamp/* is proxied by the website too (sha256coin.eu/timestamp).
  app.use('/stamp', stampApi);
  app.use('/api', faucetApi);

  return app;
}

function start() {
  const app = createServer();
  // Bind to loopback only - the website (same host) proxies to this port, and
  // /api/claim in particular must never be reachable directly from the
  // internet. Don't rely on the host firewall alone for that.
  return app.listen(config.web.port, '127.0.0.1');
}

module.exports = { createServer, start };
