import {
  applyCausalBayesianSeed,
  buildCausalBayesianSeeds,
  computeMarkovState,
  createInitialBayesianState,
  scoreBayesianPosterior,
  updateBayesianState,
} from './bayesianMarkov';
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

function roundPrice(value: number, symbol: MarketSymbol): number {
  return Number(value.toFixed(symbol === 'XAUUSD' ? 2 : 1));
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
): SignalGrade {
  const zoneStrong = isShort ? rangePos >= 62 : rangePos <= 38;
  if (posterior >= 68 && confluenceCount >= 7 && mtfScore >= 20 && zoneStrong) return 'A+';
  if (posterior >= 61 && confluenceCount >= 6 && (mtfScore >= 0 || zScoreAbs >= 1.5)) return 'A';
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

export function runAnalysisAndBacktest(
  symbol: MarketSymbol,
  interval: Timeframe,
  candles: Candle[],
  settings: EngineSettings,
  mtf: MTFContext | null = null,
  externalHtfCandles?: Partial<Record<Timeframe, Candle[]>>,
  journalEntries?: JournalEntry[],
): { snapshot: AnalysisSnapshot; backtest: BacktestResult } {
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
        realizedPartialR,
        entryBar,
        activeFactors,
        riskUsd,
        units,
        sampleSegment,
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
      } else if (i - entryBar >= 48) {
        exitReason = partialTaken ? 'TP1+TO' : 'TIMEOUT';
        rawExit = c.close;
      } else if (
        settings.useBreakeven &&
        settings.targetTp !== 'TP1' &&
        !partialTaken &&
        !breakevenActive &&
        signal.riskAmount > 0
      ) {
        // Ratchet stop to Breakeven (+friction buffer) once price moves +1.6R in our favor (gives TP2/TP3 room to retest)
        const favorable = isShort ? signal.entry - c.low : c.high - signal.entry;
        if (favorable >= signal.riskAmount * 1.6) {
          const beOffset = settings.spreadCost * 0.25;
          activeTrade.currentStop = isShort ? signal.entry - beOffset : signal.entry + beOffset;
          activeTrade.breakevenActive = true;
        }
      }

      if (exitReason) {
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
          exitTime: c.time,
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
          barsHeld: i - entryBar,
        });

        equityCurve.push({
          time: c.time,
          equity,
          drawdownPct: ddPct,
          index: trades.length,
        });

        if (exitReason === 'SL') {
          lastStopDir = signal.direction;
          lastStopBar = i;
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
      }
    }

    // 2. Clean single-cycle trade organization (avoid clustering overlapping signals while an active setup is in play)
    if (settings.highPrecisionOnly && activeTrade) continue;
    if (i - lastSignalBar < 6) continue;

    const localAtr = atr[i];
    const localRsi = rsi[i];
    if (localAtr === null || localRsi === null || localAtr <= 0) continue;

    let trap = detectReversalTrapAtBar(candles, i, interval, swings, localAtr, localRsi, volRatio[i]);
    const dealingRange = computeDealingRange(candles, swings, i, 90);

    // Causal Peak/Trough Heikin-Ashi Shift detector: catches clean structural Tops & Bottoms when HA flips at range extremes
    if (!trap && settings.highPrecisionOnly) {
      const haBearFlip =
        haDir[i] === -1 && haDir[i - 1] === 1 && c.close < c.open && c.close < candles[i - 1].low;
      const haBullFlip =
        haDir[i] === 1 && haDir[i - 1] === -1 && c.close > c.open && c.close > candles[i - 1].high;

      if (haBearFlip && dealingRange.positionPct >= 70) {
        let peak16 = -Infinity;
        let peakRecent = -Infinity;
        for (let k = Math.max(0, i - 16); k <= i; k++) {
          if (candles[k].high > peak16) peak16 = candles[k].high;
          if (k >= i - 5 && candles[k].high > peakRecent) peakRecent = candles[k].high;
        }
        if (peakRecent >= peak16 - localAtr * 0.25) {
          trap = {
            direction: 'TOP_SHORT',
            pattern: 'WYCKOFF_UTAD',
            labelAr: 'قمة انعكاس مؤكدة',
            labelEn: 'Confirmed Top Shift',
            strength: 0.87,
            summaryAr: 'انعكاس قمة مؤكد عند الطرف العلوي للنطاق مع تحوّل الزخم وكسر قاع الشمعة السابقة.',
            summaryEn: 'Confirmed peak reversal at upper range extreme with momentum flip below prior low.',
            hasDivergence: localRsi >= 58,
          };
        }
      } else if (haBullFlip && dealingRange.positionPct <= 30) {
        let trough16 = Infinity;
        let troughRecent = Infinity;
        for (let k = Math.max(0, i - 16); k <= i; k++) {
          if (candles[k].low < trough16) trough16 = candles[k].low;
          if (k >= i - 5 && candles[k].low < troughRecent) troughRecent = candles[k].low;
        }
        if (troughRecent <= trough16 + localAtr * 0.25) {
          trap = {
            direction: 'BOTTOM_LONG',
            pattern: 'WYCKOFF_SPRING',
            labelAr: 'قاع انعكاس مؤكد',
            labelEn: 'Confirmed Bottom Shift',
            strength: 0.87,
            summaryAr: 'انعكاس قاع مؤكد عند الطرف السفلي للنطاق مع تحوّل الزخم وإغلاق فوق قمة الشمعة السابقة.',
            summaryEn: 'Confirmed trough reversal at lower range extreme with momentum flip above prior high.',
            hasDivergence: localRsi <= 42,
          };
        }
      }
    }
    if (!trap) continue;

    const isShort = trap.direction === 'TOP_SHORT';
    const markov = computeMarkovState(candles, ema21, ema50, atr, i);

    // Causal zone alignment check
    const inOptimalZone = isShort
      ? dealingRange.positionPct >= 54
      : dealingRange.positionPct <= 46;
    const inOte = isShort
      ? c.high >= dealingRange.oteShortLow
      : c.low <= dealingRange.oteLongHigh;

    // Causal unmitigated FVG or OB confluence nearby
    const nearFvg = fvgs.some((z) => {
      if (z.startIndex >= i - 1 || i - z.startIndex > 80) return false;
      if (z.mitigated && z.mitigatedIndex !== null && z.mitigatedIndex < i - 1) return false;
      if (isShort && z.direction !== 'BEARISH') return false;
      if (!isShort && z.direction !== 'BULLISH') return false;
      return c.high >= z.bottom - localAtr * 0.45 && c.low <= z.top + localAtr * 0.45;
    });

    const nearOb = orderBlocks.some((ob) => {
      if (ob.index >= i - 1 || i - ob.index > 90) return false;
      if (ob.mitigated && ob.mitigatedIndex !== null && ob.mitigatedIndex < i - 1) return false;
      if (isShort && ob.direction !== 'BEARISH') return false;
      if (!isShort && ob.direction !== 'BULLISH') return false;
      return c.high >= ob.bottom - localAtr * 0.4 && c.low <= ob.top + localAtr * 0.4;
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
    const hasZExhaustion = isShort ? localZ >= 1.45 : localZ <= -1.45;
    // Strictly causal closed higher-timeframe MTF alignment at bar timestamp c.time (never leak live future mtf)
    const barMtf = mtfResolver.atTime(c.time);
    const hasBarMtf = barMtf.timeframes.some((tf) => tf.available);
    const activeMtf = hasBarMtf ? barMtf : null;
    const mtfScore = activeMtf ? (isShort ? activeMtf.alignmentShort : activeMtf.alignmentLong) : 0;
    const hasMtfAlignment = activeMtf ? mtfScore >= 18 : false;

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

    const scored = scoreBayesianPosterior(
      bayesian,
      activeFactors,
      details,
      trap.direction,
      markov.currentRegime,
    );
    const confluenceCount = Object.values(activeFactors).filter(Boolean).length;

    // Dynamic post-stop cooldown: avoid repeatedly catching the same knife
    if (settings.highPrecisionOnly && lastStopDir === trap.direction && i - lastStopBar < 12) continue;

    const barSpan = Math.max(0.0001, c.high - c.low);
    const closeStrength = isShort
      ? Number(((c.high - c.close) / barSpan).toFixed(2))
      : Number(((c.close - c.low) / barSpan).toFixed(2));

    const localAdx = adx[i] ?? 20;
    const prevAdx = i >= 2 ? (adx[i - 2] ?? localAdx) : localAdx;
    const adxRollingOver = localAdx >= 22 && localAdx < prevAdx;
    const pdi = plusDI[i] ?? 20;
    const mdi = minusDI[i] ?? 20;
    const opposingTrendStrong = isShort
      ? pdi > mdi && localAdx >= 32 && localAdx >= prevAdx
      : mdi > pdi && localAdx >= 32 && localAdx >= prevAdx;

    // Symmetric macro-trend awareness (never catch falling knives in bear trends or short runaway bull trends without climax proof)
    const e21 = ema21[i];
    const e50 = ema50[i];
    const e200 = ema200[i];
    const macroBear =
      e50 !== null && e200 !== null
        ? (e50 < e200 && c.close < e50) || (e21 !== null && e21 < e50 && c.close < e21 && c.close < e50 && c.close < e200)
        : (e21 !== null && e50 !== null ? e21 < e50 && c.close < e21 : false);
    const macroBull =
      e50 !== null && e200 !== null
        ? (e50 > e200 && c.close > e50) || (e21 !== null && e21 > e50 && c.close > e21 && c.close > e50 && c.close > e200)
        : (e21 !== null && e50 !== null ? e21 > e50 && c.close > e21 : false);
    const fightingMacro = (isShort && macroBull) || (!isShort && macroBear);

    // 3-Bar Sweep Anchor Structural Stop Loss buffered by ATR (computed before friction gate)
    const entry = roundPrice(c.close, symbol);
    const sweepExtreme = isShort
      ? Math.max(c.high, candles[i - 1].high, i >= 2 ? candles[i - 2].high : c.high)
      : Math.min(c.low, candles[i - 1].low, i >= 2 ? candles[i - 2].low : c.low);
    const rawStop = isShort
      ? sweepExtreme + localAtr * settings.atrStopBuffer
      : sweepExtreme - localAtr * settings.atrStopBuffer;
    const minRisk = localAtr * 0.85;
    const maxRisk = localAtr * 4.2;
    const unclampedRisk = Math.abs(rawStop - entry);
    const riskAmount = Math.min(maxRisk, Math.max(minRisk, unclampedRisk));
    const stopLoss = roundPrice(isShort ? entry + riskAmount : entry - riskAmount, symbol);

    // Require minimum Bayesian posterior AND quality gates
    if (scored.posterior < settings.minPosterior || confluenceCount < 3 || localAtrPct < 12) continue;
    if (settings.highPrecisionOnly) {
      // 0. Hard Friction-to-Risk Gate: reject fee-bleed micro setups (e.g. BTC 1m/5m noise where spread+fees > 16% of risk)
      const frictionPrice = settings.spreadCost + entry * (settings.commissionPct / 100);
      const estFrictionR = riskAmount > 0 ? frictionPrice / riskAmount : 1;
      if (estFrictionR > 0.16) continue;

      // 1. Veto non-directional or weak rejection closes (never enter on wrong-color candle or doji)
      const directionalCandle = isShort ? c.close < c.open : c.close > c.open;
      if (!directionalCandle) continue;
      if (closeStrength < 0.5) continue;
      if (localAtrPct < 20 && closeStrength < 0.56) continue;

      // 2. Strict Higher-Timeframe Orderflow Protection (block counter-HTF knives completely)
      if (activeMtf && mtfScore < 0) continue;

      // 3. Filter dead chop (ADX < 14) while allowing ranging tops/bottoms (ADX 14-18), and filter runaway opposing trends without structural break/divergence
      if (localAdx < 14) continue;
      if (opposingTrendStrong && !recentChoch && !hasCvdDiv && !trap.hasDivergence) continue;

      // Guard daily swing trades against buying a "bottom" at range highs or shorting a "top" at range lows
      if (interval === '1d') {
        const counterExtreme1d = isShort
          ? dealingRange.positionPct < 30
          : dealingRange.positionPct > 70;
        if (counterExtreme1d) continue;
      }
      // Universal Top/Bottom extreme hygiene: never short a "Top" at the bottom 14% or buy a "Bottom" at the top 14%
      if (isShort ? dealingRange.positionPct < 14 : dealingRange.positionPct > 86) continue;

      // 4. Institutional Top/Bottom & Trend Structure (captures true ranging/transitioning Tops & Bottoms without catching falling knives!)
      //    Path A: Clean EMA21/50/200 alignment
      //    Path B: EMA50/200 aligned + HTF confluence (mtf >= 10) + decisive close + confirmation
      //    Path C: Confirmed range-extreme Top/Bottom reversal (!fightingMacro at >=64% / <=36%) with structural/orderflow confirmation
      const fullEmaAligned =
        e21 !== null && e50 !== null && e200 !== null
          ? (isShort ? e21 < e50 && e50 < e200 && c.close < e50 : e21 > e50 && e50 > e200 && c.close > e50)
          : e21 !== null && e50 !== null
            ? (isShort ? e21 < e50 && c.close < e50 : e21 > e50 && c.close > e50)
            : false;
      const macroHtfReversal =
        e50 !== null &&
        e200 !== null &&
        (isShort ? e50 < e200 : e50 > e200) &&
        (!activeMtf || mtfScore >= 10) &&
        closeStrength >= 0.55 &&
        (recentChoch || hasCvdDiv || trap.hasDivergence || nearOb || nearFvg);
      const extremeZoneB = isShort ? dealingRange.positionPct >= 56 : dealingRange.positionPct <= 44;
      const extremeZoneC = isShort ? dealingRange.positionPct >= 64 : dealingRange.positionPct <= 36;
      const confirmedExtremeReversal =
        extremeZoneC &&
        closeStrength >= 0.54 &&
        (recentChoch || trap.hasDivergence || hasCvdDiv || nearOb || nearFvg);

      if ((!fullEmaAligned && !(macroHtfReversal && extremeZoneB) && !confirmedExtremeReversal) || fightingMacro) continue;

      // 5. Require real absorption / exhaustion / zone / structure-shift proof alongside the liquidity sweep
      if (!hasCvdDiv && !trap.hasDivergence && !adxRollingOver && !recentChoch && !nearOb && !nearFvg) continue;

      // 6. Real Candle Body + Causal Heikin-Ashi Momentum Confirmation
      //    Either Heikin-Ashi confirms reversal direction, OR EMA21/50 trend-aligned pullback at deep statistical stretch
      const bodyAtr = Math.abs(c.close - c.open) / localAtr;
      if (bodyAtr < 0.14) continue;
      const haAligned = haDir[i] === (isShort ? -1 : 1);
      const ema21Aligned = e21 !== null && e50 !== null ? (isShort ? e21 < e50 : e21 > e50) : false;
      const trendPullbackSnap =
        ema21Aligned &&
        (inOptimalZone || Math.abs(localZ) >= 1.55) &&
        (isShort ? localZ >= 0.72 : localZ <= -1.28);
      if (!haAligned && !trendPullbackSnap) continue;

      // 7. True Peak/Trough Anchor Proximity & No-Late-Chasing Filter
      let hi12 = -Infinity;
      let lo12 = Infinity;
      for (let k = Math.max(0, i - 12); k <= i; k++) {
        if (candles[k].high > hi12) hi12 = candles[k].high;
        if (candles[k].low < lo12) lo12 = candles[k].low;
      }
      const prevHighRef = i > 0 ? Math.max(c.high, candles[i - 1].high) : c.high;
      const prevLowRef = i > 0 ? Math.min(c.low, candles[i - 1].low) : c.low;
      const extDistPrevAtr = isShort ? (hi12 - prevHighRef) / localAtr : (prevLowRef - lo12) / localAtr;

      if (!inOptimalZone && (!ema21Aligned || (isShort ? localZ <= -0.5 : localZ > -1.2))) continue;
      if (isShort ? localZ <= -1.35 : (localZ >= 0.55 && mtfScore < 32)) continue;
      if (extDistPrevAtr > 0.85 && !ema21Aligned) continue;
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
    };

    signals.push(signal);
    lastSignalBar = i;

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
      ? computeDealingRange(candles, swings, lastIdx, 90)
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
