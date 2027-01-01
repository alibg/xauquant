import assert from 'node:assert/strict';
import worker from './worker.ts';
import {
  handleCandlesRequest,
  handleDepthRequest,
  handleQuoteRequest,
  handleTradesRequest,
  MAX_CANDLES_LIMIT,
} from './shared/marketApi.ts';
import {
  aggregateCandles,
  aggregateWeeklyMondayUtc,
  calibrateCandlesToSpot,
  compute24hChange,
  sanitizeCandles,
  stitchSpotWithHistoricalTail,
} from './shared/marketCandleMath.ts';
import { isTerminalJournalStatus } from './src/quant/journalStatus.ts';
import {
  computeCandleCountdownState,
  formatCandleCountdown,
} from './src/components/chart/countdownBadge.ts';

let passed = 0;
async function testAsync(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function assertSecurityHeaders(res: Response) {
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(res.headers.get('Permissions-Policy'), 'camera=(), microphone=(), geolocation=()');
}

const mockEnv = {
  ASSETS: {
    fetch: async () => new Response('<html>ok</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
  },
};

await testAsync('Worker: /api/health returns 200 JSON with security headers', async () => {
  const res = await worker.fetch(new Request('https://example.com/api/health'), mockEnv);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assertSecurityHeaders(res);
  const body = (await res.json()) as { ok: boolean; time: string };
  assert.equal(body.ok, true);
  assert.ok(Date.parse(body.time) > 0);
});

await testAsync('Worker: unknown /api/* returns 404 JSON, non-GET returns 405, OPTIONS returns 204', async () => {
  const notFound = await worker.fetch(new Request('https://example.com/api/unknown'), mockEnv);
  assert.equal(notFound.status, 404);
  assertSecurityHeaders(notFound);

  const methodNotAllowed = await worker.fetch(
    new Request('https://example.com/api/health', { method: 'POST' }),
    mockEnv,
  );
  assert.equal(methodNotAllowed.status, 405);
  assertSecurityHeaders(methodNotAllowed);

  const preflight = await worker.fetch(
    new Request('https://example.com/api/market/quote', { method: 'OPTIONS' }),
    mockEnv,
  );
  assert.equal(preflight.status, 204);
  assertSecurityHeaders(preflight);
});

await testAsync('Worker: static assets and missing ASSETS binding preserve security headers', async () => {
  const assetRes = await worker.fetch(new Request('https://example.com/'), mockEnv);
  assert.equal(assetRes.status, 200);
  assertSecurityHeaders(assetRes);

  const missingAssets = await worker.fetch(new Request('https://example.com/'), {
    ASSETS: undefined as unknown as typeof mockEnv.ASSETS,
  });
  assert.equal(missingAssets.status, 500);
  assertSecurityHeaders(missingAssets);
});

await testAsync('Market API: rejects invalid symbols and intervals with 400', async () => {
  assert.equal(MAX_CANDLES_LIMIT, 10_000);
  const badCandlesSym = await handleCandlesRequest('BTCUSD', '1h', '100', {});
  assert.equal(badCandlesSym.status, 400);
  const badCandlesInt = await handleCandlesRequest('XAUUSD', '99m', '100', {});
  assert.equal(badCandlesInt.status, 400);
  const badLimit = await handleCandlesRequest('XAUUSD', '15m', 'abc', {});
  assert.equal(badLimit.status, 400);
  assert.ok('error' in badLimit.body && badLimit.body.error.includes('10000'));
  const badQuote = await handleQuoteRequest('EURUSD', {});
  assert.equal(badQuote.status, 400);
  const badDepth = await handleDepthRequest('INVALID', {});
  assert.equal(badDepth.status, 400);
  const badTrades = await handleTradesRequest('INVALID', {});
  assert.equal(badTrades.status, 400);
});

await testAsync('Candle math: sanitizeCandles filters invalid bars, fixes wicks, dedupes, sorts', () => {
  const clean = sanitizeCandles([
    { time: 200.8, open: 2650, high: 2648, low: 2655, close: 2652, volume: -5 },
    { time: 100, open: 2640, high: 2645, low: 2639, close: 2642, volume: 10 },
    { time: 100, open: 2641, high: 2646, low: 2638, close: 2644, volume: 20 },
    { time: 300, open: NaN, high: 2650, low: 2640, close: 2645, volume: 1 },
    { time: 400, open: -1, high: 2650, low: 2640, close: 2645, volume: 1 },
  ]);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].time, 100);
  assert.equal(clean[0].close, 2644);
  assert.equal(clean[1].time, 200);
  assert.equal(clean[1].high, 2652);
  assert.equal(clean[1].low, 2650);
  assert.equal(clean[1].volume, 0);
});

await testAsync('Candle math: aggregation, Monday UTC weekly bucket, and 24h change', () => {
  const base = 1_704_067_200; // 2024-01-01 00:00:00 UTC (Monday)
  const bars = [
    { time: base, open: 2600, high: 2610, low: 2595, close: 2605, volume: 10 },
    { time: base + 3600, open: 2605, high: 2620, low: 2602, close: 2615, volume: 20 },
  ];
  const agg4h = aggregateCandles(bars, 14400);
  assert.equal(agg4h.length, 1);
  assert.equal(agg4h[0].high, 2620);
  assert.equal(agg4h[0].low, 2595);
  assert.equal(agg4h[0].volume, 30);

  const weekly = aggregateWeeklyMondayUtc([
    { time: base, open: 2600, high: 2610, low: 2590, close: 2605, volume: 10 },
    { time: base + 2 * 86400, open: 2605, high: 2630, low: 2600, close: 2626, volume: 15 },
  ]);
  assert.equal(weekly.length, 1);
  assert.equal(weekly[0].time, base);
  assert.equal(weekly[0].close, 2626);

  assert.equal(compute24hChange(weekly, '1w'), 0);
  assert.equal(
    compute24hChange(
      [
        { time: base, open: 100, high: 100, low: 100, close: 100, volume: 1 },
        { time: base + 86400, open: 102, high: 102, low: 102, close: 102, volume: 1 },
      ],
      '1h',
    ),
    2,
  );
});

await testAsync('Candle math: basis calibration guards >5% outliers & stitches spot tail accurately', () => {
  const base = 1_704_067_200;
  const spot = [{ time: base + 7200, open: 2700, high: 2705, low: 2698, close: 2700, volume: 20 }];
  const tail = [
    { time: base, open: 2680, high: 2690, low: 2675, close: 2685, volume: 10 },
    { time: base + 3600, open: 2685, high: 2695, low: 2682, close: 2690, volume: 10 },
    { time: base + 7200, open: 2690, high: 2700, low: 2688, close: 2695, volume: 10 },
  ];
  const stitched = stitchSpotWithHistoricalTail(spot, tail, '1h', 5, 2);
  assert.equal(stitched.stitched, true);
  assert.equal(stitched.candles.length, 3);
  assert.equal(stitched.candles[2].close, 2700);

  const outlier = calibrateCandlesToSpot(spot, 3500, 2);
  assert.equal(outlier.applied, false);

  const validCal = calibrateCandlesToSpot(spot, 2727, 2);
  assert.equal(validCal.applied, true);
  assert.equal(validCal.candles[0].close, 2727);
});

await testAsync('Journal status helper marks terminal states accurately', () => {
  assert.equal(isTerminalJournalStatus('WIN'), true);
  assert.equal(isTerminalJournalStatus('LOSS'), true);
  assert.equal(isTerminalJournalStatus('BREAKEVEN'), true);
  assert.equal(isTerminalJournalStatus('OPEN'), false);
  assert.equal(isTerminalJournalStatus('PLANNED'), false);
});

await testAsync('Candle countdown formats intraday/HTF durations and handles rollover/closed state', () => {
  assert.equal(formatCandleCountdown(9), '00:09');
  assert.equal(formatCandleCountdown(272), '04:32');
  assert.equal(formatCandleCountdown(3661), '01:01:01');
  assert.equal(formatCandleCountdown(90060), '1d 01:01');

  const base = 1_704_067_200;
  const open15m = computeCandleCountdownState('15m', base, base + 892);
  assert.equal(open15m.text, '00:08');
  assert.equal(open15m.isUrgent, true);
  assert.equal(open15m.isClosed, false);

  const rollover = computeCandleCountdownState('15m', base, base + 920);
  assert.equal(rollover.text, '00:00');
  assert.equal(rollover.isClosed, false);

  const closed = computeCandleCountdownState('15m', base, base + 1200);
  assert.equal(closed.text, 'CLOSED');
  assert.equal(closed.isClosed, true);
});

console.log(`\nALL ${passed} MARKET API, WORKER & MATH TESTS PASSED.`);
