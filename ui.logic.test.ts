import assert from 'node:assert/strict';
import {
  computeGoldMacroBias,
  parseCftcCotGold,
  parseYahooMacroSeries,
} from './shared/macroData.ts';
import {
  evaluateNewsLockout,
  parseEconomicCalendarFeed,
} from './shared/newsCalendar.ts';
import {
  computeCandleCountdownState,
  getNewYorkUtcOffsetHours,
  getNextGoldDailyRolloverSec,
  getNextGoldWeeklyCloseSec,
  isGoldSpotWeekendClosed,
} from './src/components/chart/countdownBadge.ts';
import { hydrateSettingsMap } from './src/lib/storage.ts';
import {
  DEEP_LOOKBACK_BARS,
  DEEP_READY_THRESHOLD,
  evaluateTrainingMaturity,
  formatTrainingSpan,
} from './src/quant/trainingStatus.ts';
import {
  aggregateWeeklyBars,
  normalizeDerivAppId,
  parseDerivCandlesPayload,
} from './shared/derivCandles.ts';
import { isCandleStillForming } from './src/quant/engineMetrics.ts';
import {
  getFeedFamily,
  MAX_BARS_PER_SERIES,
  MAX_SUBBAR_1M_SERIES,
  mergeArchiveCandles,
  resolveArchiveMerge,
  upsertArchivedSeries,
} from './src/services/historicalArchive.ts';
import {
  computeAutoBacktestSuite,
  parseDukascopyTickFile,
  resolveDukascopyFeedUrl,
  verifyTradesWithSubBars,
  verifyTradesWithTicks,
} from './src/quant/precisionBacktest.ts';
import { createInitialBayesianState } from './src/quant/bayesianMarkov.ts';
import type { BacktestMetrics, BacktestResult, BacktestTrade } from './src/quant/types.ts';

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS [ui.logic]: ${name}`);
}

check('1. New York DST offset switches accurately between EST (-5) and EDT (-4)', () => {
  const janUtc = Math.floor(Date.UTC(2026, 0, 15, 12, 0, 0) / 1000);
  const julUtc = Math.floor(Date.UTC(2026, 6, 15, 12, 0, 0) / 1000);
  assert.equal(getNewYorkUtcOffsetHours(janUtc), -5);
  assert.equal(getNewYorkUtcOffsetHours(julUtc), -4);
});

check('2. Daily/weekly XAUUSD countdown aligns to 17:00 ET rollover and flags weekend CLOSED', () => {
  // Winter Wednesday 20:00 UTC = 15:00 EST -> rollover is 22:00 UTC (2h remaining)
  const wedWinter = Math.floor(Date.UTC(2026, 0, 14, 20, 0, 0) / 1000);
  const dailyWinter = getNextGoldDailyRolloverSec(wedWinter);
  assert.equal(dailyWinter, Math.floor(Date.UTC(2026, 0, 14, 22, 0, 0) / 1000));
  const dailyStateWinter = computeCandleCountdownState('1d', wedWinter - 3600, wedWinter);
  assert.equal(dailyStateWinter.text, '02:00:00');
  assert.equal(dailyStateWinter.isClosed, false);

  // Summer Wednesday 20:00 UTC = 16:00 EDT -> rollover is 21:00 UTC (1h remaining)
  const wedSummer = Math.floor(Date.UTC(2026, 6, 15, 20, 0, 0) / 1000);
  const dailySummer = getNextGoldDailyRolloverSec(wedSummer);
  assert.equal(dailySummer, Math.floor(Date.UTC(2026, 6, 15, 21, 0, 0) / 1000));

  // Weekly close from Winter Wednesday -> Friday 22:00 UTC (2d 02:00)
  const weeklyWinter = getNextGoldWeeklyCloseSec(wedWinter);
  assert.equal(weeklyWinter, Math.floor(Date.UTC(2026, 0, 16, 22, 0, 0) / 1000));
  assert.equal(computeCandleCountdownState('1w', wedWinter - 3600, wedWinter).text, '2d 02:00');

  // Saturday -> CLOSED; Sunday 23:01 UTC in winter (18:01 EST) -> OPEN
  const satUtc = Math.floor(Date.UTC(2026, 0, 17, 12, 0, 0) / 1000);
  const sunClosedUtc = Math.floor(Date.UTC(2026, 0, 18, 22, 30, 0) / 1000);
  const sunOpenUtc = Math.floor(Date.UTC(2026, 0, 18, 23, 1, 0) / 1000);
  assert.equal(isGoldSpotWeekendClosed(satUtc), true);
  assert.equal(isGoldSpotWeekendClosed(sunClosedUtc), true);
  assert.equal(isGoldSpotWeekendClosed(sunOpenUtc), false);
  assert.equal(computeCandleCountdownState('15m', satUtc - 300, satUtc).text, 'CLOSED');
});

check('3. Economic calendar parser sanitizes USD/XAU High/Medium events strictly', () => {
  const events = parseEconomicCalendarFeed([
    { country: 'USD', impact: 'High', title: '  Non-Farm\u0000 Employment Change  ', date: '2026-12-31T13:30:00Z', forecast: '180K', previous: '150K' },
    { country: 'USD', impact: 'High', title: 'Non-Farm Employment Change', date: '2026-12-31T13:30:00Z' }, // duplicate
    { country: 'EUR', impact: 'High', title: 'ECB Rate Decision', date: '2026-12-31T12:00:00Z' }, // non-USD/XAU
    { country: 'USD', impact: 'Low', title: 'Minor Bill Auction', date: '2026-12-31T15:00:00Z' }, // Low
    { country: 'XAU', impact: 'Medium', title: 'Gold Demand Report', date: '2026-12-31T10:00:00Z' },
    { country: 'USD', impact: 'High', title: 'Invalid Date', date: 'not-a-date' },
    null,
  ]);
  assert.equal(events.length, 2);
  assert.equal(events[0].currency, 'XAU');
  assert.equal(events[1].currency, 'USD');
  assert.equal(events[1].title, 'Non-Farm Employment Change');
  assert.equal(events[1].forecast, '180K');
});

check('4. News lockout activates 20m before / 10m after high-impact USD/XAU events', () => {
  const cpiMs = Date.parse('2026-12-31T13:30:00Z');
  const events = parseEconomicCalendarFeed([
    { country: 'USD', impact: 'High', title: 'CPI m/m', date: '2026-12-31T13:30:00Z' },
    { country: 'USD', impact: 'Medium', title: 'Consumer Sentiment', date: '2026-12-31T15:00:00Z' },
  ]);

  // 45m before: unlocked, nextHighEvent points to CPI
  const before = evaluateNewsLockout(events, cpiMs - 45 * 60_000, 20, 10);
  assert.equal(before.isLocked, false);
  assert.equal(before.minutesUntilNext, 45);
  assert.equal(before.nextHighEvent?.title, 'CPI m/m');

  // 15m before: locked
  const pre = evaluateNewsLockout(events, cpiMs - 15 * 60_000, 20, 10);
  assert.equal(pre.isLocked, true);
  assert.ok(pre.reasonAr?.includes('CPI m/m'));
  assert.ok(pre.reasonEn?.includes('15m'));

  // 8m after: still locked
  const post = evaluateNewsLockout(events, cpiMs + 8 * 60_000, 20, 10);
  assert.equal(post.isLocked, true);

  // 12m after: unlocked
  const clear = evaluateNewsLockout(events, cpiMs + 12 * 60_000, 20, 10);
  assert.equal(clear.isLocked, false);
});

check('5. hydrateSettingsMap clamps brokerPriceOffset and defaults newsShieldEnabled to true', () => {
  const clampedHigh = hydrateSettingsMap({ XAUUSD: { brokerPriceOffset: 999 } });
  assert.equal(clampedHigh.XAUUSD.brokerPriceOffset, 25);
  assert.equal(clampedHigh.XAUUSD.newsShieldEnabled, true);

  const clampedLow = hydrateSettingsMap({ XAUUSD: { brokerPriceOffset: -999, newsShieldEnabled: false } });
  assert.equal(clampedLow.XAUUSD.brokerPriceOffset, -25);
  assert.equal(clampedLow.XAUUSD.newsShieldEnabled, false);

  const invalid = hydrateSettingsMap({ XAUUSD: { brokerPriceOffset: Number.NaN } });
  assert.equal(invalid.XAUUSD.brokerPriceOffset, 0);
});

check('6. CFTC COT parser filters benchmark COMEX Gold and computes net & percentile', () => {
  const cot = parseCftcCotGold([
    {
      market_and_exchange_names: 'GOLD - COMMODITY EXCHANGE INC.',
      report_date_as_yyyy_mm_dd: '2026-12-29T00:00:00.000',
      open_interest_all: '480000',
      m_money_positions_long_all: '220000',
      m_money_positions_short_all: '30000',
      swap_positions_long_all: '40000',
      swap__positions_short_all: '200000',
    },
    {
      market_and_exchange_names: 'GOLD - COMMODITY EXCHANGE INC.',
      report_date_as_yyyy_mm_dd: '2026-12-22T00:00:00.000',
      open_interest_all: '460000',
      m_money_positions_long_all: '180000',
      m_money_positions_short_all: '50000',
      swap_positions_long_all: '45000',
      swap__positions_short_all: '175000',
    },
    {
      market_and_exchange_names: 'MICRO GOLD - COMMODITY EXCHANGE INC.',
      report_date_as_yyyy_mm_dd: '2026-12-29T00:00:00.000',
      open_interest_all: '10000',
      m_money_positions_long_all: '5000',
      m_money_positions_short_all: '1000',
    },
    {
      market_and_exchange_names: 'SILVER - COMMODITY EXCHANGE INC.',
      report_date_as_yyyy_mm_dd: '2026-12-29T00:00:00.000',
      open_interest_all: '100000',
      m_money_positions_long_all: '50000',
      m_money_positions_short_all: '10000',
    },
  ]);
  assert.ok(cot !== null);
  assert.equal(cot.reportDate, '2026-12-29');
  assert.equal(cot.managedMoneyNet, 190000);
  assert.equal(cot.weekChangeNet, 60000);
  assert.equal(cot.cotIndexPct, 100);
  assert.equal(cot.crowding, 'CROWDED_LONG');
});

check('7. Yahoo macro series parser and inverse gold bias score behave accurately', () => {
  const dxy = parseYahooMacroSeries(
    {
      chart: {
        result: [
          {
            meta: { regularMarketPrice: 103.5, chartPreviousClose: 104.2 },
            indicators: { quote: [{ close: [105.0, 104.8, 104.5, 104.4, 104.2, 103.5] }] },
          },
        ],
      },
    },
    'DXY',
  );
  const us10y = parseYahooMacroSeries(
    {
      chart: {
        result: [
          {
            meta: { regularMarketPrice: 4.1, chartPreviousClose: 4.25 },
            indicators: { quote: [{ close: [4.35, 4.32, 4.3, 4.28, 4.25, 4.1] }] },
          },
        ],
      },
    },
    'US10Y',
  );
  assert.ok(dxy && dxy.change1dPct < 0 && dxy.trend === 'DOWN');
  assert.ok(us10y && us10y.change1dPct < 0 && us10y.trend === 'DOWN');

  const tailwind = computeGoldMacroBias({ cot: null, dxy, us10y });
  assert.ok(tailwind.macroScore > 30, `Expected bullish gold tailwind, got ${tailwind.macroScore}`);

  const headwind = computeGoldMacroBias({
    cot: null,
    dxy: { symbol: 'DXY', label: 'DXY', value: 106, change1dPct: 0.7, change5dPct: 1.5, trend: 'UP' },
    us10y: { symbol: 'US10Y', label: 'US10Y', value: 4.6, change1dPct: 2.0, change5dPct: 4.0, trend: 'UP' },
  });
  assert.ok(headwind.macroScore < -30, `Expected bearish gold headwind, got ${headwind.macroScore}`);
});

check('8. Deep training maturity tiers, span formatting, and non-shrinking archive merge', () => {
  const seed = evaluateTrainingMaturity({
    activeBars: 300,
    archivedBars: 300,
    resolvedTrades: 4,
    personalClosed: 0,
    interval: '15m',
  });
  assert.equal(seed.tier, 'SEED');

  const building = evaluateTrainingMaturity({
    activeBars: 800,
    archivedBars: 800,
    resolvedTrades: 18,
    personalClosed: 2,
    interval: '15m',
  });
  assert.equal(building.tier, 'BUILDING');

  const maturing = evaluateTrainingMaturity({
    activeBars: 800,
    archivedBars: 2600,
    resolvedTrades: 52,
    personalClosed: 4,
    interval: '15m',
  });
  assert.equal(maturing.tier, 'MATURING');
  assert.equal(maturing.barProgressPct, Math.round((2600 / DEEP_LOOKBACK_BARS) * 100));

  const deep = evaluateTrainingMaturity({
    activeBars: DEEP_READY_THRESHOLD,
    archivedBars: DEEP_LOOKBACK_BARS,
    resolvedTrades: 112,
    personalClosed: 8,
    interval: '15m',
  });
  assert.equal(deep.tier, 'DEEP');
  assert.equal(deep.barProgressPct, 100);

  // Higher timeframe uses adjusted trade maturity threshold (45)
  const h4Deep = evaluateTrainingMaturity({
    activeBars: DEEP_READY_THRESHOLD + 200,
    archivedBars: DEEP_READY_THRESHOLD + 200,
    resolvedTrades: 48,
    personalClosed: 3,
    interval: '4h',
  });
  assert.equal(h4Deep.tier, 'DEEP');

  const makeBar = (t: number, close: number) => ({
    time: t,
    open: close - 1,
    high: close + 2,
    low: close - 2,
    close,
    volume: 10,
  });
  const baseStart = 1767225600; // 2026-01-01T00:00:00Z
  const existing = Array.from({ length: 1200 }, (_, i) => makeBar(baseStart + i * 900, 2600 + i * 0.1));
  const incomingFresh = Array.from({ length: 50 }, (_, i) => makeBar(baseStart + (1190 + i) * 900, 2720 + i * 0.2));
  const merged = mergeArchiveCandles(existing, incomingFresh, DEEP_LOOKBACK_BARS);
  assert.equal(merged.length, 1240);
  assert.equal(merged[0].time, baseStart);
  assert.equal(merged[merged.length - 1].time, baseStart + 1239 * 900);

  const span = formatTrainingSpan(merged);
  assert.equal(span.startDate, '2026-01-01');
  assert.ok(span.days >= 12);

  // Expanded archive depth retains 10k primary bars and 24k 1m intrabar sub-bars
  assert.equal(DEEP_LOOKBACK_BARS, 10000);
  assert.equal(MAX_BARS_PER_SERIES, 10000);
  assert.equal(MAX_SUBBAR_1M_SERIES, 24000);
  const big1m = Array.from({ length: 12000 }, (_, i) => makeBar(baseStart + i * 60, 2650));
  const merged1m = mergeArchiveCandles([], big1m, MAX_SUBBAR_1M_SERIES);
  assert.equal(merged1m.length, 12000);
  void upsertArchivedSeries;
});

check('9. Deriv candle parser validates OHLC, keeps honest zero volume, and aggregates weekly bars', () => {
  assert.equal(normalizeDerivAppId('99999'), '99999');
  assert.equal(normalizeDerivAppId('bad-id!'), '1089');
  assert.equal(normalizeDerivAppId(''), '1089');

  const parsed = parseDerivCandlesPayload({
    candles: [
      { epoch: 1767571200, open: 2650, high: 2645, low: 2655, close: 2652 }, // Mon 2026-01-05 (swapped wicks)
      { epoch: 1767657600, open: 2652, high: 2670, low: 2648, close: 2668 }, // Tue 2026-01-06
      { epoch: 1767571200, open: 0, high: 2660, low: 2640, close: 2650 }, // invalid zero open
    ],
  });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].high, 2652);
  assert.equal(parsed[0].low, 2650);
  assert.equal(parsed[0].volume, 0);

  const weekly = aggregateWeeklyBars(parsed);
  assert.equal(weekly.length, 1);
  assert.equal(weekly[0].open, 2650);
  assert.equal(weekly[0].high, 2670);
  assert.equal(weekly[0].close, 2668);
});

check('10. Source-isolated archive merge and forming-candle detection prevent contamination', () => {
  assert.equal(getFeedFamily('Deriv Spot (frxXAUUSD)'), 'XAUUSD_SPOT');
  assert.equal(getFeedFamily('Binance Vision Direct (PAXGUSDT)'), 'CRYPTO_PROXY');
  assert.equal(getFeedFamily('Yahoo Futures (GC=F)'), 'XAUUSD_FUTURES');

  const bar = (t: number, c: number) => ({ time: t, open: c, high: c + 1, low: c - 1, close: c, volume: 0 });
  const spotBars = Array.from({ length: 150 }, (_, i) => bar(1767225600 + i * 900, 2650 + i * 0.1));
  const cryptoBars = Array.from({ length: 150 }, (_, i) => bar(1767225600 + (150 + i) * 900, 2700 + i * 0.1));

  // Fallback crypto MUST NOT poison clean spot archive
  const skipDecision = resolveArchiveMerge({
    existingCandles: spotBars,
    existingSource: 'Deriv Spot (frxXAUUSD)',
    incomingCandles: cryptoBars,
    incomingSource: 'Binance Vision Direct (PAXGUSDT)',
  });
  assert.equal(skipDecision.action, 'SKIP');
  assert.equal(skipDecision.candles.length, 150);
  assert.equal(skipDecision.source, 'Deriv Spot (frxXAUUSD)');

  // Higher-priority spot MUST cleanly replace old crypto archive without blending
  const replaceDecision = resolveArchiveMerge({
    existingCandles: cryptoBars,
    existingSource: 'Binance Vision Direct (PAXGUSDT)',
    incomingCandles: spotBars,
    incomingSource: 'Deriv Spot (frxXAUUSD)',
  });
  assert.equal(replaceDecision.action, 'REPLACE');
  assert.equal(replaceDecision.source, 'Deriv Spot (frxXAUUSD)');
  assert.equal(replaceDecision.candles.length, 150);

  // Forming candle bucket check
  const openSec = 1767225600;
  assert.equal(isCandleStillForming(openSec, '15m', openSec + 300), true);
  assert.equal(isCandleStillForming(openSec, '15m', openSec + 900), false);
  assert.equal(isCandleStillForming(openSec, '1h', openSec + 3599), true);
  assert.equal(isCandleStillForming(openSec, '1h', openSec + 3600), false);
});

check('11. Dukascopy tick parser handles CSV/JSON safely and rejects wide/invalid rows', () => {
  const csv = [
    'Gmt time,Ask,Bid,AskVolume,BidVolume',
    '02.01.2026 14:30:05.123,2650.50,2650.20,1.5,2.0',
    '02.01.2026 14:30:06.500,2650.80,2650.50,1.0,1.2',
    '02.01.2026 14:30:07.000,2900.00,2600.00,1.0,1.0', // wide spread > 50 rejected
    'bad-line,abc,def',
  ].join('\n');
  const fromCsv = parseDukascopyTickFile(csv);
  assert.equal(fromCsv.length, 2);
  assert.equal(fromCsv[0].ask, 2650.5);
  assert.equal(fromCsv[0].bid, 2650.2);
  assert.equal(fromCsv[0].askVol, 1.5);
  assert.equal(fromCsv[0].bidVol, 2.0);

  const fromJson = parseDukascopyTickFile(
    JSON.stringify([
      { timestamp: 1767364205123, askPrice: 2650.6, bidPrice: 2650.3, askVolume: 2, bidVolume: 3 },
      { timestamp: 1767364206123, askPrice: 2651.0, bidPrice: 2650.7, askVolume: 1, bidVolume: 1 },
      { timestamp: 1767364207123, askPrice: 2800.0, bidPrice: 2650.0 }, // wide spread rejected
    ]),
  );
  assert.equal(fromJson.length, 2);
  assert.ok(fromJson[0].timeSec > 1_700_000_000 && fromJson[0].timeSec < 2_000_000_000);

  // Compact GitHub workflow payload (t/a/b/av/bv)
  const fromCompact = parseDukascopyTickFile(
    JSON.stringify({
      schema: 'agq-dukascopy-ticks-v1',
      ticks: [
        { t: 1767364205, a: 2650.6, b: 2650.3, av: 1.5, bv: 2.0 },
        { t: 1767364206, a: 2650.9, b: 2650.6, av: 1.0, bv: 1.0 },
      ],
    }),
  );
  assert.equal(fromCompact.length, 2);
  assert.equal(fromCompact[0].timeSec, 1767364205);
  assert.equal(fromCompact[0].ask, 2650.6);
  assert.equal(fromCompact[0].bid, 2650.3);

  // Safe GitHub Raw URL resolver & SSRF guard
  assert.equal(
    resolveDukascopyFeedUrl('ali/gold-quant'),
    'https://raw.githubusercontent.com/ali/gold-quant/main/public/data/xauusd-dukascopy-ticks.json',
  );
  assert.equal(
    resolveDukascopyFeedUrl('ali/gold-quant@prod'),
    'https://raw.githubusercontent.com/ali/gold-quant/prod/public/data/xauusd-dukascopy-ticks.json',
  );
  assert.equal(
    resolveDukascopyFeedUrl('https://github.com/ali/gold-quant'),
    'https://raw.githubusercontent.com/ali/gold-quant/main/public/data/xauusd-dukascopy-ticks.json',
  );
  assert.equal(resolveDukascopyFeedUrl('/data/xauusd-dukascopy-ticks.json'), '/data/xauusd-dukascopy-ticks.json');
  assert.equal(resolveDukascopyFeedUrl('http://evil.example.com/ticks.json'), null);
  assert.equal(resolveDukascopyFeedUrl('https://127.0.0.1/ticks.json'), null);
});

check('12. Intrabar 1m audit, Bid/Ask tick replay, and spread stress suite work conservatively', () => {
  const settings = {
    ...hydrateSettingsMap({}).XAUUSD,
    spreadCost: 0.3,
    commissionPct: 0.002,
    useBreakeven: false,
    usePartialTp: false,
    targetTp: 'TP2' as const,
  };

  const t0 = 1767364200; // 2026-01-02T14:30:00Z
  const trade: BacktestTrade = {
    id: 'tr-1',
    signalId: 'sig-1',
    direction: 'BOTTOM_LONG',
    pattern: 'STOP_HUNT_LONG',
    patternLabelAr: 'كنس سيولة',
    patternLabelEn: 'Liquidity Sweep',
    entryTime: t0,
    exitTime: t0 + 900,
    entryPrice: 2650,
    exitPrice: 2660,
    stopLoss: 2645,
    targetPrice: 2660,
    exitReason: 'TP',
    grossR: 2,
    netR: 1.9,
    pnlUsd: 190,
    equityAfter: 10190,
    posterior: 0.62,
    sampleSegment: 'OUT_OF_SAMPLE',
    barsHeld: 1,
  };

  // Hidden intrabar SL before TP inside a 1m candle sequence
  const subBars = [
    { time: t0, open: 2650, high: 2651, low: 2644.5, close: 2645.5, volume: 10 }, // hits SL first!
    { time: t0 + 60, open: 2646, high: 2661, low: 2646, close: 2660, volume: 12 }, // hits TP later
  ];
  const subReport = verifyTradesWithSubBars({ trades: [trade], subBars, interval: '15m', settings });
  assert.equal(subReport.coveredTrades, 1);
  assert.equal(subReport.flippedToSlCount, 1);
  assert.equal(subReport.rows[0].verifiedReason, 'SL');
  assert.ok(subReport.verifiedNetR < 0);

  // Tick-by-tick Bid/Ask replay with exact Ask entry / Bid exit
  const ticks = [
    { timeSec: t0, ask: 2650.4, bid: 2650.0, askVol: 1, bidVol: 1 }, // spread 0.40
    { timeSec: t0 + 30, ask: 2655.6, bid: 2655.0, askVol: 1, bidVol: 1 }, // spread 0.60
    { timeSec: t0 + 60, ask: 2660.5, bid: 2660.1, askVol: 1, bidVol: 1 }, // spread 0.40, Bid hits TP 2660
  ];
  const tickReport = verifyTradesWithTicks({ trades: [trade], ticks, settings });
  assert.equal(tickReport.coveredTrades, 1);
  assert.equal(tickReport.confirmedCount, 1);
  assert.equal(tickReport.meanSpread, 0.467);
  assert.equal(tickReport.maxSpread, 0.6);
  assert.ok(tickReport.verifiedNetR > 1.8 && tickReport.verifiedNetR < 2.0);

  // Spread stress suite: LOW_SAMPLE (<15) vs ROBUST (>=15) vs SENSITIVE
  const mkMetrics = (expectancyR: number): BacktestMetrics => ({
    totalTrades: 20,
    wins: 12,
    losses: 8,
    winRatePct: 60,
    avgR: expectancyR,
    expectancyR,
    profitFactor: 1.8,
    sharpeRatio: 1.4,
    maxDrawdownR: 2,
    maxDrawdownPct: 2,
    totalReturnPct: 12,
    netPnlUsd: 1200,
    avgBarsHeld: 5,
  });

  const makeBt = (trades: BacktestTrade[], isExp: number, oosExp: number): BacktestResult => ({
    id: 'bt-1',
    createdAt: '2026-01-02T15:00:00Z',
    symbol: 'XAUUSD',
    interval: '15m',
    candleCount: 1000,
    settings,
    metrics: mkMetrics(oosExp),
    inSample: mkMetrics(isExp),
    outOfSample: mkMetrics(oosExp),
    trades,
    equityCurve: [],
    monteCarlo: {
      iterations: 0,
      tradeCount: trades.length,
      p5Equity: 9500,
      p50Equity: 10000,
      p95Equity: 10500,
      p95MaxDdPct: 5,
      drawdown20ProbPct: 0,
      p5Curve: [],
      p50Curve: [],
      p95Curve: [],
      samplePaths: [],
    },
    patternStats: [],
    bayesianFinal: createInitialBayesianState(),
  });

  assert.equal(computeAutoBacktestSuite(makeBt([trade], 0.5, 0.5), settings).verdict, 'LOW_SAMPLE');

  const robustTrades = Array.from({ length: 20 }, (_, i) => ({
    ...trade,
    id: `r-${i}`,
    netR: i % 3 === 0 ? -0.9 : 1.4,
  }));
  const robustSuite = computeAutoBacktestSuite(makeBt(robustTrades, 0.6, 0.55), settings);
  assert.equal(robustSuite.verdict, 'ROBUST');
  assert.ok(robustSuite.scenarios[0].netR > robustSuite.scenarios[1].netR);
  assert.ok(robustSuite.scenarios[1].netR > robustSuite.scenarios[2].netR);

  const sensitiveSuite = computeAutoBacktestSuite(makeBt(robustTrades, 0.6, -0.1), settings);
  assert.equal(sensitiveSuite.verdict, 'SENSITIVE');
});

console.log(`ALL ${passed} UI logic & session checks passed.`);
