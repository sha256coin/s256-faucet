require('dotenv').config({ quiet: true });

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function num(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Environment variable ${name} must be a number, got "${value}"`);
  }
  return parsed;
}

const rpcConfigured = Boolean(
  process.env.S256_RPC_HOST && process.env.S256_RPC_USER && process.env.S256_RPC_PASS
);

module.exports = {
  discord: {
    token: required('DISCORD_TOKEN'),
    clientId: required('DISCORD_CLIENT_ID'),
    guildId: process.env.DISCORD_GUILD_ID || null,
  },
  web: {
    port: num('PORT', 3000),
    publicBaseUrl: process.env.PUBLIC_BASE_URL || `http://localhost:${num('PORT', 3000)}`,
  },
  internalApiSecret: required('INTERNAL_API_SECRET'),
  rpc: {
    configured: rpcConfigured,
    host: process.env.S256_RPC_HOST || '127.0.0.1',
    port: num('S256_RPC_PORT', 25332),
    user: process.env.S256_RPC_USER || '',
    pass: process.env.S256_RPC_PASS || '',
    wallet: process.env.S256_RPC_WALLET || '',
    walletPassphrase: process.env.S256_RPC_WALLET_PASSPHRASE || '',
    // sat/vB used for every faucet send (node fee estimation is unavailable)
    feeRate: num('S256_FEE_RATE', 1),
  },
  faucet: {
    minAmount: num('FAUCET_MIN_AMOUNT', 0.01),
    maxAmount: num('FAUCET_MAX_AMOUNT', 1),
    cooldownHours: num('FAUCET_COOLDOWN_HOURS', 24),
    topupAddress: process.env.FAUCET_TOPUP_ADDRESS || '',
  },
  // Optional: web-form claiming (see src/web/routes/webClaimApi.js) stays
  // disabled - the form shows a "not available" message - until both of
  // these are set. Deliberately not required() so deploying this feature
  // doesn't crash-loop the app before Cloudflare Turnstile is configured.
  turnstile: {
    siteKey: process.env.TURNSTILE_SITE_KEY || '',
    secretKey: process.env.TURNSTILE_SECRET_KEY || '',
  },
  db: {
    path: process.env.DATABASE_PATH || './data/faucet.json',
  },
  // Optional: free timestamps for the sha256coin.eu/timestamp page (see
  // src/services/stampService.js). Paid from its own wallet in the same node,
  // so the faucet's balance is never touched. Off until STAMP_RPC_WALLET and
  // both Turnstile keys are set.
  stamp: {
    wallet: process.env.STAMP_RPC_WALLET || '',
    walletPassphrase: process.env.STAMP_RPC_WALLET_PASSPHRASE || '',
    // Stamps one visitor (IP address) may make in 24 hours.
    perVisitorDaily: num('STAMP_PER_VISITOR_DAILY', 3),
    // Stamps everyone together may make in 24 hours: a cap on what a
    // determined abuser with many addresses could cost.
    totalDaily: num('STAMP_TOTAL_DAILY', 100),
    dbPath: process.env.STAMP_DATABASE_PATH || './data/stamps.json',
  },
  // Optional: shown in /faucet-help and on the /faucet page (only when set) for
  // people who want to support development rather than just refill the
  // faucet wallet. The BTC/BCH addresses are web-page-only (kept out of
  // /faucet-help to keep the Discord embed short).
  devFundAddress: process.env.DEV_FUND_ADDRESS || '',
  devFundBtcAddress: process.env.DEV_FUND_ADDRESS_BTC || '',
  devFundBchAddress: process.env.DEV_FUND_ADDRESS_BCH || '',
  // Optional: daily technical-analysis post (see src/services/taService.js).
  // Stays off - the scheduler and /post-ta command both no-op - until
  // TA_ENABLED=true and both TA_CHANNEL_ID and ANTHROPIC_API_KEY are set.
  // The explicit switch keeps it off on a server that already has the
  // channel and key in its .env. Deliberately not required() so deploying
  // this feature can't crash-loop the app before it's configured.
  ta: {
    enabled:
      process.env.TA_ENABLED === 'true' && Boolean(process.env.TA_CHANNEL_ID && process.env.ANTHROPIC_API_KEY),
    channelId: process.env.TA_CHANNEL_ID || '',
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
    market: process.env.TA_MARKET || 'S256_USDT',
    resolutionMinutes: num('TA_RESOLUTION_MINUTES', 15),
    lookbackHours: num('TA_LOOKBACK_HOURS', 48),
    cron: process.env.TA_CRON || '0 9,15 * * *',
    // Deletes the bot's own TA posts older than this from the channel, on
    // its own schedule below - independent of TA_CRON so bumping how often
    // updates are posted never requires touching retention separately.
    cleanupDays: num('TA_CLEANUP_DAYS', 7),
    cleanupCron: process.env.TA_CLEANUP_CRON || '0 2 * * *',
  },
  // Optional: live price shown as the name of a (locked) voice channel,
  // refreshed on a cron schedule (see src/discord/scheduler.js). Discord
  // rate-limits channel renames to ~2 per 10 minutes, so keep the interval
  // at 10 minutes or higher. Each exchange is its own independently
  // optional block - add more (e.g. nestex) the same way once configured.
  priceTicker: {
    cron: process.env.PRICE_TICKER_CRON || '*/10 * * * *',
    nestex: {
      enabled: Boolean(process.env.PRICE_TICKER_NESTEX_CHANNEL_ID),
      channelId: process.env.PRICE_TICKER_NESTEX_CHANNEL_ID || '',
      market: process.env.PRICE_TICKER_NESTEX_MARKET || 'S256_USDT',
      label: process.env.PRICE_TICKER_NESTEX_LABEL || 'NestEx',
    },
  },
};
