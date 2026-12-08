const test = require('node:test');
const assert = require('node:assert/strict');
const nestex = require('../src/services/nestexClient');

function stubFetch(body) {
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, json: async () => body };
  };
  return calls;
}

test('candles come from the chart feed by base coin, in milliseconds, oldest first', async () => {
  const calls = stubFetch({
    s: 'ok',
    t: [1800000900, 1800000000],
    o: [0.0019, 0.0018],
    h: [0.002, 0.00185],
    l: [0.0018, 0.0017],
    c: [0.00195, 0.0019],
    v: [10, 20],
  });

  const candles = await nestex.getCandles('S256_USDT', 15, 48);

  assert.match(calls[0], /^https:\/\/tvdata\.nestex\.one\/history\?symbol=S256&resolution=15&from=\d+&to=\d+$/);
  const [, from, to] = calls[0].match(/from=(\d+)&to=(\d+)/).map(Number);
  assert.equal(to - from, 48 * 3600);
  assert.deepEqual(candles, [
    { time: 1800000000000, open: 0.0018, high: 0.00185, low: 0.0017, close: 0.0019, volume: 20 },
    { time: 1800000900000, open: 0.0019, high: 0.002, low: 0.0018, close: 0.00195, volume: 10 },
  ]);
});

test('no_data is an empty list, an error status throws', async () => {
  stubFetch({ s: 'no_data' });
  assert.deepEqual(await nestex.getCandles('S256_USDT', 15, 48), []);

  stubFetch({ s: 'error', errmsg: 'bad symbol' });
  await assert.rejects(nestex.getCandles('S256_USDT', 15, 48), /bad symbol/);
});

test('markets and candle sizes the feed does not serve are refused before any request', async () => {
  const calls = stubFetch({ s: 'ok', t: [], o: [], h: [], l: [], c: [], v: [] });
  await assert.rejects(nestex.getCandles('S256_BTC', 15, 48), /USDT markets/);
  await assert.rejects(nestex.getCandles('S256_USDT', 30, 48), /no 30m candles/);
  assert.equal(calls.length, 0);
});
