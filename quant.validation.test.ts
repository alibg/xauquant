/**
 * Standalone Causal & Specification Validation Suite (ALI GOLD QUANT)
 * Run via: npx tsx quant.validation.test.ts
 *
 * Uses deterministic synthetic test fixtures strictly to validate mathematical
 * invariants (never used as production market data).
 */
import assert from 'node:assert/strict';
import { evaluateStatisticalCalibration } from './src/quant/calibration';
import { runAnalysisAndBacktest } from './src/quant/engine';
import { computeFutureTraps } from './src/quant/futureTraps';
import { computeQuantitativeScore } from './src/quant/scoringEngine';
import { detectReversalTrapAtBar } from './src/quant/traps';
import {
  ALL_MANIPULATION_PATTERNS,
  ALL_MANIPULATION_STATUSES,
  detectInstitutionalManipulation,
} from './src/quant/manipulation';
import { buildMarketPathProjection } from './src/quant/marketPath';
import {
  checkHigherTimeframeVeto,
  computeWeightedMtfScore,
  RADAR_TIMEFRAME_WEIGHTS,
} from './src/quant/mtf';
import type { Candle, EngineSettings, MTFContext, Timeframe } from './src/quant/types';

function makeDeterministicTestCandles(count: number): Candle[] {
  const candles: Candle[] = [];
  let price = 2650;
  const startTime = 1730000000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.22) * 3.8 + Math.cos(i * 0.09) * 2.4;
    const sweepSpike =
      i % 28 === 14 ? 7.5 : i % 28 === 22 ? -7.2 : 0;
    const open = price;
    const close = Number((open + wave * 0.35).toFixed(2));
    const bodyHi = Math.max(open, close);
    const bodyLo = Math.min(open, close);
    const high = Number((bodyHi + 1.8 + Math.max(0, sweepSpike)).toFixed(2));
    const low = Number((bodyLo - 1.8 + Math.min(0, sweepSpike)).toFixed(2));
    candles.push({
      time: startTime + i * 3600,
      open,
      high,
      low,
      close,
      volume: 1000 + (i % 7) * 180 + (sweepSpike !== 0 ? 900 : 0),
    });
    price = close;
  }
  return candles;
}

const TEST_SETTINGS: EngineSettings = {
  pivotLeft: 3,
  pivotRight: 2,
  minPosterior: 52,
  atrStopBuffer: 0.5,
  spreadCost: 0.3,
  commissionPct: 0.01,
  riskPerTradePct: 1,
  accountBalance: 10000,
  targetTp: 'TP2',
  useBreakeven: true,
  usePartialTp: true,
  highPrecisionOnly: false,
};

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const fullCandles = makeDeterministicTestCandles(180);
const cutoff = 120;

// 1) Prefix Consistency & Truncation Invariance for Institutional Manipulation Engine
test('Manipulation engine: Prefix Consistency & Truncation Invariance', () => {
  const prefixSnap = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles.slice(0, cutoff), TEST_SETTINGS).snapshot;
  const fullSnap = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles, TEST_SETTINGS).snapshot;

  const prefixReport = detectInstitutionalManipulation(prefixSnap, 60);
  const fullReport = detectInstitutionalManipulation(fullSnap, 60);

  // Every event detected strictly at barIndex <= cutoff - 1 in prefix must have identical
  // detection barIndex, type, direction, priceZone, confirmationLevel, invalidationLevel, evidenceScore
  // (lifecycle status may legitimately advance later when future bars close past confirm/invalidate)
  const fullByBar = new Map<string, (typeof fullReport.events)[number]>();
  for (const ev of fullReport.events) {
    fullByBar.set(`${ev.barIndex}:${ev.direction}`, ev);
  }
  for (const ev of prefixReport.events) {
    assert.ok(ev.barIndex < cutoff, `Prefix event barIndex ${ev.barIndex} must be < ${cutoff}`);
    const match = fullByBar.get(`${ev.barIndex}:${ev.direction}`);
    if (match) {
      assert.equal(match.type, ev.type, `Pattern type changed at bar ${ev.barIndex}`);
      assert.equal(match.evidenceScore, ev.evidenceScore, `Evidence score changed at bar ${ev.barIndex}`);
      assert.equal(match.confirmationLevel, ev.confirmationLevel, `Confirm level changed at bar ${ev.barIndex}`);
      assert.equal(match.invalidationLevel, ev.invalidationLevel, `Invalidation level changed at bar ${ev.barIndex}`);
      assert.deepEqual(match.priceZone, ev.priceZone, `Price zone changed at bar ${ev.barIndex}`);
    }
  }
});

// 2) Future Perturbation Testing
test('Manipulation engine: Future Perturbation invariance for prior bars', () => {
  const perturbed = fullCandles.map((c, idx) => {
    if (idx < cutoff) return c;
    return {
      ...c,
      open: Number((c.open + 85).toFixed(2)),
      high: Number((c.high + 110).toFixed(2)),
      low: Number((c.low + 60).toFixed(2)),
      close: Number((c.close + 95).toFixed(2)),
      volume: c.volume * 5,
    };
  });

  const baseSnap = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles, TEST_SETTINGS).snapshot;
  const pertSnap = runAnalysisAndBacktest('XAUUSD', '1h', perturbed, TEST_SETTINGS).snapshot;

  const baseEvents = detectInstitutionalManipulation(baseSnap, 60).events.filter((e) => e.barIndex < cutoff);
  const pertEvents = detectInstitutionalManipulation(pertSnap, 60).events.filter((e) => e.barIndex < cutoff);

  assert.equal(pertEvents.length, baseEvents.length, 'Prior event count changed after future perturbation');
  for (let i = 0; i < baseEvents.length; i++) {
    assert.equal(pertEvents[i].barIndex, baseEvents[i].barIndex);
    assert.equal(pertEvents[i].type, baseEvents[i].type);
    assert.equal(pertEvents[i].direction, baseEvents[i].direction);
    assert.equal(pertEvents[i].evidenceScore, baseEvents[i].evidenceScore);
    assert.equal(pertEvents[i].confirmationLevel, baseEvents[i].confirmationLevel);
    assert.equal(pertEvents[i].invalidationLevel, baseEvents[i].invalidationLevel);
  }
});

// 3) Pattern & Status Enum coverage + structural bounds
test('Manipulation engine: 10 patterns, 6 statuses, finite bounds & honest disclaimer', () => {
  assert.equal(ALL_MANIPULATION_PATTERNS.length, 10);
  assert.equal(ALL_MANIPULATION_STATUSES.length, 6);

  const snap = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles, TEST_SETTINGS).snapshot;
  const report = detectInstitutionalManipulation(snap, 20);
  assert.ok(report.events.length > 0, 'Expected at least one candidate manipulation pattern on synthetic sweep fixture');
  assert.ok(report.disclaimerEn.toLowerCase().includes('not calibrated win rates'));
  assert.ok(report.disclaimerAr.includes('ليست نسبة نجاح'));

  for (const ev of report.events) {
    assert.ok(ALL_MANIPULATION_PATTERNS.includes(ev.type));
    assert.ok(ALL_MANIPULATION_STATUSES.includes(ev.status));
    assert.ok(ev.evidenceScore >= 0 && ev.evidenceScore <= 100);
    assert.ok(Number.isFinite(ev.confirmationLevel) && Number.isFinite(ev.invalidationLevel));
    assert.ok(ev.priceZone.high >= ev.priceZone.low);
    if (ev.direction === 'BEARISH') {
      assert.ok(ev.invalidationLevel > ev.confirmationLevel, 'Bearish invalidation must exceed confirmation');
    } else {
      assert.ok(ev.invalidationLevel < ev.confirmationLevel, 'Bullish invalidation must be below confirmation');
    }
  }
});

// 4) Zero-volume graceful degradation
test('Manipulation engine: handles zero-volume candles without NaN or crashing', () => {
  const noVol = fullCandles.map((c) => ({ ...c, volume: 0 }));
  const snap = runAnalysisAndBacktest('XAUUSD', '1h', noVol, TEST_SETTINGS).snapshot;
  const report = detectInstitutionalManipulation(snap, 20);
  for (const ev of report.events) {
    assert.equal(ev.volumeAvailable, false);
    assert.ok(Number.isFinite(ev.evidenceScore));
  }
});

// 5) 3-Scenario Forecast Integrity
test('Forecast engine: Bullish, Bearish & Neutral scenarios with non-guarantee guarantee', () => {
  const snap = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles, TEST_SETTINGS).snapshot;
  const mp = buildMarketPathProjection(snap);
  assert.ok(mp !== null);
  assert.equal(mp.isGuaranteed, false);
  assert.ok(mp.bullishPath.length === 4);
  assert.ok(mp.bearishPath.length === 4);
  assert.ok(mp.neutralPath.length === 4);
  assert.ok(mp.neutralBand.high > mp.neutralBand.low);
  assert.ok(mp.bullishConditionsAr.length > 0 && mp.bullishConditionsEn.length > 0);
  assert.ok(mp.bearishConditionsAr.length > 0 && mp.bearishConditionsEn.length > 0);
  assert.ok(mp.neutralConditionsAr.length > 0 && mp.neutralConditionsEn.length > 0);
  assert.ok(mp.supportingFactorsAr.length > 0 && mp.supportingFactorsEn.length > 0);
});

// 6) Exact MTF Radar Weights & HTF Veto helper
test('MTF engine: Exact spec RADAR_TIMEFRAME_WEIGHTS and HTF Veto logic', () => {
  const expected: Record<Timeframe, number> = {
    '1w': 3.2,
    '1d': 3.0,
    '4h': 2.4,
    '1h': 1.8,
    '30m': 1.2,
    '15m': 0.9,
    '5m': 0.6,
    '1m': 0.4,
  };
  assert.deepEqual(RADAR_TIMEFRAME_WEIGHTS, expected);

  const mockMtf: MTFContext = {
    alignmentLong: 60,
    alignmentShort: -55,
    timeframes: [
      { interval: '1d', bias: 'BULLISH', rangePositionPct: 40, zone: 'DISCOUNT', inBearObOrFvg: false, inBullObOrFvg: true, available: true },
      { interval: '4h', bias: 'BULLISH', rangePositionPct: 45, zone: 'EQUILIBRIUM', inBearObOrFvg: false, inBullObOrFvg: false, available: true },
      { interval: '1m', bias: 'BEARISH', rangePositionPct: 80, zone: 'PREMIUM', inBearObOrFvg: false, inBullObOrFvg: false, available: true },
    ],
  };

  const weighted = computeWeightedMtfScore(mockMtf.timeframes);
  assert.equal(weighted.consensus, 'BULLISH');
  assert.ok(weighted.weightedScore > 75);

  const shortVeto = checkHigherTimeframeVeto('TOP_SHORT', mockMtf);
  const longVeto = checkHigherTimeframeVeto('BOTTOM_LONG', mockMtf);
  assert.equal(shortVeto.vetoed, true);
  assert.equal(longVeto.vetoed, false);
});

// 7) Statistical Calibration (DSR, Moving Block Bootstrap, Rolling Walk-Forward)
test('Calibration engine: DSR, deterministic Block Bootstrap & Walk-Forward bounds', () => {
  const mkTrade = (i: number, netR: number) => ({
    id: `t-${i}`,
    signalId: `s-${i}`,
    direction: 'BOTTOM_LONG' as const,
    pattern: 'WYCKOFF_SPRING' as const,
    patternLabelAr: 'سبرينج',
    patternLabelEn: 'Spring',
    entryTime: 1730000000 + i * 3600,
    exitTime: 1730003600 + i * 3600,
    entryPrice: 2650,
    exitPrice: 2650 + netR * 5,
    stopLoss: 2645,
    targetPrice: 2660,
    exitReason: (netR > 0 ? 'TP' : 'SL') as 'TP' | 'SL',
    grossR: netR,
    netR,
    pnlUsd: netR * 100,
    equityAfter: 10000 + i * 20,
    posterior: 68,
    sampleSegment: 'OUT_OF_SAMPLE' as const,
    barsHeld: 4,
  });

  const small = [mkTrade(0, 1.5), mkTrade(1, -1)];
  const smallRep = evaluateStatisticalCalibration(small);
  assert.equal(smallRep.verdict, 'INSUFFICIENT_SAMPLE');

  const sample = Array.from({ length: 40 }, (_, i) => mkTrade(i, i % 3 === 0 ? -1.0 : 1.4));
  const repA = evaluateStatisticalCalibration(sample, { numTrials: 6, bootstrapIterations: 300, folds: 4 });
  const repB = evaluateStatisticalCalibration(sample, { numTrials: 6, bootstrapIterations: 300, folds: 4 });
  assert.deepEqual(repA, repB, 'Bootstrap must be deterministic');
  assert.ok(repA.deflatedSharpeProb >= 0 && repA.deflatedSharpeProb <= 1);
  assert.ok(repA.bootstrap.expectancyP5R <= repA.bootstrap.expectancyP50R);
  assert.ok(repA.bootstrap.expectancyP50R <= repA.bootstrap.expectancyP95R);
  assert.ok(repA.bootstrap.maxDrawdownP95R >= 0);
  assert.equal(repA.walkForwardFolds.length, 4);
  assert.equal(repA.verdict, 'PROVISIONAL');
});

// 8) Future Traps Engine: Causal Prefix Invariance & Directional Bounds
test('Future Traps engine: causal determinism and directional price bounds', () => {
  const prefixA = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles.slice(0, cutoff), TEST_SETTINGS).snapshot;
  const prefixB = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles.slice(0, cutoff), TEST_SETTINGS).snapshot;
  assert.ok(prefixA.futureTraps, 'snapshot.futureTraps must be populated');
  assert.deepEqual(prefixA.futureTraps, prefixB.futureTraps, 'Future traps must be deterministic');

  const fullSnap = runAnalysisAndBacktest('XAUUSD', '1h', fullCandles, TEST_SETTINGS).snapshot;
  const ft = fullSnap.futureTraps;
  assert.ok(ft, 'full snapshot must include futureTraps');
  const lastClose = fullSnap.candles[fullSnap.candles.length - 1].close;

  for (const z of ft.zones) {
    assert.ok(Number.isFinite(z.triggerLevel) && Number.isFinite(z.zoneLow) && Number.isFinite(z.zoneHigh));
    assert.ok(z.zoneLow <= z.zoneHigh, 'zoneLow must be <= zoneHigh');
    assert.ok(z.readinessScore >= 22 && z.readinessScore <= 96, 'readinessScore bounded in [22,96]');
    assert.ok(z.distanceAtr >= 0, 'distanceAtr must be non-negative');
    if (z.expectedDirection === 'TOP_SHORT') {
      assert.ok(z.triggerLevel >= lastClose, 'Bull trap (TOP_SHORT) trigger must sit above current price');
      assert.ok(z.invalidationLevel > z.triggerLevel, 'Bull trap invalidation must be above trigger');
      assert.ok(z.confirmLevel < z.triggerLevel, 'Bull trap confirm must be below trigger');
    } else {
      assert.ok(z.triggerLevel <= lastClose, 'Bear trap (BOTTOM_LONG) trigger must sit below current price');
      assert.ok(z.invalidationLevel < z.triggerLevel, 'Bear trap invalidation must be below trigger');
      assert.ok(z.confirmLevel > z.triggerLevel, 'Bear trap confirm must be above trigger');
    }
  }
});

// 9) Dual Timeframe Specialization: Small TFs target Macro Extremes vs Large TFs target Micro Precision
test('Dual TF specialization: small TF (15m) vs large TF (1h) causal integrity', () => {
  const longSeries = makeDeterministicTestCandles(240);
  const res15m = runAnalysisAndBacktest('XAUUSD', '15m', longSeries, {
    ...TEST_SETTINGS,
    highPrecisionOnly: true,
  });
  const res1h = runAnalysisAndBacktest('XAUUSD', '1h', longSeries, {
    ...TEST_SETTINGS,
    highPrecisionOnly: true,
  });
  assert.ok(res15m.snapshot.sniper && res15m.snapshot.sniper.windowBars === 60);
  assert.ok(res1h.snapshot.sniper && res1h.snapshot.sniper.windowBars === 30);
  assert.ok(res15m.snapshot.futureTraps && res1h.snapshot.futureTraps);
  for (const sig of [...res15m.snapshot.signals, ...res1h.snapshot.signals]) {
    assert.ok(Number.isFinite(sig.entry) && Number.isFinite(sig.stopLoss) && sig.riskAmount > 0);
  }
});

// 10) Future Traps Precision Fixes: Directional Hawkes, Live/Old Sweeps, Swept Key Levels & Zone Recency
test('Future Traps fixes: directional Hawkes isolation, sweep accuracy, swept PDH, and OB recency', () => {
  const baseTime = 1_704_067_200; // 2024-01-01 00:00:00 UTC (Monday)
  const makeFlatCandles = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      time: baseTime + i * 3600,
      open: 2650,
      high: 2652,
      low: 2648,
      close: 2650,
      volume: 100,
    }));

  const candles = makeFlatCandles(230);
  const atr = candles.map(() => 4);
  const rsi = candles.map(() => 50);
  const zScore = candles.map(() => 0);
  const dealingRange = {
    anchorHigh: 2670,
    anchorLow: 2630,
    anchorHighTime: baseTime,
    anchorLowTime: baseTime,
    equilibrium: 2650,
    oteShortLow: 2654.72,
    oteShortHigh: 2661.44,
    oteLongHigh: 2645.28,
    oteLongLow: 2638.56,
    positionPct: 50,
    zone: 'EQUILIBRIUM' as const,
  };
  const baseParams = {
    interval: '1h' as const,
    candles,
    swings: [
      { index: 200, confirmIndex: 202, time: candles[200].time, price: 2658, type: 'HIGH' as const, label: 'H' as const, rsi: 60 },
      { index: 205, confirmIndex: 207, time: candles[205].time, price: 2642, type: 'LOW' as const, label: 'L' as const, rsi: 40 },
    ],
    fvgs: [],
    orderBlocks: [],
    breaks: [],
    keyLevels: { pdh: null, pdl: null, pwh: null, pwl: null },
    dealingRange,
    atr,
    rsi,
    zScore,
    crossScaleLatest: null,
  };

  // Directional Hawkes: top exhaustion boosts ONLY Bull Trap (TOP_SHORT), never Bear Trap (BOTTOM_LONG)
  const neutralFt = computeFutureTraps({ ...baseParams, hawkesTopExhaustion: 0, hawkesBotExhaustion: 0 });
  const topExFt = computeFutureTraps({ ...baseParams, hawkesTopExhaustion: 0.85, hawkesBotExhaustion: 0 });
  assert.ok(neutralFt.nearestBullTrap && neutralFt.nearestBearTrap);
  assert.ok(topExFt.nearestBullTrap && topExFt.nearestBearTrap);
  assert.equal(
    topExFt.nearestBullTrap.readinessScore,
    neutralFt.nearestBullTrap.readinessScore + 7,
    'Top Hawkes exhaustion must add +7 to Bull Trap readiness',
  );
  assert.equal(
    topExFt.nearestBearTrap.readinessScore,
    neutralFt.nearestBearTrap.readinessScore,
    'Top Hawkes exhaustion must NOT boost Bear Trap readiness',
  );

  // Live-bar sweep removes the swing from Bull Traps immediately
  const liveSweptCandles = [...candles];
  liveSweptCandles[liveSweptCandles.length - 1] = {
    ...liveSweptCandles[liveSweptCandles.length - 1],
    high: 2662, // sweeps 2658 + 0.12*4 = 2658.48 on the live bar
  };
  const liveSweptFt = computeFutureTraps({ ...baseParams, candles: liveSweptCandles });
  assert.equal(liveSweptFt.nearestBullTrap, null, 'Live-bar sweep must retire the Bull Trap swing');

  // Swing aged ~145 bars swept ~15 bars ago (>120 bars after formation) must be detected as swept
  const oldSweptCandles = makeFlatCandles(230);
  oldSweptCandles[215] = { ...oldSweptCandles[215], high: 2662 };
  const oldSwingFt = computeFutureTraps({
    ...baseParams,
    candles: oldSweptCandles,
    swings: [
      { index: 84, confirmIndex: 86, time: oldSweptCandles[84].time, price: 2658, type: 'HIGH' as const, label: 'H' as const, rsi: 62 },
    ],
  });
  assert.equal(oldSwingFt.nearestBullTrap, null, 'Old swing (age ~145) swept after bar +120 must be retired');

  // Already-swept PDH on the current UTC day must be excluded from Future Traps
  const sweptKeyCandles = makeFlatCandles(230);
  sweptKeyCandles[225] = { ...sweptKeyCandles[225], high: 2661 }; // same UTC day as index 229
  const sweptKeyFt = computeFutureTraps({
    ...baseParams,
    candles: sweptKeyCandles,
    swings: [],
    keyLevels: { pdh: 2656, pdl: 2644, pwh: null, pwl: null },
  });
  assert.equal(sweptKeyFt.nearestBullTrap, null, 'Already-swept PDH in current UTC day must be filtered out');
  assert.ok(sweptKeyFt.nearestBearTrap, 'Unswept PDL in current UTC day must remain active');

  // Stale OB older than 200 bars must be ignored while fresh OB is kept
  const obFt = computeFutureTraps({
    ...baseParams,
    swings: [],
    orderBlocks: [
      { id: 'old', direction: 'BEARISH', index: 10, time: candles[10].time, top: 2660, bottom: 2657, strength: 2, mitigated: false, mitigatedIndex: null },
      { id: 'fresh', direction: 'BULLISH', index: 210, time: candles[210].time, top: 2643, bottom: 2640, strength: 2, mitigated: false, mitigatedIndex: null },
    ],
  });
  assert.equal(obFt.nearestBullTrap, null, 'Stale >200-bar OB must be excluded');
  assert.ok(obFt.nearestBearTrap, 'Fresh unmitigated OB must be included');
});

// 11) OOS baseline equity math consistency
test('Backtest outOfSample returnPct uses IS ending equity as baseline', () => {
  const longSeries = makeDeterministicTestCandles(260);
  const res = runAnalysisAndBacktest('XAUUSD', '1h', longSeries, TEST_SETTINGS);
  const isPnl = res.backtest.trades
    .filter((t) => t.sampleSegment === 'IN_SAMPLE')
    .reduce((acc, t) => acc + t.pnlUsd, 0);
  const oosPnl = res.backtest.trades
    .filter((t) => t.sampleSegment === 'OUT_OF_SAMPLE')
    .reduce((acc, t) => acc + t.pnlUsd, 0);
  const expectedOosBase = Math.max(1, Number((TEST_SETTINGS.accountBalance + isPnl).toFixed(2)));
  const expectedOosReturnPct = Number(((oosPnl / expectedOosBase) * 100).toFixed(2));
  assert.equal(res.backtest.outOfSample.totalReturnPct, expectedOosReturnPct);
});

// 12) Trade-Accuracy Upgrades: MTF sign fix for shorts, 30m Judas Swing, and dynamic TP2/TP3 ordering
test('Accuracy upgrades: TOP_SHORT MTF sign, 30m Judas Swing, and dynamic R-ordering', () => {
  const mkShortSig = (mtfScore: number) => ({
    id: `sig-test-${mtfScore}`,
    symbol: 'XAUUSD' as const,
    interval: '15m' as const,
    barIndex: 100,
    time: 1_704_096_000,
    direction: 'TOP_SHORT' as const,
    pattern: 'JUDAS_SWING_SHORT' as const,
    patternLabelAr: 'اختبار',
    patternLabelEn: 'Test',
    entry: 2650,
    stopLoss: 2660,
    tp1: 2639,
    tp2: 2631,
    tp3: 2620,
    riskAmount: 10,
    rr1: 1.1,
    rr2: 1.9,
    rr3: 3.0,
    posterior: 68,
    priorUsed: 50,
    confluenceCount: 5,
    maxConfluences: 10,
    grade: 'A' as const,
    mtfScore,
    zScore: 1.6,
    rsiAtSignal: 70,
    adxAtSignal: 24,
    adxRollingOver: true,
    closeStrength: 0.72,
    volRatioAtSignal: 1.3,
    atrPctRank: 55,
    analog: null,
    factors: [],
    regimeAtSignal: 'BEARISH' as const,
    rangePositionPct: 82,
    atrAtSignal: 6,
    summaryAr: '',
    summaryEn: '',
  });
  const alignedShort = computeQuantitativeScore(mkShortSig(80));
  const opposingShort = computeQuantitativeScore(mkShortSig(-80));
  const alignedMtfScore = alignedShort.components.find((c) => c.key === 'mtf')?.rawScore ?? 0;
  const opposingMtfScore = opposingShort.components.find((c) => c.key === 'mtf')?.rawScore ?? 0;
  assert.equal(alignedMtfScore, 90, 'Aligned TOP_SHORT (+80) must score 90/100 on MTF');
  assert.equal(opposingMtfScore, 10, 'Opposing TOP_SHORT (-80) must score 10/100 on MTF');
  assert.ok(alignedShort.totalScore > opposingShort.totalScore);

  // 30m London Killzone Judas Swing check (08:00 UTC)
  const londonOpenSec = Date.UTC(2024, 0, 2, 8, 0, 0) / 1000;
  const bars30m = Array.from({ length: 26 }, (_, idx) => ({
    time: londonOpenSec - (25 - idx) * 1800,
    open: 2645,
    high: 2650,
    low: 2642,
    close: 2646,
    volume: 100,
  }));
  bars30m[25] = {
    time: londonOpenSec,
    open: 2649,
    high: 2654, // sweeps 2650 high
    low: 2644,
    close: 2645, // strong bearish rejection back inside range
    volume: 180,
  };
  const trap30m = detectReversalTrapAtBar(bars30m, 25, '30m', [], 4, 66, 1.8);
  assert.ok(trap30m, '30m London Killzone sweep must trigger a trap');
  assert.equal(trap30m.pattern, 'JUDAS_SWING_SHORT', '30m must now support JUDAS_SWING_SHORT');

  // Dynamic TP2/TP3 R-ordering invariant across generated signals
  const longSeries = makeDeterministicTestCandles(260);
  const res = runAnalysisAndBacktest('XAUUSD', '1h', longSeries, TEST_SETTINGS);
  for (const sig of res.snapshot.signals) {
    assert.ok(sig.rr1 > 0 && sig.rr2 > sig.rr1 && sig.rr3 > sig.rr2, 'Expected strictly increasing RR targets');
    assert.ok(sig.rr2 >= 1.45 && sig.rr2 <= 2.35, `TP2 R out of bounds: ${sig.rr2}`);
    assert.ok(sig.rr3 >= sig.rr2 + 0.64, `TP3 R must sit cleanly past TP2: ${sig.rr2} vs ${sig.rr3}`);
  }
});

console.log(`\nALL ${passed} VALIDATION TESTS PASSED.`);
