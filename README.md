# s256-faucet

The SHA256Coin (S256) faucet. It gives a small random amount of S256 to anyone who asks, once per day,
from a dedicated faucet wallet. There are two ways to claim:

- **Discord:** `/faucet address:<your address>`
- **Website:** the page at [sha256coin.eu/faucet](https://sha256coin.eu/faucet), protected by a
  Cloudflare Turnstile check

The public page is part of the website repo. This repo is the service behind it: the Discord commands, the
claim rules, and a small JSON API that the website proxies to.

## Commands

- `/faucet address:<...>` - claim coins. The address field tolerates extra text around it ("here's my address:
  s21q... thanks!"); it picks out the first structurally valid address.
- `/faucet-help` - usage, amounts, cooldown, and the faucet's current balance and top-up address (only you see it).
- `/faucet-setup` (needs Manage Server) - posts the same information in the current channel and pins it, replacing
  the bot's earlier pinned copy. The bot needs Send Messages, Manage Messages and **Pin Messages** in that channel.
  The pinned copy is not refreshed by itself, so run it again after changing amounts or the cooldown.
- `/post-ta` - posts the technical-analysis chart on demand (see *Technical analysis* below).

## Rules

- Amount: random between `FAUCET_MIN_AMOUNT` and `FAUCET_MAX_AMOUNT` (default 0.01 to 1 S256), 8 decimals.
- Cooldown: `FAUCET_COOLDOWN_HOURS` (default 24), per Discord user (or per visitor IP on the web) **and** per
  destination address, whichever was used more recently. A failed send does not use up the cooldown.
- A short throttle (5 s) stops one user from hammering the command.
- A web claim's identity is the visitor's IP address (`web:<ip>`). It is replaced with `web:removed` once the
  claim is older than the cooldown or 48 hours, whichever is longer, and it is never written to the log. The
  website's privacy policy promises this.
- Every send uses the explicit fee rate `S256_FEE_RATE` (default 1 sat/vB). The node cannot estimate fees on a
  quiet chain and has no fallback fee, so a plain `sendtoaddress` fails.

Settings are read from `.env` when the service starts. Changing them needs a restart, and the website page and
the Discord commands pick them up from there.

## Timestamps

The service also makes free timestamps for the page at
[sha256coin.eu/timestamp](https://sha256coin.eu/timestamp). The visitor's browser computes the SHA-256 of a file
(the file is never uploaded) and sends only that hash. This service writes it into an OP_RETURN output, paid from
its own wallet (`STAMP_RPC_WALLET`), at the same `S256_FEE_RATE` as the faucet:

```
6a 25 53 32 35 36 01 <32-byte SHA-256>
OP_RETURN, push 37 bytes: "S256", format version 01, the hash
```

The explorer recognises exactly this layout (`app/stamps.js` there) and answers `/api/stamp/<hash>`, so the two
must change together.

- `GET /stamp/status` - whether stamping is on, the stamp wallet's balance, the limits and the Turnstile site key.
- `POST /stamp/create` `{ hash, turnstileToken }` - makes a stamp. A hash this service already stamped is answered
  with the existing stamp (`existing: true`) and costs nothing.
- `GET /stamp/lookup/<hash>` - this service's own record of a stamp (txid, time), to show a stamp before its block
  is mined. The explorer is the source of truth once it is.

Rules: Turnstile on every create; `STAMP_PER_VISITOR_DAILY` per visitor IP (default 3) and `STAMP_TOTAL_DAILY` for
everyone together (default 100) per 24 hours; one attempt per 5 s per visitor; a failed stamp does not count.
Records are kept in `STAMP_DATABASE_PATH`; the visitor's IP is removed from a record after 48 hours.

Costs: one stamp is about 170 vB, so 0.0000017 S256 at 1 sat/vB. Each stamp spends the change of the one before,
and the node accepts at most 25 unconfirmed transactions in such a chain: from a wallet holding a single coin, the
26th stamp within one block is refused (`busy`, try again after the next block). Several separate coins in the
stamp wallet raise that ceiling.

## Layout

```
src/
  index.js              starts the web server and the Discord bot
  config.js             environment settings
  db.js                 claim records in a JSON file (atomic writes)
  discord/              bot, slash commands, embeds, schedulers (TA post, price ticker)
  rpc/                  node RPC client (S256) and a mock used when no RPC is configured
  services/             claim rules, address checks, throttle, market data, TA
  security/hmac.js      signs the bot-to-API request
  stampDb.js            timestamp records in a JSON file
  web/                  JSON API: /faucet/status, /faucet/claim, /stamp/* (public), /api/claim (loopback only)
  utils/
test/                   unit tests (npm test)
```

## How it fits together

One Node process with two halves that talk over a signed loopback API:

- The **Discord bot** collects the address, signs the request (HMAC) and posts it to `/api/claim` on this same
  process. That route is never exposed publicly.
- The **web API** listens on `127.0.0.1:PORT` only. The website server (`sha256coin.eu`, same machine) proxies
  `GET /faucet/status` and `POST /faucet/claim` to it and sets `X-Forwarded-For` to the real visitor, which is the
  only hop the faucet trusts. Web claims need Turnstile: they stay off until both `TURNSTILE_SITE_KEY` and
  `TURNSTILE_SECRET_KEY` are set.
- **Claims** go through one function (`services/faucetService.js`) for both paths. The cooldown check and the
  reservation are one synchronous step, so two simultaneous claims cannot both succeed.
- **Without RPC settings** the service uses a mock client that logs what it would send, so the flow can be tried
  without a node.

Addresses are checked locally for structure (Base58Check or Bech32), then by the node's own `validateaddress`
before anything is sent. S256 addresses start with `S` (legacy) or `s21q` (bech32).

## Setup

1. Use the Discord application of the existing bot, or create one. It needs the `applications.commands` scope.
2. `npm install`
3. Copy `.env.example` to `.env` and fill it in. Generate `INTERNAL_API_SECRET` with
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   The RPC user needs access to a funded wallet: set `S256_RPC_WALLET` to its name.
4. `npm run deploy-commands` registers the slash commands (on `DISCORD_GUILD_ID` they appear at once, globally
   it can take an hour).
5. `npm start` (or pm2: `pm2 start ecosystem.config.js`)

`npm test` runs the unit tests. Never commit `.env`; it holds the bot token and RPC login.

## Deployment

Pushing to `main` runs the tests, then `.github/workflows/deploy.yml` connects to the server with a restricted key
whose forced command (`~/bin/deploy-faucet`) runs one fixed deploy and nothing else: `git pull --ff-only`,
`npm install --omit=dev`, `pm2 restart s256-faucet`. The key gives no shell and cannot write files, and the server's
host key is pinned in the workflow. The deploy never touches `.env`, `data/` or `node_modules/`.
Repo secrets: `VPS_IP`, `VPS_PORT`, `VPS_USER`, `VPS_SSH_KEY`.

## Technical analysis and price ticker (optional)

Both are off unless configured, and both read from NestEx. The TA post charts S256/USDT candles from NestEx's
chart feed and adds AI commentary; it needs `TA_ENABLED=true`, `TA_CHANNEL_ID` and an Anthropic key, and is not
switched on yet. The price ticker renames a channel to show the NestEx price (`PRICE_TICKER_NESTEX_CHANNEL_ID`).

## License

MIT, see [LICENSE](LICENSE).
