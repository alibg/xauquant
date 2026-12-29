import {
  applyCausalBayesianSeed,
  buildCausalBayesianSeeds,
  computeMarkovState,
  createInitialBayesianState,
  scoreBayesianPosterior,
  updateBayesianState,
} from './bayesianMarkov';
import { buildCrossScaleResolver, computePhysicsSeries } from './crossScalePhysics';
import {
  computeADX,
  computeApproxDeltaAndCVD,
  computeATR,
  computeAtrPercentile,
  computeDealingRange,
  computeEMA,
  computeKeyLevels,
  computeRSI,
  computeVolumeRatio,
  computeZScore,
} from './indicators';
import { buildCausalMTFResolver, findHistoricalAnalogs } from './mtf';
import { detectCausalSwings, detectFVGs, detectOrderBlocks, detectStructureBreaks } from './structure';
import { getMaxHoldBars } from './tradeMap';
import { detectReversalTrapAtBar } from './traps';
import type {
  AnalysisSnapshot,
  BacktestMetrics,
  BacktestResult,
  BacktestTrade,
  Candle,
  EngineSettings,
  FactorKey,
  JournalEntry,
  MarketSymbol,
  MonteCarloResult,
  MTFContext,
  PatternStats,
  QuantSignal,
  SignalGrade,
  Timeframe,
  TrapPattern,
} from './types';

function roundPrice(value: number, _symbol: MarketSymbol = 'XAUUSD'): number {
  return Number(value.toFixed(2));
}

function makeEmptyMetrics(): BacktestMetrics {
  return {
    totalTrades: 0,
    wins: 0,
    losses: 0,
    winRatePct: 0,
    avgR: 0,
    expectancyR: 0,
    profitFactor: 0,
    sharpeRatio: 0,
    maxDrawdownR: 0,
    maxDrawdownPct: 0,
    totalReturnPct: 0,
    netPnlUsd: 0,
    avgBarsHeld: 0,
  };
}

function computeMetricsFromTrades(trades: BacktestTrade[], startBalance: number): BacktestMetrics {
  if (trades.length === 0) return makeEmptyMetrics();

  let wins = 0;
  let losses = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let sumR = 0;
  let totalBars = 0;
  let equity = startBalance;
  let peakEquity = startBalance;
  let peakR = 0;
  let cumR = 0;
  let maxDdPct = 0;
  let maxDdR = 0;

  const returnsR: number[] = [];

  for (const t of trades) {
    if (t.netR > 0) {
      wins++;
      grossWinR += t.netR;
    } else {
      losses++;
      grossLossR += Math.abs(t.netR);
    }
    sumR += t.netR;
    cumR += t.netR;
    totalBars += t.barsHeld;
    returnsR.push(t.netR);

    equity += t.pnlUsd;
    if (equity > peakEquity) peakEquity = equity;
    if (cumR > peakR) peakR = cumR;

    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    const ddR = peakR - cumR;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    if (ddR > maxDdR) maxDdR = ddR;
  }

  const meanR = sumR / trades.length;
  const variance =
    trades.length > 1
      ? returnsR.reduce((acc, r) => acc + (r - meanR) ** 2, 0) / (trades.length - 1)
      : 0;
  const stdR = Math.sqrt(variance);
  // Trade-level Sharpe scaled by sqrt(min(trades, 60)) as conservative indicator
  const sharpeRatio = stdR > 0 ? (meanR / stdR) * Math.sqrt(Math.min(trades.length, 52)) : 0;
  const profitFactor = grossLossR > 0 ? grossWinR / grossLossR : grossWinR > 0 ? 9.99 : 0;
  const netPnlUsd = equity - startBalance;

  return {
    totalTrades: trades.length,
    wins,
    losses,
    winRatePct: Number(((wins / trades.length) * 100).toFixed(1)),
    avgR: Number(meanR.toFixed(2)),
    expectancyR: Number(meanR.toFixed(2)),
    profitFactor: Number(Math.min(9.99, profitFactor).toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    maxDrawdownR: Number(maxDdR.toFixed(2)),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    totalReturnPct: Number(((netPnlUsd / startBalance) * 100).toFixed(2)),
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    avgBarsHeld: Number((totalBars / trades.length).toFixed(1)),
  };
}

function runMonteCarloSimulation(
  trades: BacktestTrade[],
  startBalance: number,
  riskPct: number,
  iterations = 400,
): MonteCarloResult {
  const n = trades.length;
  if (n < 3) {
    return {
      iterations: 0,
      tradeCount: n,
      p5Equity: startBalance,
      p50Equity: startBalance,
      p95Equity: startBalance,
      p95MaxDdPct: 0,
      drawdown20ProbPct: 0,
      p5Curve: [startBalance],
      p50Curve: [startBalance],
      p95Curve: [startBalance],
      samplePaths: [],
    };
  }

  const rs = trades.map((t) => t.netR);
  // Deterministic PRNG so identical backtests produce stable Monte Carlo distributions
  let seed = 20261224 + n * 31;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const finalEquities: number[] = [];
  const maxDds: number[] = [];
  const stepBuckets: number[][] = Array.from({ length: n + 1 }, () => []);
  const samplePaths: number[][] = [];
  let dd20Count = 0;

  for (let it = 0; it < iterations; it++) {
    let eq = startBalance;
    let peak = startBalance;
    let maxDd = 0;
    const path: number[] = [startBalance];
    stepBuckets[0].push(startBalance);

    for (let s = 1; s <= n; s++) {
      const r = rs[Math.floor(rand() * n)];
      eq = Math.max(0, eq + eq * (riskPct / 100) * r);
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 100;
      if (dd > maxDd) maxDd = dd;
      stepBuckets[s].push(eq);
      if (it < 16) path.push(Number(eq.toFixed(2)));
    }

    if (it < 16) samplePaths.push(path);
    finalEquities.push(eq);
    maxDds.push(maxDd);
    if (maxDd >= 20) dd20Count += 1;
  }

  const percentile = (sorted: number[], p: number) => {
    if (sorted.length === 0) return startBalance;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
    return Number(sorted[idx].toFixed(2));
  };

  finalEquities.sort((a, b) => a - b);
  maxDds.sort((a, b) => a - b);

  const p5Curve: number[] = [];
  const p50Curve: number[] = [];
  const p95Curve: number[] = [];

  for (let s = 0; s <= n; s++) {
    const arr = stepBuckets[s].sort((a, b) => a - b);
    p5Curve.push(percentile(arr, 0.05));
    p50Curve.push(percentile(arr, 0.5));
    p95Curve.push(percentile(arr, 0.95));
  }

  return {
    iterations,
    tradeCount: n,
    p5Equity: percentile(finalEquities, 0.05),
    p50Equity: percentile(finalEquities, 0.5),
    p95Equity: percentile(finalEquities, 0.95),
    p95MaxDdPct: Number(percentile(maxDds, 0.95).toFixed(2)),
    drawdown20ProbPct: Number(((dd20Count / iterations) * 100).toFixed(1)),
    p5Curve,
    p50Curve,
    p95Curve,
    samplePaths,
  };
}

function gradeSignal(
  posterior: number,
  confluenceCount: number,
  mtfScore: number,
  zScoreAbs: number,
  isShort: boolean,
  rangePos: number,
  crossScaleScore = 0,
): SignalGrade {
  const zoneStrong = isShort ? rangePos >= 62 : rangePos <= 38;
  if (posterior >= 68 && confluenceCount >= 7 && (mtfScore >= 20 || crossScaleScore >= 36) && zoneStrong) {
    return 'A+';
  }
  if (posterior >= 61 && confluenceCount >= 6 && (mtfScore >= 0 || zScoreAbs >= 1.5 || crossScaleScore >= 26)) {
    return 'A';
  }
  if (posterior >= 54 && confluenceCount >= 4) return 'B';
  return 'C';
}

function detectCvdDivergence(
  candles: Candle[],
  cvd: number[],
  barIndex: number,
  isShort: boolean,
): boolean {
  if (barIndex < 22) return false;
  const lookbackStart = Math.max(0, barIndex - 20);
  const current = candles[barIndex];
  const currentCvd = cvd[barIndex];

  if (isShort) {
    let refPrice = -Infinity;
    let refCvd = -Infinity;
    for (let j = lookbackStart; j < barIndex - 2; j++) {
      if (candles[j].high > refPrice) {
        refPrice = candles[j].high;
        refCvd = cvd[j];
      }
    }
    return current.high >= refPrice * 0.999 && currentCvd < refCvd;
  }

  let refPrice = Infinity;
  let refCvd = Infinity;
  for (let j = lookbackStart; j < barIndex - 2; j++) {
    if (candles[j].low < refPrice) {
      refPrice = candles[j].low;
      refCvd = cvd[j];
    }
  }
  return current.low <= refPrice * 1.001 && currentCvd > refCvd;
}

interface TimeframeProfile {
  dealingLookback: number;
  majorLookback: number;
  maxHoldBars: number;
  cooldownBars: number;
  stopCooldownBars: number;
  maxFrictionR: number;
  minAdx: number;
  atrPctMin: number;
  minBodyAtr: number;
  atrMinMult: number;
  minStretchZ: number;
  rangeTopMin: number;
  rangeBotMax: number;
  strongTopMin: number;
  strongBotMax: number;
}

function getTimeframeProfile(interval: Timeframe): TimeframeProfile {
  switch (interval) {
    case '1m':
      return {
        dealingLookback: 60,
        majorLookback: 220,
        maxHoldBars: getMaxHoldBars('1m'),
        cooldownBars: 5,
        stopCooldownBars: 8,
        maxFrictionR: 0.24,
        minAdx: 14,
        atrPctMin: 12,
        minBodyAtr: 0.14,
        atrMinMult: 1.25,
        minStretchZ: 0.5,
        rangeTopMin: 62,
        rangeBotMax: 38,
        strongTopMin: 72,
        strongBotMax: 28,
      };
    case '5m':
      return {
        dealingLookback: 72,
        majorLookback: 220,
        maxHoldBars: getMaxHoldBars('5m'),
        cooldownBars: 6,
        stopCooldownBars: 9,
        maxFrictionR: 0.2,
        minAdx: 16,
        atrPctMin: 12,
        minBodyAtr: 0.14,
        atrMinMult: 1.35,
        minStretchZ: 0.55,
        rangeTopMin: 62,
        rangeBotMax: 38,
        strongTopMin: 70,
        strongBotMax: 30,
      };
    case '15m':
      return {
        dealingLookback: 80,
        majorLookback: 220,
        maxHoldBars: getMaxHoldBars('15m'),
        cooldownBars: 6,
        stopCooldownBars: 9,
        maxFrictionR: 0.19,
        minAdx: 14,
        atrPctMin: 12,
        minBodyAtr: 0.14,
        atrMinMult: 1.1,
        minStretchZ: 0.6,
        rangeTopMin: 62,
        rangeBotMax: 38,
        strongTopMin: 70,
        strongBotMax: 30,
      };
    case '1h':
      return {
        dealingLookback: 90,
        majorLookback: 240,
        maxHoldBars: getMaxHoldBars('1h'),
        cooldownBars: 6,
        stopCooldownBars: 9,
        maxFrictionR: 0.16,
        minAdx: 14,
        atrPctMin: 12,
        minBodyAtr: 0.14,
        atrMinMult: 1.0,
        minStretchZ: 0.5,
        rangeTopMin: 62,
        rangeBotMax: 38,
        strongTopMin: 70,
        strongBotMax: 30,
      };
    case '4h':
      return {
        dealingLookback: 96,
        majorLookback: 240,
        maxHoldBars: getMaxHoldBars('4h'),
        cooldownBars: 5,
        stopCooldownBars: 10,
        maxFrictionR: 0.16,
        minAdx: 14,
        atrPctMin: 12,
        minBodyAtr: 0.14,
        atrMinMult: 0.95,
        minStretchZ: 0.35,
        rangeTopMin: 60,
        rangeBotMax: 40,
        strongTopMin: 68,
        strongBotMax: 32,
      };
    case '1d':
      return {
        dealingLookback: 100,
        majorLookback: 240,
        maxHoldBars: getMaxHoldBars('1d'),
        cooldownBars: 5,
        stopCooldownBars: 8,
        maxFrictionR: 0.16,
        minAdx: 13,
        atrPctMin: 10,
        minBodyAtr: 0.12,
        atrMinMult: 0.95,
        minStretchZ: 0.45,
        rangeTopMin: 60,
        rangeBotMax: 40,
        strongTopMin: 68,
        strongBotMax: 32,
      };
  }
}

export function runAnalysisAndBacktest(
  symbol: MarketSymbol,
  interval: Timeframe,
  candles: Candle[],
  settings: EngineSettings,
  mtf: MTFContext | null = null,
  externalHtfCandles?: Partial<Record<Timeframe, Candle[]>>,
  journalEntries?: JournalEntry[],
): { snapshot: AnalysisSnapshot; backtest: BacktestResult } {
  const profile = getTimeframeProfile(interval);
  const mtfResolver = buildCausalMTFResolver(interval, candles, externalHtfCandles);
  const ema21 = computeEMA(candles, 21);
  const ema50 = computeEMA(candles, 50);
  const ema200 = computeEMA(candles, 200);
  const rsi = computeRSI(candles, 14);
  const atr = computeATR(candles, 14);
  const { adx, plusDI, minusDI } = computeADX(candles, 14);
  const volRatio = computeVolumeRatio(candles, 20);
  const zScore = computeZScore(candles, 20);
  const atrPercentile = computeAtrPercentile(atr, 80);
  const { barDelta, cvd } = computeApproxDeltaAndCVD(candles);

  const swings = detectCausalSwings(candles, rsi, settings.pivotLeft, settings.pivotRight);
  const breaks = detectStructureBreaks(candles, swings);
  const fvgs = detectFVGs(candles, atr);
  const orderBlocks = detectOrderBlocks(candles, atr);
  const physics = computePhysicsSeries(candles, atr);
  const crossResolver = buildCrossScaleResolver({
    primaryInterval: interval,
    primaryCandles: candles,
    physics,
    externalCandles: externalHtfCandles,
  });

  // Causal Heikin-Ashi directional state (+1 bull, -1 bear) computed strictly sequentially
  const haDir: number[] = new Array(candles.length).fill(0);
  if (candles.length > 0) {
    let prevHaO = (candles[0].open + candles[0].close) / 2;
    let prevHaC = prevHaO;
    for (let k = 0; k < candles.length; k++) {
      const ck = candles[k];
      const haC = (ck.open + ck.high + ck.low + ck.close) / 4;
      const haO = k === 0 ? (ck.open + ck.close) / 2 : (prevHaO + prevHaC) / 2;
      haDir[k] = haC >= haO ? 1 : -1;
      prevHaO = haO;
      prevHaC = haC;
    }
  }

  let bayesian = createInitialBayesianState();
  const bayesianSeeds = buildCausalBayesianSeeds(journalEntries, symbol);
  let bayesianSeedCursor = 0;
  const signals: QuantSignal[] = [];
  const trades: BacktestTrade[] = [];

  const warmup = Math.max(45, settings.pivotLeft + settings.pivotRight + 16);
  const splitIdx = warmup + Math.floor((candles.length - warmup) * 0.6);

  let activeTrade: {
    signal: QuantSignal;
    targetPrice: number;
    currentStop: number;
    breakevenActive: boolean;
    partialTaken: boolean;
    realizedPartialR: number;
    entryBar: number;
    activeFactors: Record<FactorKey, boolean>;
    riskUsd: number;
    units: number;
    sampleSegment: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  } | null = null;

  let lastSignalBar = -999;
  let lastSignalDir: 'TOP_SHORT' | 'BOTTOM_LONG' | null = null;
  let lastSignalAnchorPrice: number | null = null;
  let lastStopDir: 'TOP_SHORT' | 'BOTTOM_LONG' | null = null;
  let lastStopBar = -999;
  let equity = settings.accountBalance;
  let peakEquity = settings.accountBalance;
  const equityCurve: BacktestResult['equityCurve'] = [];

  if (candles.length > 0) {
    equityCurve.push({
      time: candles[Math.min(warmup, candles.length - 1)].time,
      equity,
      drawdownPct: 0,
      index: 0,
    });
  }

  const settleActiveTrade = (
    barTime: number,
    barIdx: number,
    rawExit: number,
    exitReason: BacktestTrade['exitReason'],
  ) => {
    if (!activeTrade) return;
    const {
      signal,
      targetPrice,
      currentStop,
      partialTaken,
      realizedPartialR,
      entryBar,
      activeFactors,
      riskUsd,
      units,
      sampleSegment,
    } = activeTrade;
    const isShort = signal.direction === 'TOP_SHORT';
    const directionMult = isShort ? -1 : 1;
    const grossMove = (rawExit - signal.entry) * directionMult;
    const remainingGrossR = signal.riskAmount > 0 ? grossMove / signal.riskAmount : 0;
    const grossR = partialTaken ? realizedPartialR + 0.5 * remainingGrossR : remainingGrossR;

    // Deduct spread/slippage + round-trip commission expressed in R-units
    const commissionPrice = signal.entry * (settings.commissionPct / 100);
    const totalFrictionPrice = settings.spreadCost + commissionPrice;
    const frictionR = signal.riskAmount > 0 ? totalFrictionPrice / signal.riskAmount : 0;
    const netR = Number((grossR - frictionR).toFixed(3));
    const pnlUsd = Number((netR * riskUsd).toFixed(2));
    equity = Number((equity + pnlUsd).toFixed(2));
    if (equity > peakEquity) peakEquity = equity;

    const ddPct = peakEquity > 0 ? Number((((peakEquity - equity) / peakEquity) * 100).toFixed(2)) : 0;

    trades.push({
      id: `tr-${trades.length + 1}`,
      signalId: signal.id,
      direction: signal.direction,
      pattern: signal.pattern,
      patternLabelAr: signal.patternLabelAr,
      patternLabelEn: signal.patternLabelEn,
      entryTime: signal.time,
      exitTime: barTime,
      entryPrice: signal.entry,
      exitPrice: roundPrice(rawExit, symbol),
      stopLoss: currentStop,
      targetPrice,
      exitReason,
      grossR: Number(grossR.toFixed(3)),
      netR,
      pnlUsd,
      equityAfter: equity,
      posterior: signal.posterior,
      sampleSegment,
      barsHeld: barIdx - entryBar,
    });

    equityCurve.push({
      time: barTime,
      equity,
      drawdownPct: ddPct,
      index: trades.length,
    });

    if (exitReason === 'SL') {
      lastStopDir = signal.direction;
      lastStopBar = barIdx;
    }

    // Update hierarchical Bayesian likelihoods STRICTLY AFTER trade resolves (pure scratch BE stays neutral)
    if (exitReason !== 'BE') {
      bayesian = updateBayesianState(
        bayesian,
        activeFactors,
        netR > 0,
        signal.direction,
        signal.regimeAtSignal,
      );
    }
    void units;
    activeTrade = null;
  };

  for (let i = warmup; i < candles.length; i++) {
    const c = candles[i];

    // Strictly causal seeding from closed personal journal trades resolved prior to current bar
    while (
      bayesianSeedCursor < bayesianSeeds.length &&
      bayesianSeeds[bayesianSeedCursor].timeSec <= c.time
    ) {
      bayesian = applyCausalBayesianSeed(bayesian, bayesianSeeds[bayesianSeedCursor]);
      bayesianSeedCursor += 1;
    }

    // 1. Check active trade chronologically FIRST (conservative: SL wins ties!)
    if (activeTrade) {
      const {
        signal,
        targetPrice,
        currentStop,
        breakevenActive,
        partialTaken,
        entryBar,
      } = activeTrade;
      const isShort = signal.direction === 'TOP_SHORT';
      let exitReason: 'TP' | 'SL' | 'BE' | 'TP1+TP' | 'TP1+BE' | 'TP1+TO' | 'TIMEOUT' | null = null;
      let rawExit = c.close;

      const slHit = isShort ? c.high >= currentStop : c.low <= currentStop;
      const tp1Hit = isShort ? c.low <= signal.tp1 : c.high >= signal.tp1;
      const tpHit = isShort ? c.low <= targetPrice : c.high >= targetPrice;

      if (slHit) {
        exitReason = partialTaken ? 'TP1+BE' : breakevenActive ? 'BE' : 'SL';
        rawExit = currentStop;
      } else if (
        settings.usePartialTp &&
        settings.targetTp !== 'TP1' &&
        !partialTaken &&
        tp1Hit
      ) {
        // Smart Scale-Out: lock 50% at TP1 and move stop to breakeven (+friction buffer)
        const beOffset = settings.spreadCost * 0.25;
        activeTrade.partialTaken = true;
        activeTrade.realizedPartialR = 0.5 * signal.rr1;
        activeTrade.currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
        activeTrade.breakevenActive = true;
      } else if (tpHit) {
        exitReason = partialTaken ? 'TP1+TP' : 'TP';
        rawExit = targetPrice;
      } else if (i - entryBar >= profile.maxHoldBars) {
        exitReason = partialTaken ? 'TP1+TO' : 'TIMEOUT';
        rawExit = c.close;
      } else if (
        settings.useBreakeven &&
        settings.targetTp !== 'TP1' &&
        !partialTaken &&
        !breakevenActive &&
        signal.riskAmount > 0
      ) {
        // Ratchet stop to Breakeven (+friction buffer) once price moves +1.6R in our favor
        const favorable = isShort ? signal.entry - c.low : c.high - signal.entry;
        if (favorable >= signal.riskAmount * 1.6) {
          const beOffset = settings.spreadCost * 0.25;
          activeTrade.currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
          activeTrade.breakevenActive = true;
        }
      }

      if (exitReason) {
        settleActiveTrade(c.time, i, rawExit, exitReason);
      }
    }

    // 2. Prevent micro-bar clustering
    if (i - lastSignalBar < profile.cooldownBars) continue;

    const localAtr = atr[i];
    const localRsi = rsi[i];
    if (localAtr === null || localRsi === null || localAtr <= 0) continue;

    // Strictly causal CHoCH check on [i-4..i] passed into sweep+displacement trap detector
    const hasRecentBearChoch = breaks.some(
      (b) => b.index <= i && i - b.index <= 4 && b.kind === 'CHoCH' && b.direction === 'BEARISH',
    );
    const hasRecentBullChoch = breaks.some(
      (b) => b.index <= i && i - b.index <= 4 && b.kind === 'CHoCH' && b.direction === 'BULLISH',
    );

    let trap = detectReversalTrapAtBar(candles, i, interval, swings, localAtr, localRsi, volRatio[i], {
      recentBearChoch: hasRecentBearChoch,
      recentBullChoch: hasRecentBullChoch,
    });
    const dealingRange = computeDealingRange(candles, swings, i, profile.dealingLookback);
    const majorRange = computeDealingRange(candles, swings, i, profile.majorLookback);

    // Causal Peak/Trough Heikin-Ashi Shift detector: catches clean structural Tops & Bottoms at range extremes
    if (!trap && settings.highPrecisionOnly) {
      const haBearFlip =
        haDir[i] === -1 && haDir[i - 1] === 1 && c.close < c.open && c.close < candles[i - 1].low;
      const haBullFlip =
        haDir[i] === 1 && haDir[i - 1] === -1 && c.close > c.open && c.close > candles[i - 1].high;

      if (haBearFlip && dealingRange.positionPct >= 62 && hasRecentBearChoch) {
        let peak18 = -Infinity;
        let peakRecent = -Infinity;
        for (let k = Math.max(0, i - 18); k <= i; k++) {
          if (candles[k].high > peak18) peak18 = candles[k].high;
          if (k >= i - 6 && candles[k].high > peakRecent) peakRecent = candles[k].high;
        }
        if (peakRecent >= peak18 - localAtr * 0.35) {
          trap = {
            direction: 'TOP_SHORT',
            pattern: 'WYCKOFF_UTAD',
            labelAr: 'قمة انعكاس مؤكدة',
            labelEn: 'Confirmed Top Shift',
            strength: 0.88,
            summaryAr: 'انعكاس قمة مؤكد عند الطرف العلوي للنطاق مع تحوّل الزخم وكسر هيكل CHoCH.',
            summaryEn: 'Confirmed peak reversal at upper range extreme with momentum flip and CHoCH break.',
            hasDivergence: localRsi >= 54,
          };
        }
      } else if (haBullFlip && dealingRange.positionPct <= 38 && hasRecentBullChoch) {
        let trough18 = Infinity;
        let troughRecent = Infinity;
        for (let k = Math.max(0, i - 18); k <= i; k++) {
          if (candles[k].low < trough18) trough18 = candles[k].low;
          if (k >= i - 6 && candles[k].low < troughRecent) troughRecent = candles[k].low;
        }
        if (troughRecent <= trough18 + localAtr * 0.35) {
          trap = {
            direction: 'BOTTOM_LONG',
            pattern: 'WYCKOFF_SPRING',
            labelAr: 'قاع انعكاس مؤكد',
            labelEn: 'Confirmed Bottom Shift',
            strength: 0.88,
            summaryAr: 'انعكاس قاع مؤكد عند الطرف السفلي للنطاق مع تحوّل الزخم وكسر هيكل CHoCH.',
            summaryEn: 'Confirmed trough reversal at lower range extreme with momentum flip and CHoCH break.',
            hasDivergence: localRsi <= 46,
          };
        }
      }
    }
    if (!trap) continue;

    // Enforce strict causal alternating sequence (Bottom -> Top -> Bottom) + mature opposite swing
    if (settings.highPrecisionOnly) {
      if (lastSignalDir === trap.direction) continue;
      if (activeTrade) {
        if (activeTrade.signal.direction === trap.direction) continue;
        const canFlip =
          activeTrade.partialTaken || activeTrade.breakevenActive || i - activeTrade.entryBar >= 8;
        if (!canFlip) continue;
      }
    } else if (activeTrade && activeTrade.signal.direction === trap.direction) {
      continue;
    }

    const isShort = trap.direction === 'TOP_SHORT';
    const markov = computeMarkovState(candles, ema21, ema50, atr, i);

    // Causal zone alignment check
    const inOptimalZone = isShort
      ? dealingRange.positionPct >= profile.rangeTopMin
      : dealingRange.positionPct <= profile.rangeBotMax;
    const inStrongZone = isShort
      ? dealingRange.positionPct >= profile.strongTopMin
      : dealingRange.positionPct <= profile.strongBotMax;
    const inOte = isShort
      ? c.high >= dealingRange.oteShortLow
      : c.low <= dealingRange.oteLongHigh;

    // Causal unmitigated FVG or OB confluence nearby
    const nearFvg = fvgs.some((z) => {
      if (z.startIndex >= i - 1 || i - z.startIndex > 85) return false;
      if (z.mitigated && z.mitigatedIndex !== null && z.mitigatedIndex < i - 1) return false;
      if (isShort && z.direction !== 'BEARISH') return false;
      if (!isShort && z.direction !== 'BULLISH') return false;
      return c.high >= z.bottom - localAtr * 0.5 && c.low <= z.top + localAtr * 0.5;
    });

    const nearOb = orderBlocks.some((ob) => {
      if (ob.index >= i - 1 || i - ob.index > 95) return false;
      if (ob.mitigated && ob.mitigatedIndex !== null && ob.mitigatedIndex < i - 1) return false;
      if (isShort && ob.direction !== 'BEARISH') return false;
      if (!isShort && ob.direction !== 'BULLISH') return false;
      return c.high >= ob.bottom - localAtr * 0.45 && c.low <= ob.top + localAtr * 0.45;
    });

    // Recent causal CHoCH confirmation
    const recentChoch = breaks.some(
      (b) =>
        b.index <= i &&
        i - b.index <= 14 &&
        b.kind === 'CHoCH' &&
        ((isShort && b.direction === 'BEARISH') || (!isShort && b.direction === 'BULLISH')),
    );

    const markovSupport =
      markov.reversalProbability >= 0.22 ||
      (isShort && markov.currentRegime === 'BEARISH') ||
      (!isShort && markov.currentRegime === 'BULLISH');

    const localZ = zScore[i] ?? 0;
    const localAtrPct = atrPercentile[i] ?? 50;
    const hasCvdDiv = detectCvdDivergence(candles, cvd, i, isShort);
    const hasZExhaustion = isShort ? localZ >= 1.4 : localZ <= -1.4;
    // Strictly causal closed higher-timeframe MTF alignment at bar timestamp c.time (never leak live future mtf)
    const barMtf = mtfResolver.atTime(c.time);
    const hasBarMtf = barMtf.timeframes.some((tf) => tf.available);
    const activeMtf = hasBarMtf ? barMtf : null;
    const mtfScore = activeMtf ? (isShort ? activeMtf.alignmentShort : activeMtf.alignmentLong) : 0;
    const hasMtfAlignment = activeMtf ? mtfScore >= 16 : false;

    const crossScale = crossResolver.evaluateAtSignal({
      barIndex: i,
      timeSec: c.time,
      direction: trap.direction,
      barHigh: c.high,
      barLow: c.low,
      barClose: c.close,
      localAtr,
    });

    const activeFactors: Record<FactorKey, boolean> = {
      zoneAlignment: inOptimalZone,
      liquidityTrap: trap.strength >= 0.85,
      fvgObConfluence: nearFvg || nearOb,
      rsiDivergence: trap.hasDivergence,
      cvdDivergence: hasCvdDiv,
      exhaustionZScore: hasZExhaustion,
      mtfConfluence: hasMtfAlignment,
      chochConfirm: recentChoch,
      markovReversal: markovSupport,
      volumeExpansion: volRatio[i] >= 1.15,
    };

    const details: Record<FactorKey, { ar: string; en: string }> = {
      zoneAlignment: {
        ar: inOte
          ? `داخل جيب OTE الذهبي (${dealingRange.positionPct.toFixed(0)}%)`
          : `الموقع في النطاق ${dealingRange.positionPct.toFixed(0)}%`,
        en: inOte
          ? `Inside OTE pocket (${dealingRange.positionPct.toFixed(0)}%)`
          : `Range position ${dealingRange.positionPct.toFixed(0)}%`,
      },
      liquidityTrap: {
        ar: trap.labelAr,
        en: trap.labelEn,
      },
      fvgObConfluence: {
        ar: nearOb && nearFvg ? 'تطابق FVG + Order Block' : nearOb ? 'ارتكاز على Order Block' : nearFvg ? 'تغطية فراغ FVG' : 'خارج منطقة FVG/OB',
        en: nearOb && nearFvg ? 'FVG + Order Block overlap' : nearOb ? 'Order Block reaction' : nearFvg ? 'FVG mitigation' : 'No FVG/OB overlap',
      },
      rsiDivergence: {
        ar: trap.hasDivergence ? `دايفرجنس RSI (${localRsi.toFixed(1)})` : `RSI محايد (${localRsi.toFixed(1)})`,
        en: trap.hasDivergence ? `RSI divergence (${localRsi.toFixed(1)})` : `Neutral RSI (${localRsi.toFixed(1)})`,
      },
      cvdDivergence: {
        ar: hasCvdDiv ? 'امتصاص / دايفرجنس دلتا CVD' : 'تدفق دلتا موافق للسعر',
        en: hasCvdDiv ? 'CVD absorption / divergence' : 'CVD aligned with price',
      },
      exhaustionZScore: {
        ar: hasZExhaustion ? `تمدد إحصائي Z = ${localZ >= 0 ? '+' : ''}${localZ.toFixed(2)}` : `Z-Score طبيعي (${localZ.toFixed(2)})`,
        en: hasZExhaustion ? `Exhaustion stretch Z = ${localZ >= 0 ? '+' : ''}${localZ.toFixed(2)}` : `Normal Z-Score (${localZ.toFixed(2)})`,
      },
      mtfConfluence: {
        ar: activeMtf
          ? (hasMtfAlignment ? `توافق الفريمات الأعلى (${mtfScore >= 0 ? '+' : ''}${mtfScore})` : `فريمات أعلى غير داعمة (${mtfScore >= 0 ? '+' : ''}${mtfScore})`)
          : 'دون بيانات فريم أعلى',
        en: activeMtf
          ? (hasMtfAlignment ? `HTF confluence aligned (${mtfScore >= 0 ? '+' : ''}${mtfScore})` : `HTF neutral/headwind (${mtfScore >= 0 ? '+' : ''}${mtfScore})`)
          : 'No HTF context',
      },
      chochConfirm: {
        ar: recentChoch ? 'تأكيد تغير هيكل CHoCH' : 'قبل كسر الهيكل',
        en: recentChoch ? 'Recent CHoCH shift' : 'Pre-CHoCH anticipation',
      },
      markovReversal: {
        ar: `احتمال تغير النظام ${(markov.reversalProbability * 100).toFixed(0)}%`,
        en: `Regime flip odds ${(markov.reversalProbability * 100).toFixed(0)}%`,
      },
      volumeExpansion: {
        ar: `حجم التداول ${volRatio[i].toFixed(2)}× المتوسط`,
        en: `Volume ${volRatio[i].toFixed(2)}× average`,
      },
    };

    const scoredRaw = scoreBayesianPosterior(
      bayesian,
      activeFactors,
      details,
      trap.direction,
      markov.currentRegime,
    );
    const crossPosteriorShift = Math.max(-4.5, Math.min(6.5, crossScale.crossScaleScore * 0.08));
    const scored = {
      ...scoredRaw,
      posterior: Number(Math.max(5, Math.min(95, scoredRaw.posterior + crossPosteriorShift)).toFixed(1)),
    };
    const confluenceCount = Object.values(activeFactors).filter(Boolean).length;

    // Dynamic post-stop cooldown: avoid repeatedly catching the same knife
    if (settings.highPrecisionOnly && lastStopDir === trap.direction && i - lastStopBar < profile.stopCooldownBars) continue;

    const barSpan = Math.max(0.0001, c.high - c.low);
    const closeStrength = isShort
      ? Number(((c.high - c.close) / barSpan).toFixed(2))
      : Number(((c.close - c.low) / barSpan).toFixed(2));

    const localAdx = adx[i] ?? 20;
    const prevAdx = i >= 2 ? (adx[i - 2] ?? localAdx) : localAdx;
    const adxRollingOver = localAdx >= 22 && localAdx < prevAdx;
    const pdi = plusDI[i] ?? 20;
    const mdi = minusDI[i] ?? 20;
    const oppAdxFloor = interval === '4h' || interval === '1d' ? 27 : interval === '1h' ? 31 : 34;
    const opposingTrendStrong = isShort
      ? pdi > mdi && localAdx >= oppAdxFloor && !adxRollingOver
      : mdi > pdi && localAdx >= oppAdxFloor && !adxRollingOver;

    // Symmetric macro-trend awareness (stable even before bar 200 when ema200 is still warming up)
    const e21 = ema21[i];
    const e50 = ema50[i];
    const e200 = ema200[i];
    const macroBear =
      e50 !== null && e200 !== null
        ? (e50 < e200 && (c.close < e50 || (e21 !== null && e21 < e50))) ||
          (e21 !== null && e21 < e50 && c.close < e21 && c.close < e50 && c.close < e200)
        : (e21 !== null && e50 !== null ? e21 < e50 : false);
    const macroBull =
      e50 !== null && e200 !== null
        ? (e50 > e200 && (c.close > e50 || (e21 !== null && e21 > e50))) ||
          (e21 !== null && e21 > e50 && c.close > e21 && c.close > e50 && c.close > e200)
        : (e21 !== null && e50 !== null ? e21 > e50 : false);
    const fightingMacro = (isShort && macroBull) || (!isShort && macroBear);

    // Structural Stop Loss anchored behind the swept liquidity Top/Bottom (wider window for post-CHoCH bases)
    const entry = roundPrice(c.close, symbol);
    const frictionPrice = settings.spreadCost + entry * (settings.commissionPct / 100);
    const stopLookback =
      trap.pattern === 'STOP_HUNT_LONG' || trap.pattern === 'STOP_HUNT_SHORT' || recentChoch ? 10 : 3;
    let sweepExtreme = isShort ? c.high : c.low;
    for (let k = Math.max(0, i - stopLookback); k < i; k++) {
      sweepExtreme = isShort ? Math.max(sweepExtreme, candles[k].high) : Math.min(sweepExtreme, candles[k].low);
    }
    const rawStop = isShort
      ? sweepExtreme + localAtr * settings.atrStopBuffer
      : sweepExtreme - localAtr * settings.atrStopBuffer;
    const minRisk = Math.max(localAtr * profile.atrMinMult, frictionPrice / Math.max(0.16, profile.maxFrictionR));
    const maxRisk = localAtr * 3.8;
    const unclampedRisk = Math.abs(rawStop - entry);
    const riskAmount = Math.min(maxRisk, Math.max(minRisk, unclampedRisk));
    const stopLoss = roundPrice(isShort ? entry + riskAmount : entry - riskAmount, symbol);

    const hasStructuralProof =
      recentChoch || hasCvdDiv || trap.hasDivergence || nearOb || nearFvg;
    const hasMajorTurnProof =
      recentChoch && (hasCvdDiv || trap.hasDivergence || nearOb || nearFvg);

    const localAtrVal = localAtr;
    const minAnchorSwing = localAtrVal * 1.3;
    if (settings.highPrecisionOnly && lastSignalDir && lastSignalAnchorPrice !== null) {
      if (isShort && lastSignalDir === 'BOTTOM_LONG' && c.high < lastSignalAnchorPrice + minAnchorSwing) {
        continue;
      }
      if (!isShort && lastSignalDir === 'TOP_SHORT' && c.low > lastSignalAnchorPrice - minAnchorSwing) {
        continue;
      }
    }

    // Require minimum Bayesian posterior AND high-precision confluence gates
    const effectiveMinPosterior = activeMtf
      ? Math.max(settings.highPrecisionOnly ? 52 : 50, settings.minPosterior)
      : Math.max(settings.highPrecisionOnly ? 49 : 46, settings.minPosterior - 3);
    const minConfluencesRequired = settings.highPrecisionOnly ? 4 : 3;
    if (scored.posterior < effectiveMinPosterior || localAtrPct < profile.atrPctMin) continue;

    if (settings.highPrecisionOnly) {
      // 0. Timeframe-Calibrated Friction-to-Risk Gate (deducts real spread+fees honestly in backtest)
      const estFrictionR = riskAmount > 0 ? frictionPrice / riskAmount : 1;
      if (estFrictionR > profile.maxFrictionR) continue;

      // 1. Directional Reversal Close Strength & Dead-Volatility Rejection Guard
      const directionalCandle = isShort ? c.close < c.open : c.close > c.open;
      if (!directionalCandle) continue;
      const minCs = interval === '1m' || interval === '5m' ? 0.56 : interval === '15m' ? 0.55 : 0.53;
      if (closeStrength < minCs) continue;
      if (localAtrPct < 18 && (volRatio[i] < 1.22 || closeStrength < 0.58)) continue;

      const hasStretchZ = isShort ? localZ >= profile.minStretchZ : localZ <= -profile.minStretchZ;
      const isIntradayReversalTf = interval === '5m' || interval === '15m' || interval === '1h';
      const inQualityRevZone =
        inStrongZone ||
        inOte ||
        (isShort ? dealingRange.positionPct >= 58 : dealingRange.positionPct <= 42);
      const stretchedIntradayExtreme =
        isIntradayReversalTf &&
        inQualityRevZone &&
        (isShort ? localZ >= Math.max(0.65, profile.minStretchZ) : localZ <= -Math.max(0.65, profile.minStretchZ)) &&
        hasStructuralProof;

      // 2. Higher-Timeframe & Bidirectional Cross-Scale Resonance:
      //    Allow LTF sniper execution directly on 4H/1D Major Tops & Bottoms (MACRO_TO_MICRO)
      //    and boost HTF turns confirmed by closed LTF CHoCH/Sweep/Hawkes (MICRO_TO_MACRO).
      const macroAnchoredSniper =
        crossScale.macroExtremeMatch &&
        crossScale.crossScaleScore >= 24 &&
        (isShort ? crossScale.ouZScore >= 0.75 : crossScale.ouZScore <= -0.75) &&
        hasStructuralProof;
      const majorExtremeSweep =
        ((isShort ? dealingRange.positionPct >= 66 : dealingRange.positionPct <= 34) &&
          trap.strength >= 0.85 &&
          hasMajorTurnProof) ||
        (macroAnchoredSniper && (recentChoch || (hasCvdDiv && trap.hasDivergence)));

      if (confluenceCount < minConfluencesRequired && !(majorExtremeSweep && confluenceCount >= 3)) continue;

      // Guard against fading heavy toxic one-sided informed flow (VPIN) without structural CHoCH / LTF shift
      if (crossScale.vpin >= 0.70 && !recentChoch && !crossScale.ltfMicroConfirm && !majorExtremeSweep) {
        continue;
      }

      if (activeMtf) {
        const minMtfAllowed = majorExtremeSweep ? -30 : stretchedIntradayExtreme ? -28 : -4;
        if (mtfScore < minMtfAllowed) continue;
      }

      // 2b. Anti-Blind-Fade Hurst Filter:
      //     When Hurst H > 0.62 signals strong persistent drift without macro extreme, LTF CHoCH,
      //     local CHoCH, or Hawkes exhaustion, avoid fading persistent breakouts blindly.
      if (
        crossScale.hurst > 0.62 &&
        !crossScale.macroExtremeMatch &&
        !crossScale.ltfMicroConfirm &&
        !recentChoch &&
        crossScale.hawkesExhaustion < 0.35
      ) {
        continue;
      }

      // 3. Filter dead chop & runaway trends
      if (localAdx < profile.minAdx && !majorExtremeSweep) continue;
      if (localAdx >= 35 && (isIntradayReversalTf || interval === '1m' ? !recentChoch && !crossScale.ltfMicroConfirm : !adxRollingOver && !recentChoch && !crossScale.ltfMicroConfirm)) {
        continue;
      }
      if (opposingTrendStrong && !hasMajorTurnProof && !macroAnchoredSniper) continue;

      // 4. Institutional Top/Bottom & Trend Structure:
      //    Enforce true local AND major range polarity so small-TF trades come from genuine peaks/troughs,
      //    never buying "Bottoms" near the top of the major swing or shorting "Tops" in major discount.
      const inTruePolarity = isShort
        ? dealingRange.positionPct >= profile.rangeTopMin
        : dealingRange.positionPct <= profile.rangeBotMax;
      if (!inTruePolarity) continue;

      const isMajorExtremeLocal = isShort ? dealingRange.positionPct >= 78 : dealingRange.positionPct <= 22;
      const inMajorHalf = isShort ? majorRange.positionPct >= 48 : majorRange.positionPct <= 52;
      const climacticMajorTurn =
        isMajorExtremeLocal &&
        (isShort ? localZ >= 1.1 : localZ <= -1.1) &&
        hasStructuralProof &&
        (recentChoch || (hasCvdDiv && trap.hasDivergence));
      if (!inMajorHalf && !climacticMajorTurn) continue;

      const e21Aligned = e21 !== null && e50 !== null ? (isShort ? e21 < e50 : e21 > e50) : false;
      const fullEmaAligned =
        e21 !== null && e50 !== null && e200 !== null
          ? (isShort ? e21 < e50 && e50 < e200 && c.close < e50 : e21 > e50 && e50 > e200 && c.close > e50)
          : e21 !== null && e50 !== null
            ? (isShort ? e21 < e50 && c.close < e50 : e21 > e50 && c.close > e50)
            : false;

      if (interval === '1d') {
        if (isShort ? dealingRange.positionPct < 60 : dealingRange.positionPct > 40) continue;
        const dailyMajorTopAllowed =
          isShort &&
          dealingRange.positionPct >= 72 &&
          localZ >= 0.75 &&
          trap.strength >= 0.85 &&
          (adxRollingOver || hasMajorTurnProof || trap.hasDivergence || hasCvdDiv);
        if (fightingMacro && !(majorExtremeSweep && localAdx < 30 && e21Aligned) && !dailyMajorTopAllowed) continue;
      }

      const macroHtfReversal =
        e50 !== null &&
        e200 !== null &&
        (isShort ? e50 < e200 : e50 > e200) &&
        (!activeMtf || mtfScore >= 6) &&
        closeStrength >= 0.53 &&
        (hasStructuralProof || adxRollingOver);

      // Clean pullback into liquidity pool with local EMA alignment OR confirmed CHoCH/Div Top-Bottom turn
      const localTrendPullback =
        e21Aligned &&
        inOptimalZone &&
        closeStrength >= 0.54 &&
        (hasStructuralProof || adxRollingOver || inStrongZone || inOte);

      const strongDivTurn = hasCvdDiv && trap.hasDivergence;
      const confirmedExtremeReversal =
        inQualityRevZone &&
        closeStrength >= (crossScale.ltfMicroConfirm ? 0.51 : 0.54) &&
        (!fightingMacro
          ? (recentChoch ||
            strongDivTurn ||
            crossScale.ltfMicroConfirm ||
            (trap.strength >= 0.88 && (nearOb || nearFvg)) ||
            stretchedIntradayExtreme)
          : (majorExtremeSweep ||
            crossScale.ltfMicroConfirm ||
            (inStrongZone && hasMajorTurnProof) ||
            (stretchedIntradayExtreme && !opposingTrendStrong)));

      // Prevent knife-catching / fading fresh vertical breakouts at range edges without CHoCH
      const counterLocalTrend = e21 !== null && e50 !== null ? (isShort ? e21 > e50 : e21 < e50) : false;
      if (interval === '1m' && counterLocalTrend) {
        const fastTurnSafe =
          inStrongZone &&
          (recentChoch || strongDivTurn) &&
          (nearOb || nearFvg || hasCvdDiv || trap.hasDivergence);
        if (!fastTurnSafe) continue;
      }
      if (interval === '5m' || interval === '15m') {
        const atBreakoutEdge = isShort ? dealingRange.positionPct >= 90 : dealingRange.positionPct <= 12;
        if (atBreakoutEdge && (!recentChoch || counterLocalTrend)) continue;
      }
      if (interval === '1h' && counterLocalTrend && !recentChoch && !isShort && dealingRange.positionPct <= 10) {
        continue;
      }
      if (interval === '5m' && counterLocalTrend) {
        const safe5mTurn =
          inQualityRevZone &&
          (isShort ? localZ >= 0.65 : localZ <= -0.65) &&
          hasStructuralProof &&
          (recentChoch || nearOb || nearFvg || hasCvdDiv || trap.hasDivergence);
        if (!safe5mTurn) continue;
      }

      const extremeAllowedAgainstMacro =
        !fightingMacro ||
        e21Aligned ||
        (stretchedIntradayExtreme && !opposingTrendStrong) ||
        (inStrongZone && hasMajorTurnProof && !opposingTrendStrong);

      if (
        (!fullEmaAligned && !localTrendPullback && !(macroHtfReversal && inOptimalZone) && !confirmedExtremeReversal) ||
        !extremeAllowedAgainstMacro
      ) {
        continue;
      }

      // 5. Require real structural, orderflow, zone, or exhaustion proof alongside the liquidity trap
      if (!hasStructuralProof && !adxRollingOver) continue;
      if ((interval === '1m' || interval === '5m') && !inQualityRevZone && !fullEmaAligned && !localTrendPullback) continue;

      // 6. Candle Body + Causal Momentum / Reversal Confirmation (eliminates 2-bar lagging HA deadlock)
      const bodyAtr = Math.abs(c.close - c.open) / localAtr;
      const minBodyRequired = isIntradayReversalTf ? Math.max(profile.minBodyAtr, 0.16) : profile.minBodyAtr;
      if (bodyAtr < minBodyRequired) continue;
      const haAligned = haDir[i] === (isShort ? -1 : 1);
      const trendPullbackSnap =
        e21Aligned &&
        (inOptimalZone || Math.abs(localZ) >= 1.35) &&
        (isShort ? localZ >= (interval === '1d' ? 0.35 : 0.6) : localZ <= (interval === '1d' ? -0.35 : -0.9));
      const decisiveReversalCandle =
        closeStrength >= 0.56 &&
        bodyAtr >= 0.22 &&
        (recentChoch || hasStretchZ || (trap.strength >= 0.86 && (hasCvdDiv || trap.hasDivergence || nearOb || nearFvg)));
      if (!haAligned && !trendPullbackSnap && !decisiveReversalCandle) continue;

      // 7. True Peak/Trough Anchor Proximity & Statistical Stretch Filter (prevents chasing late moves or dead mid-chop)
      let hi12 = -Infinity;
      let lo12 = Infinity;
      for (let k = Math.max(0, i - 12); k <= i; k++) {
        if (candles[k].high > hi12) hi12 = candles[k].high;
        if (candles[k].low < lo12) lo12 = candles[k].low;
      }
      const prevHighRef = i > 0 ? Math.max(c.high, candles[i - 1].high) : c.high;
      const prevLowRef = i > 0 ? Math.min(c.low, candles[i - 1].low) : c.low;
      const extDistPrevAtr = isShort ? (hi12 - prevHighRef) / localAtr : (prevLowRef - lo12) / localAtr;

      if (!inOptimalZone && (!fullEmaAligned || (isShort ? localZ <= -0.5 : localZ >= 0.5))) continue;
      const stretchExempt =
        (recentChoch && e21Aligned) ||
        (interval === '4h' && (isShort ? localZ >= -0.1 : localZ <= 0.1) && (recentChoch || inStrongZone)) ||
        (interval === '1d' && e21Aligned && inOptimalZone);
      if (!stretchExempt && !hasStretchZ) continue;
      if (isShort ? localZ <= (recentChoch ? -1.45 : -0.95) : localZ >= (recentChoch ? 1.45 : 0.95)) continue;
      const maxAnchorDist = recentChoch ? 1.35 : 0.72;
      if (extDistPrevAtr > maxAnchorDist && !(recentChoch && nearOb)) continue;
    } else if (confluenceCount < 3) {
      continue;
    }

    // If an earlier opposite-direction trade is still open, only flip it early on high-conviction CHoCH/strong turn
    if (activeTrade && activeTrade.signal.direction !== trap.direction) {
      if (!hasMajorTurnProof && scored.posterior < 60) continue;
      settleActiveTrade(c.time, i, c.close, activeTrade.partialTaken ? 'TP1+TO' : 'TIMEOUT');
    }

    // Smart Liquidity-Aware TP1 anchored toward Dealing Range Equilibrium (clamped 1.15R..1.85R)
    const eqMove = isShort ? entry - dealingRange.equilibrium : dealingRange.equilibrium - entry;
    const eqR = riskAmount > 0 ? eqMove / riskAmount : 1.5;
    const tp1R = Number(Math.max(1.15, Math.min(1.85, eqR > 0.8 ? eqR : 1.5)).toFixed(2));
    const tp1 = roundPrice(isShort ? entry - riskAmount * tp1R : entry + riskAmount * tp1R, symbol);
    const tp2 = roundPrice(isShort ? entry - riskAmount * 2.5 : entry + riskAmount * 2.5, symbol);
    const tp3 = roundPrice(isShort ? entry - riskAmount * 3.8 : entry + riskAmount * 3.8, symbol);
    const grade = gradeSignal(
      scored.posterior,
      confluenceCount,
      mtfScore,
      Math.abs(localZ),
      isShort,
      dealingRange.positionPct,
      crossScale.crossScaleScore,
    );

    const signal: QuantSignal = {
      id: `sig-${symbol}-${interval}-${c.time}`,
      symbol,
      interval,
      barIndex: i,
      time: c.time,
      direction: trap.direction,
      pattern: trap.pattern,
      patternLabelAr: trap.labelAr,
      patternLabelEn: trap.labelEn,
      entry,
      stopLoss,
      tp1,
      tp2,
      tp3,
      riskAmount: roundPrice(riskAmount, symbol),
      rr1: tp1R,
      rr2: 2.5,
      rr3: 3.8,
      posterior: scored.posterior,
      priorUsed: scored.priorUsed,
      confluenceCount,
      maxConfluences: 10,
      grade,
      mtfScore,
      zScore: localZ,
      rsiAtSignal: Number(localRsi.toFixed(1)),
      adxAtSignal: localAdx,
      adxRollingOver,
      closeStrength,
      volRatioAtSignal: Number(volRatio[i].toFixed(2)),
      atrPctRank: localAtrPct,
      analog: null,
      factors: scored.contributions,
      regimeAtSignal: markov.currentRegime,
      rangePositionPct: Number(dealingRange.positionPct.toFixed(1)),
      atrAtSignal: roundPrice(localAtr, symbol),
      summaryAr: trap.summaryAr,
      summaryEn: trap.summaryEn,
      crossScale,
    };

    signals.push(signal);
    lastSignalBar = i;
    lastSignalDir = trap.direction;
    lastSignalAnchorPrice = isShort
      ? Math.max(c.high, candles[Math.max(0, i - 1)].high)
      : Math.min(c.low, candles[Math.max(0, i - 1)].low);

    // Open simulated trade if no trade is currently open
    if (!activeTrade) {
      const targetPrice =
        settings.targetTp === 'TP1' ? tp1 : settings.targetTp === 'TP3' ? tp3 : tp2;
      const riskUsd = equity * (settings.riskPerTradePct / 100);
      const units = riskAmount > 0 ? riskUsd / riskAmount : 0;
      activeTrade = {
        signal,
        targetPrice,
        currentStop: stopLoss,
        breakevenActive: false,
        partialTaken: false,
        realizedPartialR: 0,
        entryBar: i,
        activeFactors,
        riskUsd,
        units,
        sampleSegment: i < splitIdx ? 'IN_SAMPLE' : 'OUT_OF_SAMPLE',
      };
    }
  }

  // Final snapshot reflects current latest bar
  const lastIdx = Math.max(0, candles.length - 1);
  const dealingRange =
    candles.length > 0
      ? computeDealingRange(candles, swings, lastIdx, profile.dealingLookback)
      : {
          anchorHigh: 0,
          anchorLow: 0,
          anchorHighTime: 0,
          anchorLowTime: 0,
          equilibrium: 0,
          oteShortLow: 0,
          oteShortHigh: 0,
          oteLongHigh: 0,
          oteLongLow: 0,
          positionPct: 50,
          zone: 'EQUILIBRIUM' as const,
        };
  const markov = computeMarkovState(candles, ema21, ema50, atr, lastIdx);

  // Compute pattern stats
  const patternMap = new Map<TrapPattern, PatternStats>();
  for (const t of trades) {
    const existing = patternMap.get(t.pattern) ?? {
      pattern: t.pattern,
      labelAr: t.patternLabelAr,
      labelEn: t.patternLabelEn,
      trades: 0,
      wins: 0,
      winRatePct: 0,
      netR: 0,
    };
    existing.trades += 1;
    if (t.netR > 0) existing.wins += 1;
    existing.netR = Number((existing.netR + t.netR).toFixed(2));
    existing.winRatePct = Number(((existing.wins / existing.trades) * 100).toFixed(1));
    patternMap.set(t.pattern, existing);
  }

  const inSampleTrades = trades.filter((t) => t.sampleSegment === 'IN_SAMPLE');
  const outSampleTrades = trades.filter((t) => t.sampleSegment === 'OUT_OF_SAMPLE');
  const monteCarlo = runMonteCarloSimulation(
    trades,
    settings.accountBalance,
    settings.riskPerTradePct,
    400,
  );

  // Attach strictly causal k-NN Historical Analog statistics to each signal
  const resolvedBySignalId = new Map<string, BacktestTrade>();
  for (const t of trades) {
    resolvedBySignalId.set(t.signalId, t);
  }
  for (let idx = 0; idx < signals.length; idx++) {
    signals[idx].analog = findHistoricalAnalogs(
      signals[idx],
      signals.slice(0, idx),
      resolvedBySignalId,
      8,
    );
  }

  let crossScaleLatest: AnalysisSnapshot['crossScaleLatest'] = null;
  if (candles.length >= 25) {
    const lastBar = candles[lastIdx];
    const lastAtrVal = atr[lastIdx] ?? Math.max(0.5, lastBar.high - lastBar.low);
    crossScaleLatest = crossResolver.evaluateAtSignal({
      barIndex: lastIdx,
      timeSec: lastBar.time,
      direction: dealingRange.positionPct >= 50 ? 'TOP_SHORT' : 'BOTTOM_LONG',
      barHigh: lastBar.high,
      barLow: lastBar.low,
      barClose: lastBar.close,
      localAtr: lastAtrVal,
    });
  }

  const snapshot: AnalysisSnapshot = {
    symbol,
    interval,
    candles,
    swings,
    breaks,
    fvgs,
    orderBlocks,
    dealingRange,
    markov,
    bayesianState: bayesian,
    signals,
    ema21,
    ema50,
    ema200,
    rsi,
    atr,
    adx,
    zScore,
    atrPercentile,
    barDelta,
    cvd,
    mtf: mtf ?? (mtfResolver.latest.timeframes.some((tf) => tf.available) ? mtfResolver.latest : null),
    keyLevels: candles.length > 0 ? computeKeyLevels(candles, lastIdx) : { pdh: null, pdl: null, pwh: null, pwl: null },
    crossScaleLatest,
  };

  const backtest: BacktestResult = {
    id: `bt-${symbol}-${interval}-${Date.now()}`,
    createdAt: new Date().toISOString(),
    symbol,
    interval,
    candleCount: candles.length,
    settings,
    metrics: computeMetricsFromTrades(trades, settings.accountBalance),
    inSample: computeMetricsFromTrades(inSampleTrades, settings.accountBalance),
    outOfSample: computeMetricsFromTrades(outSampleTrades, settings.accountBalance),
    trades: [...trades].reverse(),
    equityCurve,
    monteCarlo,
    patternStats: Array.from(patternMap.values()).sort((a, b) => b.netR - a.netR),
    bayesianFinal: bayesian,
  };

  return { snapshot, backtest };
}
