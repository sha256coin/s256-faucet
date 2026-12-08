const BASE_URL = 'https://api.nestex.one/cg';

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`NestEx API request failed (${res.status}): ${url}`);
  }
  return res.json();
}

/**
 * @param {string} market - e.g. "S256_USDT"
 */
async function getTicker(market) {
  const data = await fetchJson(`${BASE_URL}/tickers/${market}`);

  const lastPrice = Number(data.last_price);
  const previousPrice = Number(data.oldltp24h);
  const changePercent = previousPrice > 0 ? ((lastPrice - previousPrice) / previousPrice) * 100 : 0;

  return {
    lastPrice,
    high: Number(data.high),
    low: Number(data.low),
    changePercent,
    baseVolume: Number(data.base_volume),
    quoteVolume: Number(data.target_volume),
  };
}

// Candles come from the TradingView UDF feed behind NestEx's own trade-page
// chart. It names a market by its base coin only ("S256") and quotes it in
// USDT, and serves these candle sizes in minutes (plus daily).
const CANDLE_FEED_URL = 'https://tvdata.nestex.one';
const CANDLE_RESOLUTIONS = [5, 15, 60, 120, 240, 360, 720];

/**
 * @param {string} market - e.g. "S256_USDT"
 * @param {number} resolutionMinutes - candle size, one of CANDLE_RESOLUTIONS
 * @param {number} lookbackHours - how far back to fetch candles
 * @returns {Promise<Array<{ time: number, open: number, high: number, low: number, close: number, volume: number }>>}
 *   oldest first; time is the candle's open time in milliseconds (the feed sends seconds)
 */
async function getCandles(market, resolutionMinutes, lookbackHours) {
  const [base, quote] = market.split('_');
  if (quote !== 'USDT') {
    throw new Error(`NestEx candles are only available for USDT markets, not ${market}`);
  }
  if (!CANDLE_RESOLUTIONS.includes(resolutionMinutes)) {
    throw new Error(`NestEx has no ${resolutionMinutes}m candles (use one of ${CANDLE_RESOLUTIONS.join(', ')})`);
  }

  const to = Math.floor(Date.now() / 1000);
  const from = to - lookbackHours * 3600;
  const url = `${CANDLE_FEED_URL}/history?symbol=${encodeURIComponent(base)}&resolution=${resolutionMinutes}&from=${from}&to=${to}`;
  const data = await fetchJson(url);

  if (data.s === 'no_data') return [];
  if (data.s !== 'ok') {
    throw new Error(`NestEx candle feed returned "${data.s}"${data.errmsg ? `: ${data.errmsg}` : ''} for ${market}`);
  }

  return data.t
    .map((time, i) => ({
      time: time * 1000,
      open: Number(data.o[i]),
      high: Number(data.h[i]),
      low: Number(data.l[i]),
      close: Number(data.c[i]),
      volume: Number(data.v[i]),
    }))
    .sort((a, b) => a.time - b.time);
}

module.exports = { getTicker, getCandles };
