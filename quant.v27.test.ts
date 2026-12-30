import assert from 'node:assert/strict';
import { evaluateDataQuality, sanitizeAndNormalizeCandles, TIMEFRAME_SECONDS } from './src/quant/dataQuality';
import { formatPrice, getDefaultSettings } from './src/quant/format';
import { buildMarketPathProjection } from './src/quant/marketPath';
import { getCrossScaleFetchTimeframes, getHigherTimeframes } from './src/quant/mtf';
import { computeQuantitativeScore } from './src/quant/scoringEngine';
import { appendAuditEvents } from './src/quant/signalAudit';
import { getSniperWindowBars } from './src/quant/sniper';
import type { AnalysisSnapshot, Candle, QuantSignal, Timeframe } from './src/quant/types';
import { mergeArchiveCandles } from './src/services/historicalArchive';

function makeBar(time: number, open: number, high: number, low: number, close: number, volume = 100): Candle {
  return { time, open, high, low, close, volume };
}

function makeTestSignal(overrides: Partial<QuantSignal> = {}): QuantSignal {
  return {
    id: 'sig-1',
    symbol: 'XAUUSD',
    interval: '15m',
    barIndex: 55,
    time: 1_700_000_000,
    direction: 'BOTTOM_LONG',
    pattern: 'WYCKOFF_SPRING',
    patternLabelAr: 'ربيع وايكوف',
    patternLabelEn: 'Wyckoff Spring',
    entry: 2900,
    stopLoss: 2890,
    tp1: 2915,
    tp2: 2925,
    tp3: 2940,
    riskAmount: 10,
    rr1: 1.5,
    rr2: 2.5,
    rr3: 4.0,
    posterior: 68,
    priorUsed: 50,
    confluenceCount: 4,
    maxConfluences: 10,
    grade: 'A',
    mtfScore: 45,
    zScore: -2.1,
    rsiAtSignal: 28,
    adxAtSignal: 24,
    adxRollingOver: true,
    closeStrength: 0.85,
    volRatioAtSignal: 1.6,
    atrPctRank: 55,
    analog: null,
    factors: [
      { key: 'chochConfirm', active: true, likelihoodWin: 0.6, likelihoodLoss: 0.3, logOddsDelta: 0.7, detailAr: 'تغير هيكل', detailEn: 'CHoCH confirmed' },
      { key: 'liquidityTrap', active: true, likelihoodWin: 0.65, likelihoodLoss: 0.25, logOddsDelta: 0.9, detailAr: 'سحب سيولة', detailEn: 'Liquidity sweep' },
      { key: 'fvgObConfluence', active: true, likelihoodWin: 0.55, likelihoodLoss: 0.35, logOddsDelta: 0.4, detailAr: 'توافق OB/FVG', detailEn: 'OB/FVG zone' },
      { key: 'zoneAlignment', active: true, likelihoodWin: 0.55, likelihoodLoss: 0.4, logOddsDelta: 0.3, detailAr: 'منطقة خصم', detailEn: 'Discount zone' },
      { key: 'rsiDivergence', active: true, likelihoodWin: 0.58, likelihoodLoss: 0.32, logOddsDelta: 0.5, detailAr: 'دايفرجنس RSI', detailEn: 'RSI divergence' },
      { key: 'exhaustionZScore', active: true, likelihoodWin: 0.55, likelihoodLoss: 0.35, logOddsDelta: 0.4, detailAr: 'إنهاك Z-Score', detailEn: 'Z-score exhaustion' },
      { key: 'volumeExpansion', active: true, likelihoodWin: 0.6, likelihoodLoss: 0.35, logOddsDelta: 0.5, detailAr: 'توسع حجم', detailEn: 'Volume expansion' },
    ],
    regimeAtSignal: 'RANGING',
    rangePositionPct: 18,
    atrAtSignal: 6.5,
    summaryAr: 'اختبار',
    summaryEn: 'Test',
    ...overrides,
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('1. Data Quality: empty dataset returns LIVE_UNAVAILABLE and score 0', () => {
  const report = evaluateDataQuality({
    candles: [],
    interval: '15m',
    source: 'DATA UNAVAILABLE',
    fetchedAt: '2026-12-29T00:00:00.000Z',
    isLive: false,
    isFallback: true,
  });
  assert.equal(report.status, 'LIVE_UNAVAILABLE');
  assert.equal(report.qualityScore, 0);
  assert.equal(report.volumeAvailable, false);
  assert.equal(report.isLive, false);
});

test('2. Data Quality: rejects invalid OHLC, deduplicates, re-sorts, detects gaps and spikes without fake fill', () => {
  const base = 1_700_000_000;
  const step = TIMEFRAME_SECONDS['15m'];
  const raw: Candle[] = [
    makeBar(base + step * 2, 100, 102, 99, 101, 50),
    makeBar(base + step * 0, 100, 101, 99, 100, 50),
    makeBar(base + step * 0, 100, 101.5, 99.5, 100.5, 60), // duplicate timestamp
    makeBar(base + step * 1, 100, 95, 94, 98, 50), // invalid OHLC (high < open)
    makeBar(base + step * 6, 101, 130, 99, 110, 500), // missing gap (3 bars) + outlier spike
  ];

  const norm = sanitizeAndNormalizeCandles(raw);
  assert.equal(norm.droppedInvalid, 1);
  assert.equal(norm.deduplicated, 1);
  assert.equal(norm.nonMonotonic, 1);
  assert.equal(norm.candles.length, 3);
  assert.ok(norm.candles[0].time < norm.candles[1].time && norm.candles[1].time < norm.candles[2].time);

  const report = evaluateDataQuality({
    candles: raw,
    interval: '15m',
    source: 'Test Feed',
    fetchedAt: new Date(base * 1000).toISOString(),
    isLive: true,
    nowMs: (base + step * 7) * 1000,
  });
  assert.equal(report.invalidOhlcCount, 1);
  assert.equal(report.duplicateCount, 1);
  assert.ok(report.missingIntervalsCount >= 3);
  assert.ok(report.outlierCount >= 1);
  assert.equal(report.barCount, 3);
  assert.ok(report.qualityScore < 100);
});

test('3. Data Quality: flags missing volume transparently without inventing volume', () => {
  const base = 1_700_000_000;
  const step = 3600;
  const bars: Candle[] = Array.from({ length: 12 }, (_, i) =>
    makeBar(base + i * step, 2900, 2905, 2895, 2902, 0),
  );
  const report = evaluateDataQuality({
    candles: bars,
    interval: '1h',
    source: 'ZeroVol Feed',
    fetchedAt: new Date((base + 11 * step) * 1000).toISOString(),
    isLive: true,
    nowMs: (base + 11 * step + 60) * 1000,
  });
  assert.equal(report.volumeAvailable, false);
  assert.equal(report.zeroVolumePct, 100);
});

test('4. Historical Archive: incremental merge deduplicates, sorts, and caps size', () => {
  const existing = [makeBar(100, 30, 31, 29, 30.5), makeBar(200, 30.5, 31.2, 30.1, 31.0)];
  const incoming = [makeBar(200, 30.5, 31.5, 30.0, 31.2), makeBar(300, 31.2, 32.0, 31.0, 31.8), makeBar(50, 29.5, 30.2, 29.1, 30.0)];
  const merged = mergeArchiveCandles(existing, incoming, 3);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map((c) => c.time), [100, 200, 300]);
  assert.equal(merged[1].close, 31.2); // updated bar replaces duplicate timestamp
});

test('5. Quantitative Scoring: exact §6 weights sum to 100% and missing volume re-normalizes cleanly', () => {
  const sig = makeTestSignal();
  const full = computeQuantitativeScore(sig, { volumeAvailable: true });
  const baseSum = full.components.reduce((s, c) => s + c.baseWeightPct, 0);
  const effFullSum = full.components.reduce((s, c) => s + c.effectiveWeightPct, 0);
  assert.equal(baseSum, 100);
  assert.ok(Math.abs(effFullSum - 100) < 0.2);
  assert.equal(full.reversalStage, 'CONFIRMED');
  assert.ok(full.totalScore >= 75);

  const noVol = computeQuantitativeScore(sig, { volumeAvailable: false });
  const volComp = noVol.components.find((c) => c.key === 'volume');
  assert.equal(volComp?.available, false);
  assert.equal(volComp?.effectiveWeightPct, 0);
  const effNoVolSum = noVol.components.reduce((s, c) => s + c.effectiveWeightPct, 0);
  assert.ok(Math.abs(effNoVolSum - 100) < 0.2);

  const failed = computeQuantitativeScore(sig, { isInvalidated: true });
  assert.equal(failed.reversalStage, 'FAILED');

  const cont = computeQuantitativeScore(
    makeTestSignal({
      direction: 'TOP_SHORT',
      regimeAtSignal: 'BULLISH',
      factors: [],
      closeStrength: 0.1,
      rsiAtSignal: 45,
      mtfScore: 80,
      rangePositionPct: 50,
    }),
    { volumeAvailable: true },
  );
  assert.equal(cont.reversalStage, 'CONTINUATION');
});

test('6. Market Path Projection: non-guaranteed, valid invalidation ordering, XAUUSD 2-decimal precision', () => {
  const candles: Candle[] = Array.from({ length: 45 }, (_, i) => {
    const p = 2915 + Math.sin(i * 0.25) * 18;
    return makeBar(1_700_000_000 + i * 900, p, p + 4.5, p - 4.0, p + 1.2, 200);
  });
  const snap = {
    symbol: 'XAUUSD',
    interval: '15m',
    candles,
    atr: candles.map(() => 5.5),
    dealingRange: {
      anchorHigh: 2945,
      anchorLow: 2885,
      anchorHighTime: candles[10].time,
      anchorLowTime: candles[20].time,
      equilibrium: 2915,
      oteShortLow: 2922,
      oteShortHigh: 2932,
      oteLongHigh: 2908,
      oteLongLow: 2898,
      positionPct: 50,
      zone: 'EQUILIBRIUM',
    },
  } as unknown as AnalysisSnapshot;

  const path = buildMarketPathProjection(snap);
  assert.ok(path !== null);
  assert.equal(path.isGuaranteed, false);
  assert.equal(path.symbol, 'XAUUSD');
  assert.equal(path.bullishPath.length, 4);
  assert.equal(path.bearishPath.length, 4);
  assert.ok(path.bullishInvalidation < path.currentPrice);
  assert.ok(path.bearishInvalidation > path.currentPrice);
  assert.ok(path.bullishPath.every((w) => Number.isFinite(w.price)));
  assert.ok(path.bearishPath.every((w) => Number.isFinite(w.price)));
  const sp = path.strengthPct;
  assert.equal(sp.bullish + sp.neutral + sp.bearish, 100);
  assert.ok([sp.bullish, sp.neutral, sp.bearish].every((v) => Number.isInteger(v) && v >= 5 && v <= 85));

  const bullSnap = {
    ...snap,
    ema21: candles.map(() => 2914),
    ema50: candles.map(() => 2906),
    ema200: candles.map(() => 2890),
    adx: candles.map(() => 34),
    rsi: candles.map(() => 62),
    markov: {
      currentRegime: 'BULLISH',
      matrix: {
        BULLISH: { BULLISH: 0.72, RANGING: 0.2, BEARISH: 0.08 },
        RANGING: { BULLISH: 0.4, RANGING: 0.4, BEARISH: 0.2 },
        BEARISH: { BULLISH: 0.2, RANGING: 0.3, BEARISH: 0.5 },
      },
      counts: {
        BULLISH: { BULLISH: 10, RANGING: 3, BEARISH: 1 },
        RANGING: { BULLISH: 4, RANGING: 4, BEARISH: 2 },
        BEARISH: { BULLISH: 2, RANGING: 3, BEARISH: 5 },
      },
      reversalProbability: 0.28,
      regimeBars: 12,
    },
    breaks: [{ index: 40, time: candles[40].time, price: 2920, direction: 'BULLISH', kind: 'BOS' }],
    mtf: { alignmentLong: 80, alignmentShort: 15 },
    barDelta: candles.map(() => 120),
  } as unknown as AnalysisSnapshot;
  const bullPath = buildMarketPathProjection(bullSnap);
  assert.ok(bullPath !== null);
  assert.equal(bullPath.dominantScenario, 'BULLISH');
  assert.ok(bullPath.strengthPct.bullish > bullPath.strengthPct.bearish);
  assert.equal(
    bullPath.strengthPct.bullish + bullPath.strengthPct.neutral + bullPath.strengthPct.bearish,
    100,
  );
});

test('7. Signal Audit Log: append-only immutability and PROVISIONAL vs CONFIRMED separation', () => {
  const baseEvent = {
    signalId: 'tf-XAUUSD-30m-s1',
    signalTime: 1_700_000_000,
    symbol: 'XAUUSD' as const,
    interval: '30m' as const,
    direction: 'TOP_SHORT' as const,
    entry: 2915.45,
    stopLoss: 2923.45,
    tp1: 2903.45,
    tp2: 2895.45,
    tp3: 2883.45,
    score: 64,
    note: 'Developing reversal',
  };

  const log1 = appendAuditEvents([], [{ ...baseEvent, certainty: 'PROVISIONAL', status: 'DEVELOPING' }], '2026-12-29T10:00:00Z');
  assert.equal(log1.length, 1);
  // Deduplicates exact same (signalId, status, certainty)
  const log2 = appendAuditEvents(log1, [{ ...baseEvent, certainty: 'PROVISIONAL', status: 'DEVELOPING' }], '2026-12-29T10:01:00Z');
  assert.equal(log2.length, 1);
  // Appends new CONFIRMED transition without mutating original PROVISIONAL record
  const log3 = appendAuditEvents(log2, [{ ...baseEvent, certainty: 'CONFIRMED', status: 'CONFIRMED', score: 81 }], '2026-12-29T10:15:00Z');
  assert.equal(log3.length, 2);
  assert.equal(log3[0].certainty, 'PROVISIONAL');
  assert.equal(log3[0].score, 64);
  assert.equal(log3[1].certainty, 'CONFIRMED');
  assert.equal(log3[1].score, 81);
});

test('8. XAUUSD formatting, defaults, and all 8 timeframe mappings (30m & 1w)', () => {
  assert.equal(formatPrice(2915.429, 'XAUUSD'), '2,915.43');
  assert.equal(getDefaultSettings('XAUUSD').spreadCost, 0.22);

  const allTfs: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
  for (const tf of allTfs) {
    assert.ok(TIMEFRAME_SECONDS[tf] > 0);
    assert.ok(Array.isArray(getHigherTimeframes(tf)));
    assert.ok(getCrossScaleFetchTimeframes(tf).length >= 3);
  }
  assert.equal(getSniperWindowBars('30m'), 60);
  assert.equal(getSniperWindowBars('1w'), 30);
});

console.log(`\nALL ${passed}/${passed} v2.7.0 TESTS PASSED.`);
